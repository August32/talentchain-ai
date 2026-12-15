import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import select

from app.ai.supervisor import RESOURCES, invoke, plan
from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.assistant import AssistantRun, AssistantState
from app.models.governance import Task
from app.models.pgsql_models import ChatMessage, ChatSession
from app.models.talent_history import MemoryItem, MemorySource
from app.services.model_routes.execution import digest


async def state(ctx):
    if ctx.access is None:
        raise AppException(ErrorCode.FORBIDDEN)
    await ctx.access.refresh()
    row = await ctx.pg.scalar(
        select(AssistantState)
        .where(AssistantState.user_id == ctx.user.user_id)
        .execution_options(populate_existing=True)
    )
    if row is None:
        row = AssistantState(user_id=ctx.user.user_id, enabled=True, generation=1, preferences={})
        ctx.pg.add(row)
        await ctx.pg.flush()
    return row


async def owned(ctx, id, lock=False):
    row = await ctx.pg.get(AssistantRun, id, with_for_update=lock, populate_existing=True)
    if row is None:
        raise AppException(ErrorCode.NOT_FOUND)
    if row.user_id != ctx.user.user_id or row.auth_epoch != ctx.user.auth_epoch:
        raise AppException(ErrorCode.FORBIDDEN)
    await ctx.recheck_access()
    for id in row.tags:
        for module in row.plan:
            await ctx.talent(id, resource=RESOURCES[module])
    for result in row.results:
        for source in result.get("evidence", []):
            talent = await ctx.talent(source["id"], resource=RESOURCES[result["module"]])
            if talent.row_version != source["version"]:
                raise AppException(ErrorCode.VERSION_CONFLICT, "结果依据已变化，请新建运行")
    return row


def view(row):
    return {
        k: getattr(row, k)
        for k in (
            "id",
            "session_id",
            "task_id",
            "question",
            "tags",
            "plan",
            "cursor",
            "status",
            "results",
            "checks",
            "stop_reason",
            "row_version",
        )
    }


async def create(ctx, body, key):
    settings = await state(ctx)
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", "/assistant/runs", key or "")
    key, request_digest = intent.fingerprint(body.model_dump(mode="json"))
    old = await ctx.pg.scalar(
        select(AssistantRun).where(
            AssistantRun.user_id == ctx.user.user_id, AssistantRun.request_key == key
        )
    )
    if old:
        if digest(
            {"question": old.question, "tags": old.tags, "plan": old.plan, "session_id": body.session_id}
        ) != digest(
            {
                "question": body.question,
                "tags": body.talent_ids,
                "plan": plan(body.question, body.modules),
                "session_id": body.session_id,
            }
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return await owned(ctx, old.id)
    modules = plan(body.question, body.modules)
    for module in modules:
        if module not in RESOURCES:
            raise AppException(ErrorCode.INVALID_PARAMS)
        for id in body.talent_ids:
            await ctx.talent(id, resource=RESOURCES[module])
    if body.session_id:
        from app.services.chat_service import owned_session

        session = await owned_session(ctx, body.session_id, "talent_rag")
        if (
            not (session.context_meta or {}).get("assistant")
            or (session.context_meta or {}).get("talent_ids") != body.talent_ids
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT, "对象已切换，请新建助手会话")
    else:
        session = ChatSession(
            user_id=ctx.user.user_id,
            session_type="talent_rag",
            title=body.question[:100],
            context_meta={
                "assistant": True,
                "auth_epoch": ctx.user.auth_epoch,
                "talent_ids": body.talent_ids,
            },
        )
        ctx.pg.add(session)
        await ctx.pg.flush()
    task = Task(
        task_key="assistant:" + uuid4().hex,
        task_type="assistant",
        actor_id=ctx.user.user_id,
        auth_epoch=ctx.user.auth_epoch,
        plan={"modules": modules},
        stage="planning",
        status="paused",
        progress=0,
        attempts=0,
        lease_no=0,
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    row = AssistantRun(
        user_id=ctx.user.user_id,
        request_key=key,
        auth_epoch=ctx.user.auth_epoch,
        memory_generation=settings.generation,
        session_id=session.id,
        task_id=task.id,
        question=body.question,
        tags=body.talent_ids,
        plan=modules,
        cursor=0,
        status="paused",
        results=[],
        checks=[],
    )
    ctx.pg.add(row)
    await ctx.pg.flush()
    ctx.pg.add(ChatMessage(session_id=session.id, sender_role="user", content=body.question))
    await ctx.save()
    return row


async def advance(ctx, row):
    settings = await state(ctx)
    if row.memory_generation != settings.generation:
        row.status, row.stop_reason = "interrupted", "记忆或对象已变化，请新建运行"
        await ctx.save()
        return False
    if row.status in ("completed", "cancelled", "interrupted"):
        return False
    if row.cursor >= len(row.plan):
        row.status = "completed"
        await ctx.save()
        return False
    module = row.plan[row.cursor]
    if (
        row.cursor >= 5
        or row.cursor * max(1, len(row.tags)) >= 8
        or (module == "analytics" and row.plan[: row.cursor].count("analytics") >= 2)
        or module in row.plan[: row.cursor]
    ):
        row.status, row.stop_reason = "paused", "已达到调用上限或检测到无新证据的重复步骤"
        await ctx.save()
        return False
    expected_cursor = row.cursor
    expected_tags = list(row.tags)
    source_versions = {
        id: (await ctx.talent(id, resource=RESOURCES[module])).row_version for id in row.tags
    }
    task_budget = await ctx.mysql.get(Task, row.task_id, with_for_update=True, populate_existing=True)
    if (
        task_budget is None
        or task_budget.actor_id != ctx.user.user_id
        or task_budget.task_type != "assistant"
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    slots = max(1, len(row.tags))
    if task_budget.attempts + slots > 8:
        row.status, row.stop_reason = "paused", "业务工具调用额度已耗尽"
        await ctx.save()
        return False
    retrievals = task_budget.plan.get("retrievals", 0)
    required_retrievals = slots if module in ("archive", "matching") else 0
    if retrievals + required_retrievals > 2:
        row.status, row.stop_reason = "paused", "检索额度已耗尽，请缩小对象范围后新建运行"
        await ctx.save()
        return False
    task_budget.plan = {**task_budget.plan, "retrievals": retrievals + required_retrievals}
    task_budget.attempts += slots
    row.status = "running"
    await ctx.save()

    async def claim_retry():
        from sqlalchemy.ext.asyncio import AsyncSession

        async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
            task = await db.get(Task, row.task_id, with_for_update=True, populate_existing=True)
            if task is None or task.actor_id != ctx.user.user_id or task.attempts >= 8:
                raise AppException(ErrorCode.FORBIDDEN, "重试已达到本轮工具调用上限")
            task.attempts += 1
            await db.commit()

    ctx.assistant_retry_claim = claim_retry

    async def active_check():
        from sqlalchemy.ext.asyncio import AsyncSession

        async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as db:
            current = await db.get(AssistantRun, row.id, populate_existing=True)
            setting = await db.scalar(
                select(AssistantState).where(AssistantState.user_id == ctx.user.user_id)
            )
            if (
                current is None
                or current.status != "running"
                or setting is None
                or current.memory_generation != setting.generation
            ):
                raise AppException(ErrorCode.VERSION_CONFLICT, "运行已停止或记忆已失效")
        await ctx.recheck_access()

    ctx.assistant_active_check = active_check
    ctx.assistant_model_modes = []
    ctx.assistant_preferences = settings.preferences if settings.enabled else {}
    ctx.assistant_memory = []
    if settings.enabled:
        available = await memories(ctx)
        for item in available["items"][-6:]:
            if item["layer"] != "task" or not item["content"]:
                continue
            reference = json.loads(item["content"])
            previous = await owned(ctx, reference["run_id"])
            if previous.session_id == row.session_id and previous.tags == expected_tags:
                ctx.assistant_memory.append({"run_id": previous.id, "results": previous.results})
    result = await invoke(ctx, module, expected_tags, row.question)
    if (
        not isinstance(result, dict)
        or result.get("module") != module
        or not isinstance(result.get("rows"), list)
    ):
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "助手结果结构校验未通过")
    # A removed tag, stopped run or deleted memory while a graph awaited must never be restored.
    await ctx.pg.refresh(row)
    settings = await state(ctx)
    if (
        row.status in ("cancelled", "interrupted")
        or row.tags != expected_tags
        or row.memory_generation != settings.generation
        or row.cursor != expected_cursor
    ):
        return False
    for id, version in source_versions.items():
        talent = await ctx.talent(id, resource=RESOURCES[module])
        await ctx.pg.refresh(talent)
        if talent.row_version != version:
            row.status, row.stop_reason = "interrupted", "依据版本已变化，请新建运行"
            await ctx.save()
            return False
    row.results = [*row.results, result]
    result["evidence"] = [
        {"type": "talent", "id": id, "version": source_versions[id]} for id in expected_tags
    ]
    result["model_mode"] = (
        "live"
        if "live" in ctx.assistant_model_modes
        else "simulated"
        if ctx.assistant_model_modes
        else "deterministic"
    )
    if module == "training":
        result["draft"] = {
            "status": "pending_user_confirmation",
            "talent_ids": expected_tags,
            "submit_path": "/training/plans/generate",
            "requires_hitl": True,
        }
    row.cursor += 1
    row.status = "completed" if row.cursor == len(row.plan) else "paused"
    row.checks = [
        {"kind": "schema", "status": "passed", "summary": "模块标识与结果列表结构已检查"},
        {"kind": "evidence", "status": "passed", "summary": "对象权限与来源版本已重新核对"},
        {
            "kind": "arithmetic",
            "status": "not_available",
            "summary": "通用助手不将模型数字作为正式业务结论；业务评分沿用所属图的程序校验",
        },
        {
            "kind": "independent_review",
            "status": "needs_human_review",
            "summary": "业务预览须人工核对，模型结果不代替审批",
        },
    ]
    task = await ctx.mysql.get(Task, row.task_id)
    if task and task.actor_id == ctx.user.user_id and task.task_type == "assistant":
        task.progress = int(row.cursor * 100 / len(row.plan))
        task.stage = module
        task.checkpoint_ref = f"assistant:{row.id}:{row.cursor}"
        usage = dict(task.plan.get("token_usage", {"prompt_tokens": 0, "completion_tokens": 0}))
        for record in ctx.ai_audit_queue:
            usage["prompt_tokens"] += record.prompt_tokens or 0
            usage["completion_tokens"] += record.completion_tokens or 0
        task.plan = {**task.plan, "token_usage": usage}
        task.status = "succeeded" if row.status == "completed" else "paused"
    if settings.enabled:
        memory = MemoryItem(
            user_id=ctx.user.user_id,
            session_id=row.session_id,
            layer="task",
            content=json.dumps({"run_id": row.id, "module": module}, ensure_ascii=False),
            purpose="assistant_checkpoint",
            auth_epoch=ctx.user.auth_epoch,
            expires_at=datetime.now(UTC) + timedelta(hours=2),
            disabled=False,
            corrected=False,
            task_id=row.task_id,
            checkpoint_ref=str(row.cursor),
        )
        ctx.pg.add(memory)
        await ctx.pg.flush()
        for id in row.tags:
            talent = await ctx.talent(id)
            ctx.pg.add(
                MemorySource(
                    memory_id=memory.id,
                    source_type="talent",
                    source_id=id,
                    source_version=talent.row_version,
                )
            )
        for layer in ("work", "session"):
            ctx.pg.add(
                MemoryItem(
                    user_id=ctx.user.user_id,
                    session_id=row.session_id,
                    layer=layer,
                    content=json.dumps({"run_id": row.id, "cursor": row.cursor}),
                    purpose="assistant_reference",
                    auth_epoch=ctx.user.auth_epoch,
                    expires_at=datetime.now(UTC) + timedelta(hours=2),
                    disabled=False,
                    corrected=False,
                    task_id=row.task_id,
                    checkpoint_ref=str(row.cursor),
                )
            )
    await ctx.save()
    return True


async def memories(ctx):
    settings = await state(ctx)
    items = []
    if settings.enabled:
        rows = (
            await ctx.pg.scalars(
                select(MemoryItem).where(
                    MemoryItem.user_id == ctx.user.user_id,
                    MemoryItem.auth_epoch == ctx.user.auth_epoch,
                    MemoryItem.deleted_at.is_(None),
                    MemoryItem.disabled.is_(False),
                )
            )
        ).all()
        for row in rows:
            expiry = row.expires_at
            if expiry and (expiry.replace(tzinfo=UTC) if expiry.tzinfo is None else expiry) <= datetime.now(
                UTC
            ):
                continue
            sources = (
                await ctx.pg.scalars(select(MemorySource).where(MemorySource.memory_id == row.id))
            ).all()
            try:
                for source in sources:
                    talent = await ctx.talent(source.source_id)
                    if source.source_type != "talent" or talent.row_version != source.source_version:
                        raise AppException(ErrorCode.FORBIDDEN)
            except AppException:
                continue
            items.append(
                {"id": row.id, "layer": row.layer, "content": row.content, "row_version": row.row_version}
            )
    return {
        "enabled": settings.enabled,
        "generation": settings.generation,
        "preferences": settings.preferences,
        "items": items,
        "row_version": settings.row_version,
    }


async def settings_write(ctx, body, version):
    row = await state(ctx)
    check_version(version, row.row_version)
    row.enabled, row.preferences = body.enabled, {"detail": body.detail, "language": body.language}
    row.generation += 1
    old_preferences = (
        await ctx.pg.scalars(
            select(MemoryItem).where(
                MemoryItem.user_id == ctx.user.user_id,
                MemoryItem.layer == "preference",
                MemoryItem.deleted_at.is_(None),
            )
        )
    ).all()
    for old in old_preferences:
        old.content, old.deleted_at = None, datetime.now(UTC)
    ctx.pg.add(
        MemoryItem(
            user_id=ctx.user.user_id,
            session_id=None,
            layer="preference",
            content=json.dumps(row.preferences),
            purpose="assistant_preference",
            auth_epoch=ctx.user.auth_epoch,
            expires_at=None,
            disabled=not body.enabled,
            corrected=True,
            task_id=None,
            checkpoint_ref=None,
        )
    )
    await ctx.save()
    return await memories(ctx)


async def forget(ctx, id, version):
    settings = await state(ctx)
    row = await ctx.pg.get(MemoryItem, id, with_for_update=True)
    if row is None or row.user_id != ctx.user.user_id:
        raise AppException(ErrorCode.NOT_FOUND)
    check_version(version, row.row_version)
    # Invalidate summaries and outstanding checkpoints before any late write can return.
    settings.generation += 1
    if row.layer == "preference":
        settings.preferences = {}
        row.content, row.deleted_at = None, datetime.now(UTC)
    related = (
        await ctx.pg.scalars(
            select(MemoryItem).where(
                MemoryItem.user_id == ctx.user.user_id, MemoryItem.layer != "preference"
            )
        )
    ).all()
    for item in related:
        item.content, item.disabled, item.deleted_at = None, True, datetime.now(UTC)
    await ctx.save()
    return await memories(ctx)

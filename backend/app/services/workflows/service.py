"""Immutable workflow versions, durable task receipts, and fail-closed reconciliation."""

import json

from sqlalchemy import select

from app.ai.dify_bridge import UncertainRun, run_pinned, validate_binding
from app.ai.dify_bridge import reconcile as reconcile_remote
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AuthEpoch, ControlEvent, Task, WorkflowVersion
from app.models.mysql_models import SkillComponent, User
from app.models.pgsql_models import ChatMessage, ChatSession
from app.models.records import utc_now
from app.models.talent_history import ExecutionReceipt
from app.schemas.workflows_m8 import WorkflowAction, WorkflowRunView, WorkflowView
from app.services.tasks.ledger import digest
from app.services.workflows.definitions import CODES, definition_hash, expected
from app.services.workflows.sources import collect

KIND = "workflow_m8"


async def authorize(ctx, manage=False):
    await ctx.recheck_access()
    actor = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    stamp = await ctx.mysql.scalar(
        select(AuthEpoch)
        .where(AuthEpoch.user_id == ctx.user.user_id)
        .execution_options(populate_existing=True)
    )
    if (
        not actor
        or actor.deleted_at
        or not actor.is_active
        or not stamp
        or stamp.blocked_by
        or stamp.epoch != ctx.user.auth_epoch
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    if ctx.access is not None:
        await ctx.access.authorize("skills", "manage" if manage else "read")
    elif ctx.user.role_code not in (("admin",) if manage else ("admin", "hr")):
        raise AppException(ErrorCode.FORBIDDEN)


async def skill(ctx, code, lock=False):
    row = await ctx.mysql.scalar(
        select(SkillComponent).where(SkillComponent.skill_code == code).with_for_update()
        if lock
        else select(SkillComponent).where(SkillComponent.skill_code == code)
    )
    if not row or row.provider_type != "dify":
        raise AppException(ErrorCode.INVALID_PARAMS, "须绑定Dify扩展技能")
    if not row.is_enabled:
        raise AppException(ErrorCode.SKILL_DISABLED)
    return row


def binding_for(row, ref, code):
    binding = (row.config_json or {}).get("workflow_bindings", {}).get(ref)
    if not isinstance(binding, dict):
        raise AppException(ErrorCode.FORBIDDEN, "缺少管理员批准的隔离流程绑定")
    validate_binding(binding)
    if (
        binding.get("workflow_id") != ref
        or binding.get("code") != code
        or binding.get("definition_hash") != definition_hash(code)
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT, "本地定义与发布版本绑定不一致")
    return dict(binding)


def binding_hash(binding):
    return digest(binding)


def view(row):
    return WorkflowView(
        id=row.id,
        code=row.code,
        version_no=row.version_no,
        skill_code=row.snapshot["skill_code"],
        workflow_ref=row.workflow_ref,
        test_status=row.test_status,
        publish_status=row.publish_status,
    )


async def listing(ctx):
    await authorize(ctx)
    rows = (
        await ctx.mysql.scalars(
            select(WorkflowVersion)
            .where(WorkflowVersion.code.in_(CODES))
            .order_by(WorkflowVersion.code, WorkflowVersion.version_no.desc())
        )
    ).all()
    return {"items": [view(row).model_dump() for row in rows]}


async def create(ctx, body):
    await authorize(ctx, True)
    row = await skill(ctx, body.skill_code, True)
    binding = binding_for(row, body.workflow_ref, body.code)
    versions = (
        await ctx.mysql.scalars(
            select(WorkflowVersion).where(WorkflowVersion.code == body.code).with_for_update()
        )
    ).all()
    version = WorkflowVersion(
        code=body.code,
        version_no=max((v.version_no for v in versions), default=0) + 1,
        workflow_ref=body.workflow_ref,
        test_status="untested",
        publish_status="draft",
        snapshot={
            "schema": "workflow_m8:1",
            "skill_code": body.skill_code,
            "reason": body.reason,
            "binding_hash": binding_hash(binding),
            "definition_hash": definition_hash(body.code),
        },
    )
    ctx.mysql.add(version)
    await ctx.mysql.flush()
    ctx.audit("workflow_created", "workflow", version.id)
    await ctx.mysql.commit()
    return view(version)


async def version(ctx, version_id, lock=False):
    row = await ctx.mysql.get(WorkflowVersion, version_id, with_for_update=lock, populate_existing=True)
    if not row or row.code not in CODES or row.snapshot.get("schema") != "workflow_m8:1":
        raise AppException(ErrorCode.NOT_FOUND)
    return row


async def bound(ctx, row):
    component = await skill(ctx, row.snapshot["skill_code"])
    binding = binding_for(component, row.workflow_ref, row.code)
    if binding_hash(binding) != row.snapshot["binding_hash"]:
        raise AppException(ErrorCode.VERSION_CONFLICT, "流程绑定已变化，请创建新版本")
    return binding


async def action(ctx, version_id, body, key):
    manage = body.action in ("test", "publish", "disable", "rollback")
    await authorize(ctx, manage)
    row = await version(ctx, version_id, True)
    if body.expected_version != row.version_no:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    if body.action in ("publish", "disable", "rollback") and not body.confirmed:
        raise AppException(ErrorCode.INVALID_PARAMS, "流程发布、停用与回退须显式确认")
    fingerprint = digest([version_id, body.model_dump(mode="json")])
    task_key = "workflow-" + digest([ctx.user.user_id, version_id, key])
    # Hold a shared epoch barrier; recheck_access uses a fresh connection with the
    # same shared lock. An exclusive lock here would deadlock against ourselves.
    await ctx.mysql.scalar(
        select(AuthEpoch).where(AuthEpoch.user_id == ctx.user.user_id).with_for_update(read=True)
    )
    old = await ctx.mysql.scalar(select(Task).where(Task.task_key == task_key).with_for_update())
    if old:
        if (
            old.actor_id != ctx.user.user_id
            or old.auth_epoch != ctx.user.auth_epoch
            or old.plan["hash"] != fingerprint
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if body.action in ("run", "test"):
            await owned_task(ctx, old.id)
        elif body.action == "reconcile":
            target, _, _ = await owned_task(ctx, body.task_id)
            return {"workflow": view(row), "task_id": target.id, "status": target.status}
        return {
            "workflow": view(row),
            "task_id": old.id if body.action in ("run", "test", "reconcile") else None,
            "status": old.status,
        }
    if body.action == "reconcile":
        if body.task_id is None:
            raise AppException(ErrorCode.INVALID_PARAMS)
        await reconcile(ctx, body.task_id, version_id)
        target_task = await ctx.mysql.get(Task, body.task_id)
        target_status = target_task.status
    await bound(ctx, row)
    payload = None
    if body.action in ("test", "run"):
        if body.action == "run" and row.publish_status != "published":
            raise AppException(ErrorCode.VERSION_CONFLICT, "仅已发布流程允许新运行")
        await ctx.skill(row.snapshot["skill_code"], rate=True)
        payload = await collect(ctx, row.code, body)
    elif body.action == "publish":
        if row.test_status != "passed":
            raise AppException(ErrorCode.VERSION_CONFLICT, "须先通过真实流程测试")
        await switch(ctx, row)
    elif body.action == "disable":
        row.publish_status = "disabled"
    elif body.action == "rollback":
        target = await version(ctx, body.target_version_id, True) if body.target_version_id else None
        if not target or target.code != row.code or target.test_status != "passed":
            raise AppException(ErrorCode.INVALID_PARAMS, "回退目标须为同流程已通过测试版本")
        await bound(ctx, target)
        await switch(ctx, target)
    task = Task(
        task_key=task_key,
        task_type=KIND,
        actor_id=ctx.user.user_id,
        auth_epoch=ctx.user.auth_epoch,
        plan={
            "hash": fingerprint,
            "body": body.model_dump(mode="json"),
            "workflow_version_id": row.id,
            "version_no": row.version_no,
            "workflow_ref": row.workflow_ref,
            "payload": payload,
            "external_run_id": None,
            "access_enabled": ctx.access is not None,
            "space": ctx.access.space if ctx.access else None,
            "refs": [],
        },
        stage="queued" if payload else "lifecycle",
        status="queued" if payload else "succeeded",
        progress=0 if payload else 100,
        attempts=0,
        lease_no=0,
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    if payload:
        ctx.mysql.add(
            ControlEvent(
                event_key="deliver:" + task_key,
                action=KIND,
                object_type="task",
                object_id=task.id,
                source_version=row.version_no,
                payload_ref=task_key,
            )
        )
    ctx.audit("workflow_" + body.action, "workflow", row.id)
    await ctx.mysql.commit()
    return {
        "workflow": view(row),
        "task_id": body.task_id if body.action == "reconcile" else task.id if payload else None,
        "status": target_status if body.action == "reconcile" else task.status,
    }


async def switch(ctx, target):
    rows = (
        await ctx.mysql.scalars(
            select(WorkflowVersion).where(WorkflowVersion.code == target.code).with_for_update()
        )
    ).all()
    for item in rows:
        item.publish_status = (
            "published"
            if item.id == target.id
            else "superseded"
            if item.publish_status == "published"
            else item.publish_status
        )


async def owned_task(ctx, task_id):
    await authorize(ctx)
    task = await ctx.mysql.get(Task, task_id, with_for_update=True, populate_existing=True)
    if not task or task.task_type != KIND:
        raise AppException(ErrorCode.NOT_FOUND)
    if task.actor_id != ctx.user.user_id or task.auth_epoch != ctx.user.auth_epoch:
        raise AppException(ErrorCode.FORBIDDEN)
    row = await version(ctx, task.plan["workflow_version_id"])
    await bound(ctx, row)
    body = WorkflowAction.model_validate(task.plan["body"])
    if body.action == "test":
        await authorize(ctx, True)
    try:
        payload = await collect(ctx, row.code, body)
        if payload != task.plan["payload"]:
            raise AppException(ErrorCode.VERSION_CONFLICT, "流程来源已变化，旧输出不可重放")
    except AppException:
        await invalidate(ctx, task)
        raise
    return task, row, payload


async def invalidate(ctx, task):
    if task.actor_id != ctx.user.user_id:
        return
    receipt = await ctx.pg.scalar(
        select(ExecutionReceipt).where(ExecutionReceipt.execution_key == task.task_key)
    )
    if receipt and receipt.result_ref.startswith("workflow_message:"):
        message = await ctx.pg.get(ChatMessage, int(receipt.result_ref.split(":")[1]))
        if message:
            message.content = ""
            await ctx.pg.commit()
    task.status, task.stage = "failed", "source_invalid"
    task.plan = {**task.plan, "refs": []}
    await ctx.mysql.commit()


async def finish(ctx, task, row, payload, remote):
    if remote.get("status") != "succeeded":
        if remote.get("status") in ("failed", "stopped", "partial-succeeded"):
            task.status, task.stage = "failed", "external_failed"
            if task.plan["body"]["action"] == "test":
                row.test_status = "failed"
            await ctx.mysql.commit()
        return
    if (
        remote.get("workflow_id") != row.workflow_ref
        or remote.get("id") != task.plan.get("external_run_id")
        or remote.get("total_tokens", 0) != 0
    ):
        task.status, task.stage = "failed", "external_identity_rejected"
        if task.plan["body"]["action"] == "test":
            row.test_status = "failed"
        await ctx.mysql.commit()
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "外部运行版本/标识或无模型边界不一致")
    raw = remote.get("outputs", {}).get("result")
    try:
        output = json.loads(raw) if isinstance(raw, str) else raw
    except (ValueError, TypeError):
        output = None
    if output != expected(payload):
        task.status, task.stage = "failed", "output_rejected"
        if task.plan["body"]["action"] == "test":
            row.test_status = "failed"
        await ctx.mysql.commit()
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "流程输出未通过来源与草稿Schema核验")
    await owned_task(ctx, task.id)
    receipt = await ctx.pg.scalar(
        select(ExecutionReceipt).where(ExecutionReceipt.execution_key == task.task_key)
    )
    if receipt is None:
        session = ChatSession(
            user_id=ctx.user.user_id,
            session_type="talent_rag",
            title="工作流草稿",
            context_meta={"workflow_task_id": task.id, "auth_epoch": task.auth_epoch},
        )
        ctx.pg.add(session)
        await ctx.pg.flush()
        message = ChatMessage(
            session_id=session.id,
            sender_role="assistant",
            generation_status="completed",
            content=json.dumps(output, ensure_ascii=False),
        )
        ctx.pg.add(message)
        await ctx.pg.flush()
        ctx.pg.add(
            ExecutionReceipt(
                execution_key=task.task_key,
                task_id=task.id,
                approved_version=row.version_no,
                input_hash=task.plan["hash"],
                result_ref=f"workflow_message:{message.id}",
                effective_at=utc_now(),
            )
        )
        await ctx.pg.commit()
    elif receipt.task_id != task.id or receipt.input_hash != task.plan["hash"]:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    task.status, task.stage, task.progress = "succeeded", "draft_ready", 100
    if task.plan["body"]["action"] == "test":
        row.test_status = "passed"
    task.plan = {**task.plan, "refs": [f"/api/v1/workflows/runs/{task.id}"]}
    await ctx.mysql.commit()


async def execute(ctx, task_id):
    task, row, payload = await owned_task(ctx, task_id)
    if task.stage != "queued" or task.status != "queued":
        return  # includes dispatching/unknown: never blindly POST again
    binding = await bound(ctx, row)
    if task.plan["body"]["action"] == "run" and row.publish_status != "published":
        # Version switches affect only new task creation. This queued task is already pinned.
        pass
    task.status, task.stage = "running", "dispatching"
    task.attempts += 1
    # Source collection may lock a baseline assessment in PG. Release those
    # read locks before the external run; finish re-collects and compares the
    # source. Otherwise a polling reader can hold the task lock while waiting
    # for that PG row, and finish would wait on its task lock in reverse order.
    await ctx.pg.rollback()
    await ctx.mysql.commit()

    async def started(run_id):
        task.plan = {**task.plan, "external_run_id": run_id}
        await ctx.mysql.commit()

    try:
        remote = await run_pinned(binding, payload, ctx.user.user_id, started)
        await finish(ctx, task, row, payload, remote)
    except UncertainRun:
        task.status, task.stage = "paused", "unknown_reconcile_required"
        await ctx.mysql.commit()


async def reconcile(ctx, task_id, expected_version_id=None):
    task, row, payload = await owned_task(ctx, task_id)
    if expected_version_id is not None and row.id != expected_version_id:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    run_id = task.plan.get("external_run_id")
    if task.status in ("succeeded", "failed"):
        return
    if not run_id:
        task.status, task.stage = "paused", "unknown_without_external_id"
        await ctx.mysql.commit()
        return
    try:
        remote = await reconcile_remote(await bound(ctx, row), run_id)
        await finish(ctx, task, row, payload, remote)
    except UncertainRun:
        task.status, task.stage = "paused", "unknown_reconcile_required"
        await ctx.mysql.commit()


async def run_view(ctx, task_id):
    task, row, payload = await owned_task(ctx, task_id)
    receipt = await ctx.pg.scalar(
        select(ExecutionReceipt).where(ExecutionReceipt.execution_key == task.task_key)
    )
    output = None
    if task.status == "succeeded" and receipt:
        if receipt.input_hash != task.plan["hash"] or receipt.approved_version != row.version_no:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if not receipt.result_ref.startswith("workflow_message:"):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        message = await ctx.pg.get(ChatMessage, int(receipt.result_ref.split(":")[1]))
        session = await ctx.pg.get(ChatSession, message.session_id) if message else None
        if not message or not session or session.user_id != ctx.user.user_id:
            raise AppException(ErrorCode.FORBIDDEN)
        output = json.loads(message.content)
        if output != expected(payload):
            raise AppException(ErrorCode.VERSION_CONFLICT)
    return WorkflowRunView(
        task_id=task.id,
        workflow_version_id=row.id,
        version_no=row.version_no,
        code=row.code,
        status=task.status,
        external_run_id=task.plan.get("external_run_id"),
        output=output,
        limitations=["仅草稿，需独立人工核对/审批；不自动合并、调级或派发"]
        + (["外部状态未知，仅对账不可重发"] if task.stage.startswith("unknown") else []),
    )

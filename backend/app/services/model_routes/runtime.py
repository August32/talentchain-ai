"""Normal real-mode execution for the explicitly approved synthetic Standard space.

No budget is opened at startup, no mock fallback, no environment credential discovery.
The server policy labels this isolated synthetic namespace; production/sensitive sources
have no cloud authorization here. Business services still reconstruct/mask their inputs.
"""

import json
from collections import OrderedDict
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.exceptions import AppException, ErrorCode
from app.core.model_runtime_config import MODELS, PRICES, credentials, mode, policy
from app.models.governance import BudgetBatch, ControlEvent, ModelRoute
from app.models.model_execution import ModelDispatch, ModelExecutionApproval
from app.models.mysql_models import SkillComponent
from app.services.model_routes.execution import RoutedExecution, digest
from app.services.model_routes.live_transport import OfficialChatTransport
from app.services.model_routes.provider_capabilities import OfficialCapabilityTransport
from app.services.model_routes.routing import AuthorizedInputs, Registry, blocked

POINTER = "real-model-runtime-active"
_EMBEDDING_CACHE: OrderedDict[tuple[int, str, str], list[list[float]]] = OrderedDict()
_EMBEDDING_CACHE_MAX = 256
RESOURCES = {
    "skill_resume_parse": "talent_archive",
    "skill_semantic_search": "talent_archive",
    "skill_job_match": "position_matching",
    "skill_adaptive_exam": "assessment",
    "skill_training_plan": "training",
    "skill_vanna_ask": "analytics",
    "skill_policy_rag": "policy_kb",
    "model_probe": "operations",
}


def configured():
    from app.core.standard import secrets

    p = policy()
    return (
        bool(credentials())
        and p.get("source_policy") == "synthetic_only"
        and p.get("space_digest") == digest(secrets()["STD_MARK"])
    )


def registry():
    return Registry(
        [
            dict(
                endpoint_ref="runtime_" + cap,
                label="Official Beijing " + cap,
                domain="cloud",
                capabilities=[cap],
                models=[model],
                available=configured(),
                price=dict(
                    currency="CNY", input_per_million=PRICES[cap][0], output_per_million=PRICES[cap][1]
                ),
            )
            for cap, model in MODELS.items()
        ]
    )


async def active(db, lock=False):
    stmt = select(ControlEvent).where(ControlEvent.event_key == POINTER)
    row = await db.scalar(stmt.with_for_update() if lock else stmt)
    if row is None:
        return None, None, {}
    return row, await db.get(BudgetBatch, row.object_id), json.loads(row.payload_ref)


def budget_state(batch, limits, count):
    if batch.status != "approved":
        return batch.status
    if datetime.fromisoformat(limits["expires_at"]) <= datetime.now(UTC):
        return "expired"
    limit = limits.get("call_limit")
    if (limit is not None and count >= limit) or batch.spent + batch.reserved >= batch.budget:
        return "exhausted"
    return "approved"


async def status(ctx):
    if ctx.access is None:
        raise AppException(ErrorCode.FORBIDDEN)
    await ctx.access.refresh()
    await ctx.access.authorize("operations", "read")
    manage = True
    try:
        await ctx.access.authorize("operations", "manage")
    except AppException:
        manage = False
    _, batch, scope = await active(ctx.mysql)
    budget = None
    if batch:
        count = await ctx.mysql.scalar(
            select(func.count())
            .select_from(ModelDispatch)
            .join(ModelExecutionApproval, ModelExecutionApproval.id == ModelDispatch.approval_id)
            .where(ModelExecutionApproval.batch_id == batch.id)
        )
        state = budget_state(batch, scope, count)
        budget = dict(
            batch_id=batch.id,
            status=state,
            budget=str(batch.budget),
            spent=str(batch.spent),
            reserved=str(batch.reserved),
            call_limit=scope.get("call_limit"),
            calls_claimed=count,
        )
    ready = configured()
    # Synthetic indexes are never relabelled as provider embeddings.
    index = "ready" if policy().get("index_model") == MODELS["embedding"] else "requires_rebuild"
    return dict(
        mode=mode(),
        configured=ready,
        budget=budget,
        models=MODELS,
        capabilities=[
            dict(
                capability=cap,
                configured=ready,
                model=model,
                reason=None if ready else "缺少官方配置或合成数据源策略",
            )
            for cap, model in MODELS.items()
        ],
        source_policy="synthetic_only" if ready else "unconfigured",
        index_status=index,
        can_manage=manage,
    )


async def approve_budget(ctx, body, key):
    await ctx.access.refresh()
    await ctx.access.authorize("operations", "manage")
    await ctx.recheck_access()
    if not configured() or mode() != "real":
        blocked("请先配置真实模式及获准的合成数据源")
    # Global existing skill mutex avoids two concurrent administrator approvals.
    mutex = await ctx.mysql.scalar(
        select(SkillComponent).where(SkillComponent.skill_code == "skill_semantic_search").with_for_update()
    )
    if mutex is None:
        blocked("运行配置尚未初始化")
    pointer, previous, scope = await active(ctx.mysql, lock=True)
    intent = digest([ctx.user.user_id, key, body.model_dump(mode="json")])
    receipt = await ctx.mysql.scalar(
        select(ControlEvent).where(ControlEvent.event_key == "real-budget-receipt:" + intent)
    )
    if receipt:
        return await status(ctx)
    if previous and previous.status == "approved":
        raise AppException(ErrorCode.VERSION_CONFLICT, "已有批准批次，请先停止，禁止自动续费")
    batch = BudgetBatch(
        approver_id=ctx.user.user_id,
        unit_price=0,
        currency="CNY",
        budget=Decimal(body.budget),
        reserved=0,
        spent=0,
        status="approved",
    )
    ctx.mysql.add(batch)
    await ctx.mysql.flush()
    scope = dict(
        call_limit=body.call_limit,
        expires_at=(datetime.now(UTC) + timedelta(days=1)).isoformat(),
        intent=intent,
        source_policy="synthetic_only",
    )
    if pointer is None:
        pointer = ControlEvent(
            event_key=POINTER,
            action="real_model_budget",
            object_type="budget_batch",
            object_id=batch.id,
            source_version=1,
            payload_ref=json.dumps(scope),
            status="approved",
        )
        ctx.mysql.add(pointer)
    else:
        pointer.object_id, pointer.payload_ref, pointer.status = batch.id, json.dumps(scope), "approved"
    ctx.mysql.add(
        ControlEvent(
            event_key="real-budget-receipt:" + intent,
            action="real_model_budget_receipt",
            object_type="budget_batch",
            object_id=batch.id,
            source_version=1,
            payload_ref=json.dumps(scope),
            status="completed",
        )
    )
    ctx.audit("approve", "model_budget", batch.id)
    await ctx.mysql.commit()
    return await status(ctx)


async def stop(ctx):
    await ctx.access.refresh()
    await ctx.access.authorize("operations", "manage")
    pointer, batch, _ = await active(ctx.mysql, lock=True)
    if batch:
        batch.status, pointer.status = "stopped", "stopped"
        ctx.audit("stop", "model_budget", batch.id)
        await ctx.mysql.commit()
    return await status(ctx)


async def change_call_limit(ctx, body):
    await ctx.access.refresh()
    await ctx.access.authorize("operations", "manage")
    await ctx.recheck_access()
    pointer, batch, limits = await active(ctx.mysql, lock=True)
    if batch is None or batch.id != body.batch_id:
        raise AppException(ErrorCode.VERSION_CONFLICT, "当前预算批次不匹配")
    # Lock the same budget row as dispatch/reserve; never reset consumed calls.
    await ctx.mysql.get(BudgetBatch, batch.id, with_for_update=True)
    event_key = f"model-call-ceiling:{batch.id}"
    amendment = await ctx.mysql.scalar(select(ControlEvent).where(ControlEvent.event_key == event_key))
    payload = json.dumps({"call_limit": body.call_limit, "actor_id": ctx.user.user_id})
    if amendment is None:
        ctx.mysql.add(
            ControlEvent(
                event_key=event_key,
                action="model_call_ceiling",
                object_type="budget_batch",
                object_id=batch.id,
                source_version=1,
                payload_ref=payload,
                status="approved",
            )
        )
    else:
        amendment.payload_ref = payload
    pointer.payload_ref = json.dumps({**limits, "call_limit": body.call_limit})
    ctx.audit("change_call_limit", "model_budget", batch.id)
    await ctx.mysql.commit()
    return await status(ctx)


class RuntimeExecution:
    live = True

    def __init__(self, ctx, code):
        self.ctx, self.code = ctx, code
        self.token_usage = {"prompt_tokens": 0, "completion_tokens": 0}
        self.before_attempt = self.retry_claim = None

    async def execute(self, scene, capability, payload, validate):
        resource = RESOURCES.get(self.code)
        if not resource or self.ctx.access is None or not configured():
            blocked("真实模型配置或完整数据源授权尚未就绪；不会返回模拟结果")
        if capability not in MODELS:
            blocked("未配置该模型能力")
        # Freeze all nested Pydantic source records before approval and transport.
        payload = jsonable_encoder(payload)
        original = digest(payload)

        async def authority(value):
            from app.core.config import get_settings
            from app.core.standard import validate as check_space

            check_space(get_settings())
            await self.ctx.recheck_access()
            await self.ctx.access.refresh()
            if (
                digest(value) != original
                or not configured()
                or self.ctx.user.username not in policy().get("approved_users", [])
                or not await self.ctx.access.any_authorized(resource)
            ):
                raise AppException(ErrorCode.FORBIDDEN, "模型来源或当前授权已变化")
            return AuthorizedInputs(("internal",), True)

        await authority(payload)
        sessions = async_sessionmaker(self.ctx.mysql.bind, expire_on_commit=False)
        async with sessions() as db:
            pointer, batch, limits = await active(db, lock=True)
            if not batch or pointer.status != "approved" or batch.status != "approved":
                blocked("真实大模型已接入，等待管理员批准调用预算；本次未外发")
            expiry = datetime.fromisoformat(limits["expires_at"])
            if expiry <= datetime.now(UTC):
                blocked("调用预算已到期，请重新批准；不会自动续费")
            endpoint, model = "runtime_" + capability, MODELS[capability]
            embed_cache_key = (batch.id, model, original)
            if capability == "embedding" and batch.spent + batch.reserved < batch.budget:
                cached_vectors = _EMBEDDING_CACHE.get(embed_cache_key)
                if cached_vectors is not None:
                    _EMBEDDING_CACHE.move_to_end(embed_cache_key)
                    return validate([list(vec) for vec in cached_vectors])
            route = await db.scalar(
                select(ModelRoute).where(ModelRoute.endpoint_ref == endpoint, ModelRoute.scenario == scene)
            )
            if route is None:
                db.add(
                    ModelRoute(
                        scenario=scene,
                        capability=capability,
                        data_class="internal",
                        endpoint_ref=endpoint,
                        model_name=model,
                        priority=0,
                        status="active",
                    )
                )
            request_key = getattr(self.ctx, "model_call_key", None) or self.ctx.request_id
            if not request_key:
                # Worker sources have durable task IDs; no process-local retry key.
                request_key = getattr(self.ctx, "model_task_key", None)
            if not request_key:
                blocked("缺少请求或任务的持久执行标识")
            call_key = "real-" + digest([batch.id, self.ctx.user.user_id, request_key, scene, original])
            old = await db.scalar(select(ModelDispatch).where(ModelDispatch.call_key == call_key))
            if old:
                approval_id = old.approval_id
            else:
                incoming = 49152 if capability == "vision" else 32000
                outgoing = 4096 if capability in ("chat", "vision") else 0
                maximum = (
                    Decimal(PRICES[capability][0]) * incoming + Decimal(PRICES[capability][1]) * outgoing
                ) / 1000000
                approval = ModelExecutionApproval(
                    batch_id=batch.id,
                    actor_id=self.ctx.user.user_id,
                    payload_digest=original,
                    expires_at=expiry,
                    scope=dict(
                        scene=scene,
                        capability=capability,
                        data_class="internal",
                        attempts=1,
                        **(
                            {"batch_call_limit": limits["call_limit"]}
                            if limits.get("call_limit") is not None
                            else {}
                        ),
                        input_limit=incoming,
                        input_byte_limit=2_000_000 if capability == "vision" else 64000,
                        output_limit=outgoing,
                        cost_limit=str(maximum),
                        endpoints=[endpoint],
                        models=[model],
                        source_policy="synthetic_only",
                    ),
                )
                db.add(approval)
                await db.flush()
                approval_id = approval.id
            await db.commit()
        cfg = credentials()
        if capability == "chat":
            transport = OfficialChatTransport(
                base_url=cfg["base_url"],
                api_key=cfg["api_key"],
                models=[model],
                input_limit=32000,
                output_limit=4096,
            )
        else:
            transport = OfficialCapabilityTransport(
                base_url=cfg["base_url"],
                api_key=cfg["api_key"],
                capability=capability,
                model=model,
                input_limit=49152 if capability == "vision" else 32000,
            )
        executor = RoutedExecution(
            sessions,
            registry(),
            {endpoint: transport},
            authority,
            self.ctx.user.user_id,
            approval_id,
            call_key,
        )
        executor.before_attempt, executor.retry_claim = self.before_attempt, self.retry_claim
        try:
            result = await executor.execute(scene, capability, payload, validate)
            if capability == "embedding":
                _EMBEDDING_CACHE[embed_cache_key] = [list(vec) for vec in result]
                _EMBEDDING_CACHE.move_to_end(embed_cache_key)
                while len(_EMBEDDING_CACHE) > _EMBEDDING_CACHE_MAX:
                    _EMBEDDING_CACHE.popitem(last=False)
            return result
        finally:
            self.token_usage = executor.token_usage


def factory(ctx, code, agent):
    return RuntimeExecution(ctx, code)

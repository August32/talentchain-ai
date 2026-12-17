"""Authorized, durable execution. Transport and source authority are server injected."""

import asyncio
import hashlib
import json
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import BudgetBatch, ControlEvent, ModelRoute
from app.models.model_execution import ModelDispatch, ModelExecutionApproval
from app.schemas.model_routes import ModelRouteOut
from app.services.model_routes.budget import reserve, settle
from app.services.model_routes.routing import blocked, estimate


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()
    ).hexdigest()


class RoutedExecution:
    """One invocation key cannot send a second request after a crash or replay.

    authority(payload) must reconstruct and reauthorize the FULL payload, returning
    its server-owned labels (history, images, tools, derived values included).
    Transport returns {data, input_tokens, output_tokens}. Unknown outcomes retain
    the full reservation. No environment keys or arbitrary client URLs are used.
    """

    def __init__(self, sessions, registry, transports, authority, actor_id, approval_id, call_key):
        self.sessions, self.registry, self.transports = sessions, registry, transports
        self.authority, self.actor_id = authority, actor_id
        self.approval_id, self.call_key = approval_id, call_key
        self.token_usage = {"prompt_tokens": 0, "completion_tokens": 0}
        self.retry_claim = None
        self.before_attempt = None

    async def execute(self, scene, capability, payload, validate):
        inputs = await self.authority(payload)
        level = inputs.classification()
        async with self.sessions() as db:
            approval = await db.get(ModelExecutionApproval, self.approval_id)
            if approval is None:
                blocked("缺少调用范围批准")
            expiry = (
                approval.expires_at.replace(tzinfo=UTC)
                if approval.expires_at.tzinfo is None
                else approval.expires_at
            )
            scope = approval.scope
            if (
                approval.actor_id != self.actor_id
                or expiry <= datetime.now(UTC)
                or approval.payload_digest != digest(payload)
                or (scene, capability, level)
                != (scope.get("scene"), scope.get("capability"), scope.get("data_class"))
            ):
                raise AppException(ErrorCode.FORBIDDEN, "调用超出批准范围")
            attempts = scope.get("attempts", 0)
            if type(attempts) is not int or not 1 <= attempts <= 3:
                blocked("调用次数上限无效")
            old = await db.scalar(select(ModelDispatch).where(ModelDispatch.call_key == self.call_key))
            if old:
                if old.approval_id != approval.id:
                    raise AppException(ErrorCode.VERSION_CONFLICT)
                if old.status == "completed":
                    return validate(old.result)
                blocked("调用已开始或结果不确定，禁止重发")
            routes = (await db.scalars(select(ModelRoute).where(ModelRoute.deleted_at.is_(None)))).all()
            routes = [
                ModelRouteOut(**{k: getattr(row, k) for k in ModelRouteOut.model_fields}) for row in routes
            ]
            candidates = self.registry.select(routes, scene, capability, inputs)
            candidates = [
                (r, e)
                for r, e in candidates
                if e.endpoint_ref in scope.get("endpoints", []) and r.model_name in scope.get("models", [])
            ]
            if not candidates:
                blocked("批准范围内没有合规端点")
            if len(json.dumps(payload, ensure_ascii=False, default=str).encode()) > scope.get(
                "input_byte_limit", scope.get("input_limit", 0)
            ):
                blocked("完整输入超出批准Token保守上界")
            requested_output = payload.get("max_tokens", 0)
            if type(requested_output) is not int or not 0 <= requested_output <= scope.get(
                "output_limit", 0
            ):
                blocked("请求输出上限超过批准范围")
            maximum = max(
                estimate(e.price, scope.get("input_limit"), scope.get("output_limit"))
                for _, e in candidates
            )
            currencies = {e.price.currency for _, e in candidates}
            if len(currencies) != 1 or maximum * attempts > Decimal(scope.get("cost_limit", "0")):
                blocked("币种或费用上限不符合批准范围")
            await reserve(
                db,
                batch_id=approval.batch_id,
                call_key=self.call_key,
                scope_digest=digest(scope),
                currency=next(iter(currencies)),
                amount=maximum * attempts,
            )
            # reserve holds the batch row lock through commit. Count all durable
            # dispatch attempt allowances under that same lock, including failed
            # and uncertain calls; settling money must never replenish call slots.
            claims = (
                (
                    await db.execute(
                        select(ModelExecutionApproval.scope)
                        .join(ModelDispatch, ModelDispatch.approval_id == ModelExecutionApproval.id)
                        .where(ModelExecutionApproval.batch_id == approval.batch_id)
                    )
                )
                .scalars()
                .all()
            )
            limits = [
                s["batch_call_limit"]
                for s in [scope, *claims]
                if s.get("batch_call_limit") is not None
            ]
            # An explicitly managed ceiling amendment preserves immutable per-call
            # approvals and every consumed attempt; it never changes money/expiry.
            # Setting call_limit to None removes the call-count cap while keeping
            # the monetary budget ceiling and expiry strictly enforced.
            amendment = await db.scalar(
                select(ControlEvent).where(
                    ControlEvent.event_key == f"model-call-ceiling:{approval.batch_id}",
                    ControlEvent.action == "model_call_ceiling",
                    ControlEvent.status == "approved",
                    ControlEvent.object_id == approval.batch_id,
                )
            )
            if amendment is not None:
                amended_limit = json.loads(amendment.payload_ref).get("call_limit")
                limits = [] if amended_limit is None else [amended_limit]
            if limits:
                if any(type(n) is not int or n < 1 for n in limits):
                    blocked("批次外部调用上限无效")
                used = sum(s.get("attempts", 3) for s in claims)
                if used + attempts > min(limits):
                    blocked("批次外部调用次数已达批准上限")
            db.add(
                ModelDispatch(
                    call_key=self.call_key, approval_id=approval.id, status="started", result=None
                )
            )
            try:
                await db.commit()
            except IntegrityError:
                await db.rollback()
                blocked("并发重放已被接管")
            batch_id = approval.batch_id
        # Durable reservation and dispatch claim committed BEFORE the first transport.
        spent, repairs, uncertain = Decimal(0), 0, False
        result = None
        invalid_draft = None
        for attempt in range(attempts):
            if self.before_attempt is not None:
                await self.before_attempt()
            if attempt and self.retry_claim is not None:
                await self.retry_claim()
            fresh = await self.authority(payload)
            if fresh.classification() != level:
                blocked("输入等级已变化")
            async with self.sessions() as db:
                batch = await db.get(BudgetBatch, batch_id, populate_existing=True)
                if expiry <= datetime.now(UTC) or batch is None or batch.status != "approved":
                    blocked("调用批准已到期或批次已停止")
            route, endpoint = candidates[min(attempt, len(candidates) - 1)]
            transport = self.transports.get(endpoint.endpoint_ref)
            if transport is None:
                blocked("服务端传输适配器未安装")
            try:
                async with asyncio.timeout(90):
                    response = await transport(route.model_name, capability, payload, repairs > 0)
                used_in, used_out = response["input_tokens"], response["output_tokens"]
                if (
                    type(used_in) is not int
                    or type(used_out) is not int
                    or not 0 <= used_in <= scope["input_limit"]
                    or not 0 <= used_out <= scope["output_limit"]
                ):
                    blocked("模型用量无法核对")
                spent += estimate(endpoint.price, used_in, used_out)
                self.token_usage["prompt_tokens"] += used_in
                self.token_usage["completion_tokens"] += used_out
                if response.get("status", 200) in (429, 502, 503, 504):
                    continue
                if response.get("status", 200) != 200:
                    break
                try:
                    result = validate(response["data"])
                    break
                except (ValueError, TypeError) as exc:
                    errors = (
                        [
                            {"location": list(e["loc"]), "type": e["type"]}
                            for e in exc.errors(include_input=False, include_url=False)
                        ]
                        if hasattr(exc, "errors")
                        else [{"type": type(exc).__name__}]
                    )
                    invalid_draft = {
                        "unvalidated_draft": response["data"],
                        "validation_errors": errors,
                        "review_required": True,
                    }
                    repairs += 1
                    if repairs > 1:
                        break
            except (TimeoutError, OSError):
                # No usage receipt: reserve the maximum instead of pretending zero cost.
                uncertain = True
                break
            except Exception:
                # Unknown provider failures carry no trustworthy usage receipt.
                # Never expose provider exception text or release its reservation.
                uncertain = True
                break
        async with self.sessions() as db:
            dispatch = await db.scalar(
                select(ModelDispatch).where(ModelDispatch.call_key == self.call_key).with_for_update()
            )
            if not uncertain:
                await settle(db, batch_id=batch_id, call_key=self.call_key, actual=spent)
            dispatch.status = "completed" if result is not None else "uncertain" if uncertain else "failed"
            dispatch.result = (
                result.model_dump(mode="json")
                if hasattr(result, "model_dump")
                else result
                if result is not None
                else invalid_draft
            )
            await db.commit()
        if result is None:
            message = (
                "模型结构校验失败，未通过草稿已隔离保留、未派发，请核对调用回执"
                if invalid_draft is not None
                else "模型处理未完成，请核对调用回执"
            )
            raise AppException(ErrorCode.AI_UPSTREAM_ERROR, message)
        return result

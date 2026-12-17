"""Coordinator-facing service boundaries, caller owns transaction and registry injection.

Missing durable receipts and assistant-run ownership are explicit blocked paths.
No fake run records, live probes, or process-local write receipts are created.
"""

from sqlalchemy import func, select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import ModelRoute
from app.models.model_execution import ModelMutationReceipt
from app.schemas.model_routes import ModelProbeResult, ModelRouteOut, ModelRoutesView
from app.services.model_routes.routing import Registry, blocked


async def access(ctx, action):
    if ctx.access is None:
        raise AppException(ErrorCode.FORBIDDEN)
    await ctx.access.refresh()
    await ctx.access.authorize("operations", action)


def registry(ctx):
    value = getattr(ctx, "model_endpoint_registry", None)
    if not isinstance(value, Registry):
        blocked("服务端端点注册表尚未绑定")
    return value


def view(row):
    return ModelRouteOut(**{key: getattr(row, key) for key in ModelRouteOut.model_fields})


async def list_routes(ctx, page, page_size):
    await access(ctx, "read")
    if type(page) is not int or type(page_size) is not int or page < 1 or not 1 <= page_size <= 100:
        raise AppException(ErrorCode.INVALID_PARAMS)
    can_manage = True
    try:
        await ctx.access.authorize("operations", "manage")
    except AppException as exc:
        if exc.code != ErrorCode.FORBIDDEN:
            raise
        can_manage = False
    base = select(ModelRoute).where(ModelRoute.deleted_at.is_(None))
    total = await ctx.mysql.scalar(select(func.count()).select_from(base.subquery()))
    rows = (
        await ctx.mysql.scalars(
            base.order_by(ModelRoute.id).offset((page - 1) * page_size).limit(page_size)
        )
    ).all()
    return ModelRoutesView(
        items=[view(row) for row in rows],
        endpoints=registry(ctx).choices(),
        total=total,
        page=page,
        page_size=page_size,
        can_manage=can_manage,
    )


async def write_route(ctx, body, if_match, idempotency_key, path):
    if ctx.access is None:
        raise AppException(ErrorCode.FORBIDDEN)
    # Lock the actor first, consistently with access changes and receipt replays.
    await ctx.access.refresh(write=True)
    await ctx.access.authorize("operations", "manage")
    registry(ctx).validate(body.route)
    intent = Intent(ctx.access.space, ctx.access.user.id, "PUT", path, idempotency_key or "")
    token, digest = intent.fingerprint({"body": body.model_dump(mode="json"), "if_match": if_match})
    old = await ctx.mysql.scalar(
        select(ModelMutationReceipt).where(ModelMutationReceipt.intent_hash == token).with_for_update()
    )
    if old:
        if old.request_digest != digest:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        row = await ctx.mysql.get(ModelRoute, old.route_id, populate_existing=True)
        if row is None or row.deleted_at:
            raise AppException(ErrorCode.NOT_FOUND)
        return view(row)
    if body.id is None:
        row = ModelRoute(**body.route.model_dump())
        ctx.mysql.add(row)
    else:
        row = await ctx.mysql.get(ModelRoute, body.id, with_for_update=True, populate_existing=True)
        if row is None or row.deleted_at:
            raise AppException(ErrorCode.NOT_FOUND)
        check_version(if_match, row.row_version)
        for name, value in body.route.model_dump().items():
            setattr(row, name, value)
    await ctx.mysql.flush()
    ctx.mysql.add(
        ModelMutationReceipt(
            intent_hash=token, request_digest=digest, actor_id=ctx.access.user.id, route_id=row.id
        )
    )
    await ctx.mysql.flush()
    return view(row)


async def probe_route(ctx, id, body, idempotency_key, path):
    await access(ctx, "manage")
    row = await ctx.mysql.get(ModelRoute, id, populate_existing=True)
    if row is None or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    registry(ctx).validate(view(row))
    if (
        body.mode == "live"
        and body.budget_batch_id is not None
        and getattr(ctx, "model_execution_factory", None)
    ):
        from app.ai.prompts import render_prompt
        from app.models.model_execution import ModelExecutionApproval

        intent = Intent(ctx.access.space, ctx.access.user.id, "POST", path, idempotency_key or "")
        ctx.model_call_key = intent.fingerprint({"route_id": id, "body": body.model_dump(mode="json")})[0]
        execution = ctx.model_execution_factory(ctx, "model_probe", row.scenario)
        if execution is not None:
            approval_id = getattr(execution, "approval_id", None)
            approval = await ctx.mysql.get(ModelExecutionApproval, approval_id) if approval_id else None
            authorized = approval is not None and approval.batch_id == body.budget_batch_id
            if not authorized:
                from app.services.model_routes.runtime import RuntimeExecution, active

                if isinstance(execution, RuntimeExecution):
                    pointer, batch, _ = await active(ctx.mysql)
                    authorized = bool(
                        pointer
                        and batch
                        and batch.status == "approved"
                        and batch.id == body.budget_batch_id
                    )
            if authorized:
                try:
                    if row.capability == "vision":
                        return ModelProbeResult(
                            route_id=id,
                            mode="live",
                            status="blocked",
                            message="OCR须用已批准的合成图片单独测试，未发起调用",
                        )
                    payload = {"prompt": render_prompt("model_probe", {}), "max_tokens": 8}
                    if row.capability == "embedding":
                        payload = {"texts": ["synthetic connectivity probe"]}
                    elif row.capability == "rerank":
                        payload = {"question": "synthetic", "chunks": [{"chunk_text": "synthetic text"}]}
                    await execution.execute(
                        row.scenario,
                        row.capability,
                        payload,
                        lambda result: (
                            result if result else (_ for _ in ()).throw(ValueError("empty probe"))
                        ),
                    )
                    return ModelProbeResult(
                        route_id=id,
                        mode="live",
                        status="succeeded",
                        message="已获准的固定探测完成，未发送业务材料",
                    )
                except AppException as exc:
                    return ModelProbeResult(
                        route_id=id,
                        mode="live",
                        status="failed" if exc.code == ErrorCode.AI_UPSTREAM_ERROR else "blocked",
                        message="探测未完成，请核对授权范围、费用回执与服务状态",
                    )
    # A simulated probe verifies configuration only, and performs no network I/O.
    return ModelProbeResult(
        route_id=id,
        mode=body.mode,
        status="succeeded" if body.mode == "simulated" else "blocked",
        message="模拟配置检查通过，未验证连通性"
        if body.mode == "simulated"
        else "未提供有效批准或未配置受控探测通道，已阻断",
    )


async def get_run_checks(ctx, id):
    await access(ctx, "read")
    from app.schemas.model_routes import RunChecksView
    from app.services.assistant_service import owned

    row = await owned(ctx, id)
    return RunChecksView(
        run_id=row.id, status="needs_human_review" if row.checks else "pending", items=row.checks
    )

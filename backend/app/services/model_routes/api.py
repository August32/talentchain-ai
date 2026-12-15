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
    # A simulated probe verifies configuration only, and performs no network I/O.
    return ModelProbeResult(
        route_id=id,
        mode=body.mode,
        status="succeeded" if body.mode == "simulated" else "blocked",
        message="模拟配置检查通过，未验证连通性"
        if body.mode == "simulated"
        else "真实探测缺少批准范围及持久预算预留，已阻断",
    )


async def get_run_checks(ctx, id):
    await access(ctx, "read")
    blocked("助手运行所有者与核验证据持久关联尚未接入")

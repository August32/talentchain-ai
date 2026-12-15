"""Model configuration API; assistant-run queries await S4-03 ownership mapping."""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, Path, Query, Request, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError

from app.core.exceptions import AppException, ErrorCode
from app.schemas.common import ApiResponse
from app.schemas.model_routes import (
    ModelProbeInput,
    ModelProbeResult,
    ModelRouteOut,
    ModelRoutesView,
    ModelRouteWrite,
)
from app.services.context import get_context, ok
from app.services.model_routes import api
from app.services.model_routes.routing import Registry

router = APIRouter()


async def context(request: Request, ctx=Depends(get_context)):
    # Only the coordinator/server binds safe metadata; never infer from legacy keys.
    ctx.model_endpoint_registry = getattr(request.app.state, "model_endpoint_registry", Registry())
    return ctx


@router.get("/admin/model-routes", response_model=ApiResponse[ModelRoutesView])
async def list_routes(
    request: Request,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(context),
):
    return ok(request, await api.list_routes(ctx, page, page_size))


@router.put("/admin/model-routes", response_model=ApiResponse[ModelRouteOut])
async def write_route(
    request: Request,
    response: Response,
    body: ModelRouteWrite,
    if_match: str | None = Header(None),
    idempotency_key: str | None = Header(None),
    ctx=Depends(context),
):
    try:
        result = await api.write_route(ctx, body, if_match, idempotency_key, request.url.path)
        await ctx.save()
    except (IntegrityError, StaleDataError) as exc:
        await ctx.mysql.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from exc
    response.headers["ETag"] = f'"{result.row_version}"'
    return ok(request, result)


@router.post("/admin/model-routes/{id}/probe", response_model=ApiResponse[ModelProbeResult])
async def probe(
    request: Request,
    id: Annotated[int, Path(gt=0, le=2**53 - 1)],
    body: ModelProbeInput,
    idempotency_key: str | None = Header(None),
    ctx=Depends(context),
):
    from app.core.contracts import Intent

    # Probe is stateless, performs no live dispatch, and never consumes budget.
    Intent(
        ctx.access.space if ctx.access else "",
        ctx.user.user_id,
        "POST",
        request.url.path,
        idempotency_key or "",
    )
    return ok(request, await api.probe_route(ctx, id, body, idempotency_key, request.url.path))

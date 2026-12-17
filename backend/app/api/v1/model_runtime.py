from fastapi import APIRouter, Depends, Header, Request

from app.schemas.common import ApiResponse
from app.schemas.model_runtime import ModelRuntimeStatus, RuntimeBudgetCreate, RuntimeStop
from app.services.context import get_context, ok
from app.services.model_routes import runtime

router = APIRouter()


@router.get("/admin/model-runtime", response_model=ApiResponse[ModelRuntimeStatus])
async def read_runtime(request: Request, ctx=Depends(get_context)):
    return ok(request, await runtime.status(ctx))


@router.post("/admin/model-runtime/budgets", response_model=ApiResponse[ModelRuntimeStatus])
async def approve_runtime(
    request: Request,
    body: RuntimeBudgetCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(get_context),
):
    return ok(request, await runtime.approve_budget(ctx, body, idempotency_key))


@router.post("/admin/model-runtime/stop", response_model=ApiResponse[ModelRuntimeStatus])
async def stop_runtime(request: Request, body: RuntimeStop, ctx=Depends(get_context)):
    return ok(request, await runtime.stop(ctx))

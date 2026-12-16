"""Interview evaluation API boundary; execution is offline-only."""

import json

from fastapi import APIRouter, Depends, Header, Request, Response

from app.schemas.common import ApiResponse
from app.schemas.evaluation_m9 import (
    EvaluationDatasets,
    EvaluationRunAction,
    EvaluationRunCreate,
    EvaluationRuns,
    EvaluationRunView,
    PromptVersionCreate,
    PromptVersions,
    PromptVersionView,
)
from app.services import evaluation as service
from app.services.context import global_resource, ok

router = APIRouter()
reader = global_resource("operations", "read", "admin")
manager = global_resource("operations", "manage", "admin")


@router.get("/eval/datasets", response_model=ApiResponse[EvaluationDatasets])
async def datasets(request: Request, ctx=Depends(reader)):
    return ok(request, await service.datasets(ctx))


@router.get("/eval/runs", response_model=ApiResponse[EvaluationRuns])
async def runs(request: Request, ctx=Depends(reader)):
    return ok(request, await service.runs(ctx))


@router.post("/eval/runs", response_model=ApiResponse[EvaluationRunView])
async def create_run(
    request: Request,
    body: EvaluationRunCreate,
    idempotency_key: str = Header(alias="Idempotency-Key"),
    ctx=Depends(manager),
):
    return ok(request, await service.create(ctx, body, idempotency_key))


@router.get("/eval/runs/{id}", response_model=ApiResponse[EvaluationRunView])
async def run_detail(id: int, request: Request, ctx=Depends(reader)):
    return ok(request, await service.runs(ctx, id))


@router.post("/eval/runs/{id}/actions", response_model=ApiResponse[EvaluationRunView])
async def run_action(
    id: int,
    request: Request,
    body: EvaluationRunAction,
    idempotency_key: str = Header(alias="Idempotency-Key"),
    ctx=Depends(manager),
):
    result = await service.action(ctx, id, body, idempotency_key)
    if body.action == "export":
        return Response(
            json.dumps(result.model_dump(mode="json"), ensure_ascii=False),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="evaluation-{id}.json"'},
        )
    return ok(request, result)


@router.get("/admin/prompts", response_model=ApiResponse[PromptVersions])
async def prompts(request: Request, ctx=Depends(reader)):
    return ok(request, await service.prompts(ctx))


@router.post("/admin/prompts", response_model=ApiResponse[PromptVersionView])
async def create_prompt(request: Request, body: PromptVersionCreate, ctx=Depends(manager)):
    return ok(request, await service.create_prompt(ctx, body))

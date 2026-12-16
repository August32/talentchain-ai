"""Interview evaluation API boundary; execution is offline-only."""
from fastapi import APIRouter, Depends, Header, Request

from app.core.exceptions import AppException, ErrorCode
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
from app.services.context import global_resource

router = APIRouter()
reader = global_resource("operations", "read", "admin")
manager = global_resource("operations", "manage", "admin")


@router.get("/eval/datasets", response_model=ApiResponse[EvaluationDatasets])
async def datasets(request: Request, ctx=Depends(reader)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)


@router.get("/eval/runs", response_model=ApiResponse[EvaluationRuns])
async def runs(request: Request, ctx=Depends(reader)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)


@router.post("/eval/runs", response_model=ApiResponse[EvaluationRunView])
async def create_run(request: Request, body: EvaluationRunCreate,
                     idempotency_key: str = Header(alias="Idempotency-Key"), ctx=Depends(manager)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)


@router.get("/eval/runs/{id}", response_model=ApiResponse[EvaluationRunView])
async def run_detail(id: int, request: Request, ctx=Depends(reader)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)


@router.post("/eval/runs/{id}/actions", response_model=ApiResponse[EvaluationRunView])
async def run_action(id: int, request: Request, body: EvaluationRunAction,
                     idempotency_key: str = Header(alias="Idempotency-Key"), ctx=Depends(manager)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)


@router.get("/admin/prompts", response_model=ApiResponse[PromptVersions])
async def prompts(request: Request, ctx=Depends(reader)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)


@router.post("/admin/prompts", response_model=ApiResponse[PromptVersionView])
async def create_prompt(request: Request, body: PromptVersionCreate, ctx=Depends(manager)):
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)

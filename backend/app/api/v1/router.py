from fastapi import APIRouter, Depends

from app.api.v1 import (
    access,
    approvals,
    ask_data,
    assessments,
    assistant,
    audit,
    auth,
    capabilities,
    evaluation,
    graph,
    jobs,
    kb,
    mcp,
    model_routes,
    model_runtime,
    quality,
    reviews,
    simulations,
    skills,
    talents,
    tasks,
    training,
    versions,
)
from app.core.contracts import request_guard
from app.schemas.responses import ERROR_RESPONSES

router = APIRouter(prefix="/api/v1", responses=ERROR_RESPONSES, dependencies=[Depends(request_guard)])
router.include_router(capabilities.router)
router.include_router(graph.router)
router.include_router(access.router)
router.include_router(tasks.router)
router.include_router(simulations.router)
router.include_router(quality.router)
router.include_router(reviews.router)
router.include_router(versions.router)
router.include_router(model_routes.router)
router.include_router(model_runtime.router)
router.include_router(assistant.router)
router.include_router(mcp.router)
router.include_router(evaluation.router)
for module in (auth, jobs, talents, assessments, training, ask_data, kb, skills, approvals, audit):
    router.include_router(module.router)

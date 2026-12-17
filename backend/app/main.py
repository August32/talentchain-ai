"""FastAPI 应用主入口与生命周期管理（对齐 02 §3.1 & 05 §1）."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.ai.bootstrap import bootstrap_ai
from app.ai.llm_gateway import LLMGateway
from app.api.v1.router import router
from app.core import (
    RequestContextMiddleware,
    build_envelope,
    check_infrastructure_health,
    close_db_and_redis,
    get_settings,
    init_db_engines,
    register_exception_handlers,
)
from app.core.database import get_mysql_db
from app.core.exceptions import AppException, ErrorCode
from app.core.security import bearer_scheme, get_current_user
from app.models import User
from app.schemas.common import ApiResponse
from app.schemas.responses import ERROR_RESPONSES, Health

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-5.5s [%(name)s] %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    settings = get_settings()
    from app.core.readiness import migration_status
    from app.core.standard import check, require

    await check(settings)
    versions = await migration_status(settings)
    require(all(item["ready"] for item in versions.values()), "incomplete Standard migrations")
    init_db_engines()
    try:
        await bootstrap_ai()
        logger.info(
            "Starting %s [env=%s, ai_mode=%s]",
            settings.app_name,
            settings.app_env,
            "mock" if LLMGateway(audit=False).mock else "real",
        )
        # Both relational markers and migrations were checked before engine creation.
        _app.state.access_space_key = "m0"
        _app.state.access_policy_ready = False
        if settings.ai_mock_mode == "false":
            from app.services.model_routes.runtime import registry

            _app.state.model_endpoint_registry = registry()
        if settings.access_policy_enabled:
            from app.services.access.presets import verify_initialized_space

            async for db in get_mysql_db():
                await verify_initialized_space(db)
            _app.state.access_policy_ready = True
        yield
    finally:
        _app.state.access_space_key = None
        _app.state.access_policy_ready = False
        await close_db_and_redis()
        logger.info("%s shutdown cleanly.", settings.app_name)


async def runtime_health(mysql):
    from sqlalchemy import func, select

    from app.core.model_runtime_config import MODELS, mode, policy
    from app.models.model_execution import ModelDispatch, ModelExecutionApproval
    from app.services.model_routes.runtime import active, budget_state, configured

    _, batch, limits = await active(mysql)
    state = "awaiting_approval"
    if batch:
        count = await mysql.scalar(
            select(func.count())
            .select_from(ModelDispatch)
            .join(ModelExecutionApproval, ModelExecutionApproval.id == ModelDispatch.approval_id)
            .where(ModelExecutionApproval.batch_id == batch.id)
        )
        state = budget_state(batch, limits, count)
    return {
        "mode": mode(),
        "configured": configured(),
        "budget_status": state,
        "index_status": "ready"
        if policy().get("index_model") == MODELS["embedding"]
        else "requires_rebuild",
    }


def create_app() -> FastAPI:
    settings = get_settings()
    ai_mock = LLMGateway(audit=False).mock
    application = FastAPI(
        title="2026AI数字化人才平台 API",
        version="0.1.0",
        description="TalentChain AI 2026 — FastAPI + 四库 + LangGraph + Vanna.ai + Dify",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID", "Content-Disposition", "ETag"],
    )
    application.add_middleware(RequestContextMiddleware)
    register_exception_handlers(application)

    @application.get(
        "/api/v1/health", tags=["System"], response_model=ApiResponse[Health], responses=ERROR_RESPONSES
    )
    async def health_check(
        request: Request, probe_db: bool = False, mysql=Depends(get_mysql_db)
    ) -> dict[str, Any]:
        if probe_db:
            identity = await get_current_user(await bearer_scheme(request))
            account = await mysql.get(User, identity.user_id)
            if not account or account.deleted_at or not account.is_active:
                raise AppException(ErrorCode.UNAUTHORIZED)
            if account.role_code != "admin":
                raise AppException(ErrorCode.FORBIDDEN)
        infra = await check_infrastructure_health() if probe_db else {"mode": "fast"}
        return build_envelope(
            request,
            data={
                "service": settings.app_name,
                "status": "ok",
                "ai_mode": "mock" if ai_mock else "real",
                "llm_main_model": settings.llm_main_model,
                "infrastructure": infra,
                "ai_runtime": await runtime_health(mysql),
            },
        )

    application.include_router(router)
    return application


app = create_app()

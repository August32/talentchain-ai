"""FastAPI 应用主入口与生命周期管理（对齐 02 §3.1 & 05 §1）."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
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
        yield
    finally:
        await close_db_and_redis()
        logger.info("%s shutdown cleanly.", settings.app_name)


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
        expose_headers=["X-Request-ID", "Content-Disposition"],
    )
    application.add_middleware(RequestContextMiddleware)
    register_exception_handlers(application)

    @application.get("/api/v1/health", tags=["System"])
    async def health_check(request: Request, probe_db: bool = False) -> dict[str, Any]:
        infra = await check_infrastructure_health() if probe_db else {"mode": "fast"}
        return build_envelope(
            request,
            data={
                "service": settings.app_name,
                "status": "ok",
                "ai_mode": "mock" if ai_mock else "real",
                "llm_main_model": settings.llm_main_model,
                "infrastructure": infra,
            },
        )

    application.include_router(router)
    return application


app = create_app()

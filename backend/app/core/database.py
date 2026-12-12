"""双关系库（MySQL + PgSQL + Vanna 只读 PgSQL）与 Redis 异步连接池生命周期管理."""

import logging
from collections.abc import AsyncGenerator
from typing import Any

import redis.asyncio as aioredis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import get_settings
from app.core.standard import validate

logger = logging.getLogger(__name__)

_mysql_engine: AsyncEngine | None = None
_pg_engine: AsyncEngine | None = None
_pg_readonly_engine: AsyncEngine | None = None
_mysql_session_factory: async_sessionmaker[AsyncSession] | None = None
_pg_session_factory: async_sessionmaker[AsyncSession] | None = None
_pg_ro_session_factory: async_sessionmaker[AsyncSession] | None = None
_redis_client: aioredis.Redis | None = None


def init_db_engines() -> None:
    global _mysql_engine, _pg_engine, _pg_readonly_engine
    global _mysql_session_factory, _pg_session_factory, _pg_ro_session_factory

    settings = get_settings()
    validate(settings)
    if _mysql_engine is None:
        _mysql_engine = create_async_engine(
            settings.mysql_dsn, pool_pre_ping=True, pool_size=10, max_overflow=20
        )
        _mysql_session_factory = async_sessionmaker(_mysql_engine, expire_on_commit=False)

    if _pg_engine is None:
        _pg_engine = create_async_engine(settings.pg_dsn, pool_pre_ping=True, pool_size=10, max_overflow=20)
        _pg_session_factory = async_sessionmaker(_pg_engine, expire_on_commit=False)

    if _pg_readonly_engine is None:
        _pg_readonly_engine = create_async_engine(
            settings.pg_readonly_dsn, pool_pre_ping=True, pool_size=5, max_overflow=10
        )
        _pg_ro_session_factory = async_sessionmaker(_pg_readonly_engine, expire_on_commit=False)


def get_redis() -> aioredis.Redis:
    global _redis_client
    if _redis_client is None:
        settings = get_settings()
        validate(settings)
        _redis_client = aioredis.from_url(settings.redis_url, encoding="utf-8", decode_responses=True)
    return _redis_client


async def close_db_and_redis() -> None:
    global _mysql_engine, _pg_engine, _pg_readonly_engine, _redis_client
    global _mysql_session_factory, _pg_session_factory, _pg_ro_session_factory

    if _redis_client is not None:
        await _redis_client.aclose()
        _redis_client = None
    if _mysql_engine is not None:
        await _mysql_engine.dispose()
        _mysql_engine = None
        _mysql_session_factory = None
    if _pg_engine is not None:
        await _pg_engine.dispose()
        _pg_engine = None
        _pg_session_factory = None
    if _pg_readonly_engine is not None:
        await _pg_readonly_engine.dispose()
        _pg_readonly_engine = None
        _pg_ro_session_factory = None


async def get_mysql_db() -> AsyncGenerator[AsyncSession, None]:
    if _mysql_session_factory is None:
        init_db_engines()
    assert _mysql_session_factory is not None
    async with _mysql_session_factory() as session:
        yield session


async def get_pg_db() -> AsyncGenerator[AsyncSession, None]:
    if _pg_session_factory is None:
        init_db_engines()
    assert _pg_session_factory is not None
    async with _pg_session_factory() as session:
        yield session


async def get_pg_readonly_db() -> AsyncGenerator[AsyncSession, None]:
    """专供 Vanna.ai NL2SQL 安全问数沙箱使用的只读会话（物理隔离 MySQL 与写权限）."""
    if _pg_ro_session_factory is None:
        init_db_engines()
    assert _pg_ro_session_factory is not None
    async with _pg_ro_session_factory() as session:
        yield session


async def check_infrastructure_health() -> dict[str, Any]:
    """探测 MySQL、PgSQL、Redis 实时连通状态（探测失败返回 degraded 但不崩溃）."""
    init_db_engines()
    status_map: dict[str, str] = {"mysql": "unknown", "pgsql": "unknown", "redis": "unknown"}

    if _mysql_engine is not None:
        try:
            async with _mysql_engine.connect() as conn:
                await conn.execute(select(1))
            status_map["mysql"] = "healthy"
        except Exception as exc:
            logger.warning("MySQL health probe failed: %s", exc)
            status_map["mysql"] = "unreachable"

    if _pg_engine is not None:
        try:
            async with _pg_engine.connect() as conn:
                await conn.execute(select(1))
            status_map["pgsql"] = "healthy"
        except Exception as exc:
            logger.warning("PgSQL health probe failed: %s", exc)
            status_map["pgsql"] = "unreachable"

    try:
        r_client = get_redis()
        await r_client.ping()
        status_map["redis"] = "healthy"
    except Exception as exc:
        logger.warning("Redis health probe failed: %s", exc)
        status_map["redis"] = "unreachable"

    return status_map

"""M0 local Standard environment. No fallback to the Lite dotenv file."""

import os
import re
from pathlib import Path
from uuid import uuid4

from dotenv import dotenv_values
from redis import Redis
from sqlalchemy import Column, MetaData, String, Table, select
from sqlalchemy.ext.asyncio import create_async_engine

ROOT = Path(__file__).resolve().parents[3]
STORE = Path("D:/TalentChain-Standard/storage")
PRIVATE = Path("D:/TalentChain-Standard/private")
PREFIX = "tc:standard:m0:"
metadata = MetaData()
marks = Table("std_space", metadata, Column("key_id", String(64), primary_key=True))


def require(condition, reason):
    if not condition:
        raise RuntimeError("Standard isolation: " + reason)


def secrets():
    path = PRIVATE / "space.env"
    require(path.resolve(strict=True) == path, "unexpected credential path")
    config = dotenv_values(path, interpolate=False)
    for name in ("MY", "PG", "RO", "REDIS", "VECTOR", "JWT", "MARK"):
        require(re.fullmatch("[0-9a-fA-F]{40}", config.get("STD_" + name) or ""), "missing credential")
    return config


def targets():
    d = secrets()
    from app.core.model_runtime_config import MODELS, mode

    live = mode() == "real"
    return dict(
        app_env="standard",
        dify_default_base_url="http://127.0.0.1:28088/v1",
        dify_default_api_key="",
        mysql_dsn=f"mysql+asyncmy://std_app:{d['STD_MY']}@127.0.0.1:23306/std_core?charset=utf8mb4",
        pg_dsn=f"postgresql+asyncpg://std_owner:{d['STD_PG']}@127.0.0.1:25432/std_analytics",
        pg_readonly_dsn=f"postgresql+asyncpg://std_reader:{d['STD_RO']}@127.0.0.1:25432/std_analytics",
        redis_url=f"redis://:{d['STD_REDIS']}@127.0.0.1:26379/0",
        milvus_host="127.0.0.1",
        milvus_port=29530,
        milvus_db_name="std_vectors",
        storage_root=str(STORE),
        jwt_secret_key=d["STD_JWT"],
        seed_demo_data=False,
        enable_demo_quick_login=(PRIVATE / "interview-demo.json").is_file(),
        ai_mock_mode="false" if live else "true",
        llm_main_model=MODELS["chat"] if live else "qwen-plus",
        llm_fast_model=MODELS["chat"] if live else "qwen-turbo",
        embedding_model=MODELS["embedding"] if live else "text-embedding-v3",
        llm_vision_model=MODELS["vision"] if live else "qwen-vl-max",
    )


def validate(settings, *, initial=False):
    require(os.getenv("TC_STANDARD") == "m0", "use scripts/standard.ps1")
    for key, expected in targets().items():
        require(getattr(settings, key) == expected, f"wrong {key}")
    require(STORE.resolve() == STORE, "redirected storage")
    marker = STORE / ".space"
    if not initial:
        require(marker.is_file() and not marker.is_symlink(), "missing file marker")
        require(marker.read_text() == secrets()["STD_MARK"], "wrong file marker")


def vector(settings, *, initial=False):
    from pymilvus import MilvusClient

    validate(settings, initial=initial)
    d = secrets()
    kwargs = dict(uri="http://127.0.0.1:29530", token="root:" + d["STD_VECTOR"], timeout=10)
    db = settings.milvus_db_name
    if initial:
        client = MilvusClient(**kwargs)
        try:
            if db not in client.list_databases():
                client.create_database(db, properties={"std_marker": d["STD_MARK"]})
        finally:
            client.close()
    client = MilvusClient(**kwargs, db_name=db)
    if client.describe_database(db).get("std_marker") != d["STD_MARK"]:
        client.close()
        require(False, "wrong vector marker")
    return client


def check_storage():
    """Test effective write, read and delete permissions with the running interpreter."""
    path = STORE / f".write-check-{uuid4().hex}"
    try:
        probe = path.open("xb")
        try:
            with probe:
                probe.write(b"standard")
            require(path.read_bytes() == b"standard", "storage readback failed")
        finally:
            path.unlink()
    except OSError as exc:
        raise RuntimeError(
            f"Standard storage unavailable at {STORE}. Use D:/TalentChain-Standard/runtime "
            "as UV_PROJECT_ENVIRONMENT and check the directory permissions."
        ) from exc


async def check(settings, *, initial=False):
    validate(settings, initial=initial)
    marker = secrets()["STD_MARK"]
    if initial:
        require(not (STORE / ".space").exists(), "space already initialized")
        STORE.mkdir(parents=True, exist_ok=True)
    check_storage()
    for dsn in (settings.mysql_dsn, settings.pg_dsn):
        engine = create_async_engine(dsn)
        try:
            async with engine.begin() as conn:
                if initial:
                    await conn.run_sync(lambda c: metadata.create_all(c, checkfirst=False))
                    await conn.execute(marks.insert().values(key_id=marker))
                found = await conn.scalar(select(marks.c.key_id).where(marks.c.key_id == marker))
                require(found == marker, "wrong relational marker")
        finally:
            await engine.dispose()
    reader = create_async_engine(settings.pg_readonly_dsn)
    try:
        async with reader.connect() as conn:
            from sqlalchemy import func

            readonly = await conn.scalar(select(func.current_setting("transaction_read_only")))
            require(readonly == "on", "reader must default to read-only")
    finally:
        await reader.dispose()
    with Redis.from_url(settings.redis_url, decode_responses=True, socket_timeout=5) as cache:
        key = PREFIX + "space"
        if initial:
            require(cache.set(key, marker, nx=True), "cache space already exists")
        require(cache.get(key) == marker, "wrong cache marker")
    vector(settings, initial=initial).close()
    if initial:
        if not (STORE / ".space").exists():
            with (STORE / ".space").open("x") as file:
                file.write(marker)
    validate(settings)

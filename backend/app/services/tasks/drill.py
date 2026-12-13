"""Use isolated, throwaway instances for restore validation."""

import asyncio
import os
import secrets
import subprocess
from contextlib import asynccontextmanager

import sqlalchemy as sa
import yaml
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import standard as st

ROOT = st.ROOT / "backend"


def docker(*args, env=None):
    return subprocess.check_output(["docker", *args], env=env, text=True, timeout=90).strip()


@asynccontextmanager
async def disposable(branch):
    mysql = branch == "mysql"
    local_only()
    spec = yaml.safe_load((ROOT.parent / "docker/standard.yml").read_text())
    image = spec["services"]["mysql" if mysql else "pg"]["image"]
    port = 3306 if mysql else 5432
    secret = secrets.token_hex(24)
    env = (
        {"MYSQL_ROOT_PASSWORD": secret, "MYSQL_DATABASE": "drill"}
        if mysql
        else {"POSTGRES_PASSWORD": secret, "POSTGRES_DB": "drill"}
    )
    keys = [arg for key in env for arg in ("-e", key)]
    cid = docker(
        "run",
        "--pull=never",
        "--rm",
        "-d",
        "-p",
        f"127.0.0.1::{port}",
        *keys,
        image,
        env={**os.environ, **env},
    )
    try:
        host, external = docker("port", cid, str(port)).split(":")
        assert host == "127.0.0.1"
        url = sa.URL.create(
            "mysql+asyncmy" if mysql else "postgresql+asyncpg",
            username="root" if mysql else "postgres",
            password=secret,
            host=host,
            port=int(external),
            database="drill",
        )
        engine = create_async_engine(url)
        try:
            for attempt in range(75):
                try:
                    async with engine.connect() as conn:
                        await conn.execute(sa.select(1))
                    break
                except (OSError, sa.exc.DBAPIError, ConnectionError):
                    if attempt == 74:
                        raise
                    await asyncio.sleep(1)
            yield cid, engine
        finally:
            await engine.dispose()
    finally:
        docker("stop", "-t", "2", cid)


def local_only():
    st.require(
        not os.getenv("DOCKER_HOST") and docker("context", "show") in ("desktop-linux", "default"),
        "local Docker required",
    )

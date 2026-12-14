"""Local Standard worker. Run under the Standard interpreter with TC_STANDARD=m0."""

import argparse
import asyncio
import os
import re
import secrets
import subprocess
import sys
from pathlib import Path

from alembic.config import Config
from alembic.runtime.environment import EnvironmentContext
from alembic.script import ScriptDirectory
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.core import standard as st
from app.core.config import get_settings
from app.services.storage_service import LocalStorageAdapter
from app.workers.simulation.space import Space
from app.workers.simulation.worker import serve


def provision(database):
    """Infrastructure DDL only. Bind to the local Standard Compose project."""
    st.require(re.fullmatch("tcdemo[0-9a-f]{32}", database), "invalid database name")
    st.require(not os.getenv("DOCKER_HOST"), "local Docker required")
    context = subprocess.check_output(["docker", "context", "show"], text=True).strip()
    st.require(context in ("default", "desktop-linux"), "local Docker required")
    compose = [
        "docker",
        "compose",
        "--env-file",
        str(st.PRIVATE / "space.env"),
        "-f",
        str(st.ROOT / "docker/standard.yml"),
        "-p",
        "tcstd_m0",
        "exec",
        "-T",
    ]
    subprocess.run(
        [*compose, "mysql", "sh", "-c", 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot'],
        input=f"CREATE DATABASE {database}; GRANT ALL ON {database}.* TO 'std_app'@'%';",
        check=True,
        timeout=30,
        text=True,
    )
    subprocess.run(
        [*compose, "pg", "createdb", "-U", "std_owner", database],
        check=True,
        timeout=30,
    )


def initialize(connection, branch, marker):
    config = Config(str(st.ROOT / "backend/alembic.ini"))
    scripts = ScriptDirectory.from_config(config)

    def plan(current, context):
        st.require(not current, "occupied simulation database")
        return scripts._upgrade_revs(branch + "@head", current)

    with EnvironmentContext(config, scripts, fn=plan) as context:
        context.configure(connection=connection, version_table="alembic_version_" + branch)
        context.run_migrations()
    st.metadata.create_all(connection, checkfirst=False)
    connection.execute(st.marks.insert().values(key_id=marker))


async def resolve(name):
    settings = get_settings()
    st.validate(settings)
    st.require(re.fullmatch(r"demo-[1-9][0-9]*", name), "invalid space")
    return await open_space(st.STORE / "simulations" / name, name, settings)


async def open_space(root, name, settings):
    st.require(re.fullmatch(r"demo-[1-9][0-9]*", name), "invalid space")
    path = root / ".space"
    st.require(path.resolve() == path, "redirected simulation storage")
    fresh = not root.exists()
    if fresh:
        root.mkdir(parents=True, exist_ok=False)
        marker = name + ":" + secrets.token_hex(20)
    else:
        st.require(path.is_file(), "incomplete simulation provisioning")
        marker = path.read_text()
    st.require(re.fullmatch(name + r":[a-f0-9]{40}", marker), "invalid marker")
    database = "tcdemo" + marker.split(":")[1][:32]
    if fresh:
        await asyncio.to_thread(provision, database)
    factories = []
    for branch, url in (("mysql", settings.mysql_dsn), ("pgsql", settings.pg_dsn)):
        engine = create_async_engine(make_url(url).set(database=database), poolclass=NullPool)
        if fresh:
            async with engine.begin() as conn:
                await conn.run_sync(initialize, branch, marker)
        factories.append(async_sessionmaker(engine, expire_on_commit=False))
    if fresh:
        with path.open("x") as file:
            file.write(marker)
    return Space(*factories, LocalStorageAdapter(root), marker)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    asyncio.run(serve(resolve, once=parser.parse_args().once))

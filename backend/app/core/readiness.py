"""Health checks restricted to the already validated Standard environment."""

import asyncio
import time
from uuid import uuid4

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from neo4j import AsyncGraphDatabase
from neo4j.exceptions import ServiceUnavailable
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import standard as st


async def stream_roundtrip(cache, key):
    """Abandon a delivery and recover it with another consumer."""
    group = "health"
    await cache.xgroup_create(key, group, id="0", mkstream=True)
    try:
        await cache.expire(key, 120)
        event = await cache.xadd(key, {"probe": "ok"})
        first = await cache.xreadgroup(group, "a", {key: ">"}, count=1)
        st.require(first and first[0][1][0][0] == event, "stream delivery")
        claimed = await cache.xautoclaim(key, group, "b", 0, "0-0", count=1)
        st.require(claimed[1] == [(event, {"probe": "ok"})], "stream recovery")
        st.require(await cache.xack(key, group, event) == 1, "stream acknowledgement")
        st.require((await cache.xpending(key, group))["pending"] == 0, "stream pending")
    finally:
        await cache.delete(key)


async def check_queue(settings):
    st.validate(settings)
    async with Redis.from_url(settings.redis_url, decode_responses=True, socket_timeout=5) as cache:
        st.require(await cache.get(st.PREFIX + "space") == st.secrets()["STD_MARK"], "cache marker")
        await stream_roundtrip(cache, st.PREFIX + "health:" + uuid4().hex)


async def check_graph(timeout=60):
    secret = st.secrets().get("STD_GRAPH")
    st.require(secret, "missing Neo4j credentials")
    deadline = time.monotonic() + timeout
    async with AsyncGraphDatabase.driver(
        "bolt://127.0.0.1:27687",
        auth=("neo4j", secret),
        connection_timeout=3,
        max_transaction_retry_time=0,
    ) as driver:
        while True:
            try:
                info = await driver.get_server_info()
                st.require(info.agent.startswith("Neo4j/2026.10.2"), "unexpected graph version")
                await driver.verify_connectivity()
                return
            except ServiceUnavailable:
                if time.monotonic() >= deadline:
                    raise RuntimeError("Standard Neo4j unavailable on 27687") from None
                await asyncio.sleep(2)


async def migration_status(settings):
    """Check both branches without creating tables or stamping empty databases."""
    st.validate(settings)
    scripts = ScriptDirectory.from_config(Config(str(st.ROOT / "backend/alembic.ini")))
    result = {}
    for name, dsn in (("mysql", settings.mysql_dsn), ("pgsql", settings.pg_dsn)):
        expected = scripts.get_revision(f"{name}@head").revision
        engine = create_async_engine(dsn)
        try:
            async with engine.connect() as conn:
                current = await conn.run_sync(
                    lambda c, branch=name: MigrationContext.configure(
                        c, opts={"version_table": f"alembic_version_{branch}"}
                    ).get_current_revision()
                )
        finally:
            await engine.dispose()
        if current is not None:
            st.require(
                current in {rev.revision for rev in scripts.walk_revisions(head=expected)},
                "migration branch",
            )
        result[name] = {"current": current, "expected": expected, "ready": current == expected}
    return result

"""Run with TC_STANDARD=m0 and python -m app.workers.tasks."""

import asyncio
import json
import logging
import sys
from datetime import timedelta
from uuid import uuid4

from redis.exceptions import RedisError, ResponseError
from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core import standard as st
from app.core.config import get_settings
from app.core.database import close_db_and_redis, get_redis
from app.core.readiness import migration_status
from app.models.governance import BackupManifest, ControlEvent, Task
from app.models.records import utc_now
from app.services.tasks import backup
from app.services.tasks import ledger as l

STREAM = st.PREFIX + "queue:tasks"
GROUP = "operations"
log = logging.getLogger(__name__)


async def schedule(db):
    row = await db.scalar(
        select(ControlEvent)
        .where(
            ControlEvent.event_key == "schedule:1",
            ControlEvent.status == "scheduled",
            ControlEvent.next_retry_at <= utc_now(),
        )
        .with_for_update(skip_locked=True)
    )
    if not row:
        return
    actor = row.object_id
    params = json.loads(row.payload_ref)
    if not await l.authorized(db, actor, params["epoch"]):
        row.status = "disabled"
        return
    key = l.digest(["scheduled", row.source_version, row.next_retry_at.isoformat()])
    await l.enqueue(
        db, actor, key, "backup", [{"target": "local", "retention_days": params["retention_days"]}]
    )
    row.next_retry_at = utc_now() + timedelta(hours=params["interval_hours"])


async def cleanup(db):
    rows = await db.scalars(
        select(BackupManifest)
        .where(BackupManifest.expires_at <= utc_now())
        .with_for_update(skip_locked=True)
    )
    for b in rows:
        if not b.snapshots.get("expired"):
            try:
                await asyncio.to_thread(backup.expire, b)
            except (RuntimeError, OSError, ValueError, KeyError):
                log.error("Retention suspended for damaged backup %s", b.id)


async def publish(db, cache, stream=STREAM):
    # A committed delivery can be lost with Redis. Re-drive unleased tasks after a grace period.
    rows = await db.execute(
        select(ControlEvent, Task)
        .join(Task, Task.id == ControlEvent.object_id)
        .where(
            ControlEvent.action == "dispatch",
            ControlEvent.status.in_(["pending", "sent"]),
            ControlEvent.next_retry_at <= utc_now(),
            Task.task_type.in_(l.OPERATIONS),
            Task.status.in_(l.ACTIVE),
            or_(Task.expires_at.is_(None), Task.expires_at <= utc_now()),
        )
        .order_by(ControlEvent.next_retry_at)
        .limit(32)
        .with_for_update(skip_locked=True)
    )
    for ev, task in rows:
        await cache.xadd(stream, {"task_id": task.id})
        ev.status = "sent"
        ev.next_retry_at = utc_now() + timedelta(minutes=2)
        ev.attempts += 1
    await db.commit()


async def consume(mysql, pgsql, cache, holder, handler, stream=STREAM, after_commit=None, stale_ms=900000):
    try:
        await cache.xgroup_create(stream, GROUP, id="0", mkstream=True)
    except ResponseError as e:
        if "BUSYGROUP" not in str(e):
            raise
    claimed = await cache.xautoclaim(stream, GROUP, holder, stale_ms, "0-0", count=1)
    messages = claimed[1]
    if not messages:
        result = await cache.xreadgroup(GROUP, holder, {stream: ">"}, count=1, block=1000)
        messages = result[0][1] if result else []
    for mid, fields in messages:
        await l.execute(mysql, pgsql, int(fields["task_id"]), holder, handler, after_commit)
        async with cache.pipeline(transaction=True) as pipe:
            await pipe.xack(stream, GROUP, mid).xdel(stream, mid).execute()


async def run(once=False):
    cfg = get_settings()
    await st.check(cfg)
    st.require(all(v["ready"] for v in (await migration_status(cfg)).values()), "migration required")
    engines = [create_async_engine(dsn, pool_pre_ping=True) for dsn in (cfg.mysql_dsn, cfg.pg_dsn)]
    mysql, pgsql = [async_sessionmaker(e, expire_on_commit=False) for e in engines]
    cache = get_redis()
    holder = uuid4().hex
    maintenance = 0
    try:
        while True:
            try:
                st.require(await cache.get(st.PREFIX + "space") == st.secrets()["STD_MARK"], "redis space")
                async with mysql() as db:
                    if asyncio.get_running_loop().time() >= maintenance:
                        await schedule(db)
                        await cleanup(db)
                        await db.commit()
                        maintenance = asyncio.get_running_loop().time() + 60
                    await publish(db, cache)
                await consume(mysql, pgsql, cache, holder, backup.handler(mysql))
            except (RedisError, SQLAlchemyError) as exc:
                if once:
                    raise
                log.error("Worker transport: %s", type(exc).__name__)
                await asyncio.sleep(3)
            if once:
                break
    finally:
        for engine in engines:
            await engine.dispose()
        await close_db_and_redis()


if __name__ == "__main__":
    asyncio.run(run("--once" in sys.argv))

"""Run serve(resolve) with the server's resolver for pre-provisioned demo spaces."""

import asyncio
import logging
from datetime import UTC, timedelta
from uuid import uuid4

from redis.exceptions import RedisError, ResponseError
from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core import standard as st
from app.core.config import get_settings
from app.core.database import get_redis
from app.core.exceptions import AppException, ErrorCode
from app.core.readiness import migration_status
from app.models.governance import ControlEvent, SimulationEvent, SimulationRun, Task
from app.models.records import utc_now
from app.services.seed_service import DICTIONARY, GENERATOR
from app.services.tasks import ledger
from app.workers.simulation import KIND, label, pointer, summary
from app.workers.simulation.space import bootstrap, step

STREAM = st.PREFIX + "queue:simulations"
GROUP = "simulation"
log = logging.getLogger(__name__)


async def claim(control, tid, holder):
    async with control() as db:
        task = await ledger.locked(db, tid)
        if not task or task.task_type != KIND or task.approval_id or task.status not in ledger.ACTIVE:
            return None
        if not ledger.due(task.expires_at):
            return None
        task.lease_no += 1
        task.attempts += 1
        task.lease_holder = holder
        task.expires_at = utc_now() + ledger.LEASE
        task.status = "running"
        await db.commit()
        return task.lease_no


async def execute(control, tid, resolve, holder=None):
    """The pointer lock fences a single command against pause, reset and competing workers."""
    holder = holder or uuid4().hex
    lease = await claim(control, tid, holder)
    if not lease:
        return
    async with control() as db:
        task = await db.get(Task, tid)
        authorized = await ledger.authorized(db, task.actor_id, task.auth_epoch)
        head = await pointer(db)
        task = await ledger.locked(db, tid)
        if (task.status, task.lease_holder, task.lease_no) != ("running", holder, lease) or ledger.due(
            task.expires_at
        ):
            return
        run = await db.get(SimulationRun, task.plan["run_id"], with_for_update=True)
        meta = await summary(db, run, lock=True) if run else None
        if not meta or meta.result["task_id"] != tid or not head:
            ledger.release(task, "cancelled")
            await db.commit()
            return
        item = task.plan["items"][0]
        building = item["action"] in ("create", "reset")
        current = (
            (head.payload_ref == str(run.id) and run.status == "queued")
            if building
            else (not head.payload_ref and head.object_id == run.id and run.status == "advancing")
        )
        if not current:
            ledger.release(task, "cancelled")
            await db.commit()
            return
        try:
            if not authorized:
                raise AppException(ErrorCode.FORBIDDEN)
            if (
                task.plan["hash"] != ledger.digest([task.actor_id, KIND, [item]])
                or (run.generator_version, run.dictionary_version) != (GENERATOR, DICTIONARY)
                or item
                != dict(
                    action=item["action"],
                    space=label(run),
                    version=run.row_version,
                    cursor=run.cursor_no,
                    seed=run.seed,
                    base=run.base_date.isoformat(),
                    scale=run.scale,
                )
            ):
                raise AppException(ErrorCode.VERSION_CONFLICT)
            space = await resolve(label(run))
            async with space.mysql() as my, space.pgsql() as pg:
                await space.check(label(run), my, pg)
                if building:
                    checksum = await bootstrap(my, pg, space, run, task)
                else:
                    event = await step(my, pg, run, meta.result["digest"])
        except Exception as exc:
            log.error("Simulation task %s stopped (%s)", tid, type(exc).__name__)
            if not isinstance(exc, (AppException, RuntimeError)) and task.attempts < 3:
                ledger.release(task, "retrying")
                task.expires_at = utc_now() + timedelta(seconds=10 * task.attempts)
            else:
                ledger.release(task, "failed")
                task.error_code = str(
                    exc.code if isinstance(exc, AppException) else ErrorCode.DEPENDENCY_UNAVAILABLE
                )
                run.status = "failed" if building else "paused"
                if building:
                    head.payload_ref = ""
            await db.commit()
            return
        if building:
            if head.object_id:
                old = await db.get(SimulationRun, head.object_id, with_for_update=True)
                old.status = "archived"
            head.object_id = run.id
            head.source_version += 1
            head.payload_ref = ""
            meta.result = {**meta.result, "digest": checksum}
        else:
            run.cursor_no = event.event_no
            run.virtual_at = event.scheduled_at.replace(tzinfo=UTC)
            meta.result = {
                **meta.result,
                "approvals": meta.result["approvals"] + int(event.approval_id is not None),
            }
            # Only stable keys cross into the control plane. Approval IDs stay with the dataset.
            db.add(
                SimulationEvent(
                    run_id=run.id,
                    event_no=event.event_no,
                    scheduled_at=run.virtual_at,
                    action=event.action,
                    business_key=event.business_key,
                    result=event.result,
                )
            )
        run.status = "running"
        ledger.advance(task, f"{label(run)}:{run.cursor_no}")
        await db.commit()


async def tick(control, cache, resolve, holder):
    st.require(await cache.get(st.PREFIX + "space") == st.secrets()["STD_MARK"], "redis space")
    async with control() as db:
        rows = await db.scalars(
            select(ControlEvent)
            .join(Task, Task.id == ControlEvent.object_id)
            .where(
                ControlEvent.action == "simulation_dispatch",
                ControlEvent.status.in_(("pending", "sent")),
                ControlEvent.next_retry_at <= utc_now(),
                Task.task_type == KIND,
                Task.status.in_(ledger.ACTIVE),
                or_(Task.expires_at.is_(None), Task.expires_at <= utc_now()),
            )
            .limit(16)
            .with_for_update(skip_locked=True)
        )
        for row in rows:
            await cache.xadd(STREAM, {"task_id": row.object_id})
            row.status = "sent"
            row.attempts += 1
            row.next_retry_at = utc_now() + timedelta(minutes=1)
        await db.commit()
    claimed = await cache.xautoclaim(STREAM, GROUP, holder, 900000, "0-0", count=1)
    messages = claimed[1]
    if not messages:
        results = await cache.xreadgroup(GROUP, holder, {STREAM: ">"}, count=1, block=1000)
        messages = results[0][1] if results else []
    for mid, data in messages:
        await execute(control, int(data["task_id"]), resolve, holder)
        async with cache.pipeline(transaction=True) as pipe:
            await pipe.xack(STREAM, GROUP, mid).xdel(STREAM, mid).execute()


async def serve(resolve, *, once=False):
    cfg = get_settings()
    await st.check(cfg)
    st.require(all(v["ready"] for v in (await migration_status(cfg)).values()), "migration required")
    cache = get_redis()
    try:
        await cache.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
    except ResponseError as exc:
        if "BUSYGROUP" not in str(exc):
            raise
    engine = create_async_engine(cfg.mysql_dsn, pool_pre_ping=True)
    control = async_sessionmaker(engine, expire_on_commit=False)
    holder = uuid4().hex
    try:
        while True:
            try:
                await tick(control, cache, resolve, holder)
            except (OSError, RedisError, SQLAlchemyError):
                if once:
                    raise
                await asyncio.sleep(3)
            if once:
                break
    finally:
        await engine.dispose()

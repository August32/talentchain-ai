"""Simulation control stays in Standard MySQL. Each dataset has its own database pair."""

from datetime import UTC, datetime, time

from sqlalchemy import select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models import User
from app.models.governance import ControlEvent, SimulationEvent, SimulationRun, Task
from app.services.seed_service import DICTIONARY, GENERATOR
from app.services.tasks import ledger

HEAD = "simulation:active"
KIND = "simulation"


def label(run):
    return f"demo-{run.id}"


async def pointer(db):
    return await db.scalar(select(ControlEvent).where(ControlEvent.event_key == HEAD).with_for_update())


async def summary(db, run, *, lock=False):
    query = select(SimulationEvent).where(SimulationEvent.run_id == run.id, SimulationEvent.event_no == 0)
    # A concurrent submit may have committed after the request's initial identity snapshot.
    return await db.scalar(query.with_for_update() if lock else query)


def initial(config):
    return SimulationRun(
        seed=config.seed,
        base_date=config.base_date,
        scale=config.scale.model_dump(),
        virtual_at=datetime.combine(config.base_date, time(), UTC),
        cursor_no=0,
        status="queued",
        generator_version=GENERATOR,
        dictionary_version=DICTIONARY,
    )


async def submit(ctx, body, key, run_id=None, version=None):
    db, actor = ctx.mysql, ctx.user.user_id
    await db.get(User, actor, with_for_update=True, populate_existing=True)
    epoch = await ledger.epoch(db, actor)
    if not await ledger.authorized(db, actor, epoch):
        raise AppException(ErrorCode.FORBIDDEN)
    path = f"/simulations/{run_id}/actions" if run_id else "/simulations"
    token, stamp = Intent("standard", actor, "POST", path, key).fingerprint(body.model_dump(mode="json"))
    head = await pointer(db)
    previous = await db.scalar(select(Task).where(Task.task_key == token).with_for_update())
    if previous:
        if previous.task_type != KIND or previous.plan["request"] != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return await db.get(SimulationRun, previous.plan["run_id"], with_for_update=True), previous
    action = body.action if run_id else "create"
    if run_id:
        run = await db.get(SimulationRun, run_id, with_for_update=True)
        if not run:
            raise AppException(ErrorCode.NOT_FOUND)
        check_version(version, run.row_version)
        if not head or head.object_id != run.id or head.payload_ref:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if run.status == "advancing":
            if action == "advance":
                raise AppException(ErrorCode.VERSION_CONFLICT)
            old = await ledger.locked(db, (await summary(db, run, lock=True)).result["task_id"])
            ledger.release(old, "cancelled")
        run.status = "advancing" if action == "advance" else "paused"
    elif head and (head.object_id or head.payload_ref):
        raise AppException(ErrorCode.VERSION_CONFLICT, "已有模拟运行，请使用重置操作")
    if action in ("create", "reset"):
        if not head:
            head = ControlEvent(
                event_key=HEAD,
                action="activate",
                object_type=KIND,
                object_id=0,
                source_version=1,
                status="recorded",
                payload_ref="",
            )
            db.add(head)
        run = initial(body if action == "create" else body.config(run))
        db.add(run)
        await db.flush()
        # Reserve a new space, keeping the old one readable until both stores have committed.
        head.payload_ref = str(run.id)
        meta = SimulationEvent(
            run_id=run.id,
            event_no=0,
            business_key=label(run),
            action="initialize",
            scheduled_at=run.virtual_at,
            result={"approvals": 0},
        )
        db.add(meta)
    else:
        meta = await summary(db, run, lock=True)
    await db.flush()
    item = dict(
        action=action,
        space=label(run),
        version=run.row_version,
        cursor=run.cursor_no,
        seed=run.seed,
        base=run.base_date.isoformat(),
        scale=run.scale,
    )
    task = Task(
        task_key=token,
        task_type=KIND,
        actor_id=actor,
        auth_epoch=epoch,
        stage=f"simulation_{action}",
        plan={
            "items": [item],
            "refs": [],
            "request": stamp,
            "run_id": run.id,
            "hash": ledger.digest([actor, KIND, [item]]),
        },
        status="queued",
        progress=0,
        attempts=0,
        lease_no=0,
    )
    db.add(task)
    await db.flush()
    meta.result = {**meta.result, "task_id": task.id}
    if action == "pause":
        ledger.advance(task, "paused")
    else:
        db.add(ledger.event("deliver:" + token, "simulation_dispatch", task.id, token))
    ctx.audit(
        "simulation_" + action, KIND, run.id, {"space": label(run), "previous": run_id, "task_id": task.id}
    )
    return run, task

"""Durable graph-only task planning and fenced projection compensation.

No dependency on the backup dispatcher's operation whitelist or stream.
"""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import anyio
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.graph.adapter import GraphAdapter
from app.ai.graph.authority import GraphAuthority
from app.ai.graph.service import current_relation, edge_view, scoped
from app.ai.milvus_init import STANDARD_SPACE
from app.core import standard as st
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import ControlEvent, RoleRule, SyncState, Task
from app.models.talent_history import RelationEvidence
from app.schemas.standard import TaskReceipt
from app.services.access.engine import AccessService, ObjectRef

KIND = "graph_sync"
STREAM = st.PREFIX + "queue:graph"
LEASE = timedelta(minutes=5)


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()


def relation_stamp(row):
    return digest(
        {
            name: getattr(row, name)
            for name in (
                "id",
                "relation_key",
                "version_no",
                "start_type",
                "start_id",
                "end_type",
                "end_id",
                "relation_type",
                "source_type",
                "source_id",
                "source_version",
                "nature",
                "confidence",
                "valid_from",
                "valid_to",
                "review_status",
            )
        }
    )


async def authorize_operations(ctx, action="manage"):
    scoped(ctx)
    async with (
        AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as my,
        AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg,
    ):
        access = await AccessService(my, pg, ctx.user, ctx.access.space).refresh()
        rules = (
            await my.scalars(
                select(RoleRule).where(
                    RoleRule.role_id.in_(access.roles),
                    RoleRule.resource == "operations",
                    RoleRule.action == action,
                    RoleRule.deleted_at.is_(None),
                )
            )
        ).all()
        if any(r.scope_type != "all" or access.bindings[r.role_id].scope_type != "all" for r in rules):
            raise AppException(ErrorCode.FORBIDDEN)
        await access.authorize("operations", action, ObjectRef())


async def enqueue(ctx, request, idempotency_key):
    await authorize_operations(ctx)
    if not idempotency_key or len(idempotency_key) > 128:
        raise AppException(ErrorCode.INVALID_PARAMS)
    authority = GraphAuthority(ctx)
    snapshots = []
    cursor = 0
    while True:
        async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg:
            statement = (
                select(RelationEvidence).where(RelationEvidence.id > cursor).order_by(RelationEvidence.id)
            )
            if request.relation_ids:
                statement = statement.where(RelationEvidence.id.in_(request.relation_ids))
            page = (await pg.scalars(statement.limit(200))).all()
        if not page:
            break
        for row in page:
            latest = await current_relation(ctx, row.relation_key)
            cleanup = latest is None or latest.id != row.id
            if not cleanup:
                try:
                    cleanup = await edge_view(ctx, row, authority) is None
                except AppException as exc:
                    if exc.code != ErrorCode.FORBIDDEN:
                        raise
                    cleanup = True
            snapshots.append(
                dict(id=row.id, version=row.version_no, stamp=relation_stamp(row), cleanup=cleanup)
            )
        cursor = page[-1].id
    snapshots.sort(key=lambda i: not i["cleanup"])
    payload = dict(
        space=STANDARD_SPACE, mode=request.mode, generation=1, items=snapshots, epoch=ctx.user.auth_epoch
    )
    task_key = "graph:" + digest([ctx.access.space, ctx.user.user_id, idempotency_key])
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as my:
        existing = await my.scalar(select(Task).where(Task.task_key == task_key).with_for_update())
        if existing:
            # Compare the request intent, not a newly enumerated source snapshot.
            if existing.plan.get("request") != request.model_dump(mode="json"):
                raise AppException(ErrorCode.VERSION_CONFLICT)
            return TaskReceipt(task_id=existing.id, status=existing.status, progress=existing.progress)
        task = Task(
            task_key=task_key,
            task_type=KIND,
            actor_id=ctx.user.user_id,
            auth_epoch=ctx.user.auth_epoch,
            plan={**payload, "request": request.model_dump(mode="json")},
            stage="queued",
            status="queued",
            progress=0,
            attempts=0,
            lease_no=0,
        )
        my.add(task)
        try:
            await my.flush()
            my.add(
                ControlEvent(
                    event_key=task_key,
                    action=KIND,
                    object_type="task",
                    object_id=task.id,
                    source_version=1,
                    payload_ref=str(task.id),
                    status="pending",
                )
            )
            await my.commit()
        except IntegrityError:
            await my.rollback()
            existing = await my.scalar(select(Task).where(Task.task_key == task_key))
            if existing is None or existing.plan.get("request") != request.model_dump(mode="json"):
                raise AppException(ErrorCode.VERSION_CONFLICT) from None
            task = existing
        return TaskReceipt(task_id=task.id, status=task.status, progress=task.progress)


async def publish_outbox(ctx):
    """Retryable delivery; the graph consumer also accepts duplicate task IDs."""
    await authorize_operations(ctx)
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        events = (
            await db.scalars(
                select(ControlEvent)
                .where(ControlEvent.action == KIND, ControlEvent.status == "pending")
                .order_by(ControlEvent.id)
                .limit(200)
            )
        ).all()
    for event in events:
        await ctx.redis.xadd(STREAM, {"task_id": str(event.object_id)})
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            live = await db.get(ControlEvent, event.id, with_for_update=True)
            if live and live.status == "pending":
                live.status = "published"
                await db.commit()


async def sync_state(db, relation_id, lock=False):
    statement = select(SyncState).where(
        SyncState.target == "graph",
        SyncState.generation == 1,
        SyncState.object_type == "relation_evidence",
        SyncState.object_id == relation_id,
    )
    return await db.scalar(statement.with_for_update() if lock else statement)


async def fence(ctx, task_id, holder, lease):
    await authorize_operations(ctx)
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        task = await db.get(Task, task_id, with_for_update=True, populate_existing=True)
        if (
            task is None
            or task.task_type != KIND
            or task.actor_id != ctx.user.user_id
            or task.auth_epoch != ctx.user.auth_epoch
            or task.status != "running"
            or task.lease_holder != holder
            or task.lease_no != lease
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if task.expires_at is None or task.expires_at.replace(tzinfo=UTC) <= datetime.now(UTC):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        task.expires_at = datetime.now(UTC) + LEASE
        await db.commit()
        return task


async def execute(ctx, task_id, adapter=None, authority=None, holder=None):
    """Server resolver must reconstruct ctx for the task actor, never the consumer."""
    await authorize_operations(ctx)
    holder = holder or uuid4().hex
    adapter, authority = adapter or GraphAdapter(), authority or GraphAuthority(ctx)
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        task = await db.get(Task, task_id, with_for_update=True, populate_existing=True)
        if (
            task is None
            or task.task_type != KIND
            or task.actor_id != ctx.user.user_id
            or task.auth_epoch != ctx.user.auth_epoch
        ):
            raise AppException(ErrorCode.FORBIDDEN)
        if task.status == "succeeded":
            return
        # Never reclaim a running external writer by TTL; stopped-writer recovery is explicit.
        if task.status == "running":
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if task.status not in ("queued", "retrying", "failed"):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        task.lease_no += 1
        task.attempts += 1
        task.lease_holder = holder
        task.status, task.stage = "running", "syncing"
        task.expires_at = datetime.now(UTC) + LEASE
        await db.commit()
        lease = task.lease_no
        plan = task.plan
    owned_tokens = {}
    try:
        for item in plan["items"]:
            await fence(ctx, task_id, holder, lease)
            async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg:
                row = await pg.get(RelationEvidence, item["id"], populate_existing=True)
            if row is None or row.version_no != item["version"] or relation_stamp(row) != item["stamp"]:
                raise AppException(ErrorCode.VERSION_CONFLICT)
            latest = await current_relation(ctx, row.relation_key)
            if not item.get("cleanup") and (latest is None or latest.id != row.id):
                raise AppException(ErrorCode.VERSION_CONFLICT)
            try:
                view = None if item.get("cleanup") else await edge_view(ctx, row, authority)
            except AppException as exc:
                if exc.code != ErrorCode.FORBIDDEN:
                    raise
                view = None
            async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
                state = await sync_state(db, row.id, True)
                if state is None:
                    state = SyncState(
                        target="graph",
                        generation=1,
                        object_type="relation_evidence",
                        object_id=row.id,
                        source_version=row.version_no,
                        watermark=item["stamp"],
                        status="syncing",
                        failures=0,
                    )
                    db.add(state)
                elif state.status == "syncing":
                    raise AppException(ErrorCode.VERSION_CONFLICT)
                state.status, state.watermark, state.source_version = (
                    "syncing",
                    item["stamp"],
                    row.version_no,
                )
                state.error = None
                await db.commit()
                token = state.row_version
                owned_tokens[row.id] = token
            await fence(ctx, task_id, holder, lease)
            if view is None:
                await adapter.delete(row.relation_key)
            else:
                edge, start, end = view
                if plan["mode"] == "rebuild":
                    await adapter.delete(row.relation_key)
                await adapter.publish(
                    dict(
                        key=row.relation_key,
                        version=row.version_no,
                        start=edge.start,
                        end=edge.end,
                        start_type=row.start_type,
                        start_id=row.start_id,
                        start_version=start["version"],
                        end_type=row.end_type,
                        end_id=row.end_id,
                        end_version=end["version"],
                        source_type=row.source_type,
                        source_id=row.source_id,
                        source_version=row.source_version,
                        kind=row.relation_type,
                    )
                )
            await fence(ctx, task_id, holder, lease)
            async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg:
                current = await pg.get(RelationEvidence, row.id, populate_existing=True)
            try:
                refreshed = (
                    await edge_view(ctx, current, authority)
                    if current and not item.get("cleanup")
                    else None
                )
            except AppException as exc:
                if exc.code != ErrorCode.FORBIDDEN:
                    raise
                refreshed = None
            if current is None or relation_stamp(current) != item["stamp"] or refreshed != view:
                raise AppException(ErrorCode.VERSION_CONFLICT)
            async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
                task = await db.get(Task, task_id, with_for_update=True)
                state = await sync_state(db, row.id, True)
                if state.row_version != token or state.status != "syncing":
                    raise AppException(ErrorCode.VERSION_CONFLICT)
                state.status = "ready"
                if task.lease_no != lease or task.lease_holder != holder or task.status != "running":
                    raise AppException(ErrorCode.VERSION_CONFLICT)
                task.progress = 0  # Do not expose hidden relation counts through progress.
                await db.commit()
        await fence(ctx, task_id, holder, lease)
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            task = await db.get(Task, task_id, with_for_update=True)
            if task.lease_no == lease and task.lease_holder == holder:
                task.status, task.stage, task.progress = "succeeded", "complete", 100
                task.lease_holder, task.expires_at = None, None
                await db.commit()
    except BaseException:
        with anyio.CancelScope(shield=True):
            async with AsyncSession(bind=ctx.mysql.bind) as db:
                task = await db.get(Task, task_id, with_for_update=True)
                if task.lease_no == lease and task.lease_holder == holder:
                    task.status, task.error_code = "failed", "graph_sync_failed"
                    task.lease_holder, task.expires_at = None, None
                    for relation_id, owned_token in owned_tokens.items():
                        state = await sync_state(db, relation_id, True)
                        if state and state.row_version == owned_token and state.status == "syncing":
                            state.status, state.error = "failed", "graph_sync_failed"
                            state.failures += 1
                    await db.commit()
        raise


async def recover_stopped_task(ctx, task_id, expected_lease, *, worker_stopped):
    """Management-only proof; never reclaimed while an external writer could survive."""
    if worker_stopped is not True:
        raise AppException(ErrorCode.FORBIDDEN)
    await authorize_operations(ctx)
    async with AsyncSession(bind=ctx.mysql.bind) as db:
        task = await db.get(Task, task_id, with_for_update=True)
        if (
            task is None
            or task.task_type != KIND
            or task.status != "running"
            or task.lease_no != expected_lease
            or task.actor_id != ctx.user.user_id
            or task.auth_epoch != ctx.user.auth_epoch
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        task.status, task.error_code = "failed", "stopped_writer_recovered"
        task.lease_holder, task.expires_at = None, None
        for item in task.plan["items"]:
            state = await sync_state(db, item["id"], True)
            if state and state.status == "syncing":
                state.status, state.error = "failed", "stopped_writer_recovered"
                state.failures += 1
        await db.commit()

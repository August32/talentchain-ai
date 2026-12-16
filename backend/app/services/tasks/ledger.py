"""Transactional task ledger. The queue carries only IDs, never authority."""

import hashlib
import json
import logging
from datetime import UTC, timedelta

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import AuthEpoch, ControlEvent, RoleRule, Task
from app.models.mysql_models import User
from app.models.records import utc_now
from app.models.talent_history import AnalyticsEvent, ExecutionReceipt
from app.schemas.standard import TaskDetails
from app.services.access.engine import AccessService, ObjectRef

OPERATIONS = ("backup", "verify", "restore_drill", "expire")
ACTIVE = ("queued", "running", "retrying")
LEASE = timedelta(minutes=15)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def due(value):
    return value is None or value.replace(tzinfo=UTC) <= utc_now()


async def epoch(db, actor):
    return await db.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == actor).with_for_update())


async def authorized(db, actor, expected):
    user = await db.get(User, actor, with_for_update=True, populate_existing=True)
    legacy = bool(
        user
        and user.is_active
        and not user.deleted_at
        and user.role_code == "admin"
        and user.data_scope == "all"
        and type(expected) is int
        and expected > 0
        and await epoch(db, actor) == expected
    )
    if not legacy:
        return False
    # Internal identity only: actor and epoch have just been checked in storage.
    # This is not a login token and grants no authority by itself.
    identity = CurrentUser(
        user_id=user.id,
        username=user.username,
        display_name=user.display_name,
        role_code=user.role_code,
        dept_id=user.dept_id,
        data_scope=user.data_scope,
        auth_epoch=expected,
        jti="internal-operations",
        exp=0,
    )
    service = AccessService(db, None, identity, "operations")
    try:
        await service.refresh()
        # This worker owns only a MySQL session. A project rule (including a
        # deny) cannot be resolved without the authoritative PG membership set.
        # Refuse the operation rather than ignoring the rule or borrowing scope.
        project_rule = await db.scalar(
            select(RoleRule.id).where(
                RoleRule.role_id.in_(service.roles),
                RoleRule.resource == "operations",
                RoleRule.action == "manage",
                RoleRule.scope_type == "project",
                RoleRule.deleted_at.is_(None),
            )
        )
        if project_rule is not None:
            return False
        # Whole-unit backup/restore has no owner, department or talent object.
        # Only a global binding intersecting a global rule can cover it.
        await service.authorize("operations", "manage", ObjectRef())
    except AppException as exc:
        if exc.code == ErrorCode.FORBIDDEN:
            return False
        raise
    return True


def event(key, action, obj, ref, version=1):
    return ControlEvent(
        event_key=key,
        action=action,
        object_type="task",
        object_id=obj,
        source_version=version,
        payload_ref=ref,
    )


async def enqueue(db, actor, key, kind, items):
    if kind not in OPERATIONS or not items:
        raise AppException(ErrorCode.INVALID_PARAMS)
    # Serialize concurrent first submissions for the same subject, including absent keys.
    current = await epoch(db, actor)
    if not await authorized(db, actor, current):
        raise AppException(ErrorCode.FORBIDDEN)
    fingerprint = digest([actor, kind, items])
    old = await db.scalar(select(Task).where(Task.task_key == key).with_for_update())
    if old:
        if old.plan["hash"] != fingerprint:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return old
    task = Task(
        task_key=key,
        task_type=kind,
        actor_id=actor,
        auth_epoch=current,
        plan={"items": items, "hash": fingerprint, "refs": []},
        stage=kind,
        status="queued",
        progress=0,
        attempts=0,
        lease_no=0,
    )
    db.add(task)
    await db.flush()
    db.add(event("deliver:" + key, "dispatch", task.id, key))
    return task


def view(task):
    if task.task_type == "graph_sync":
        # The internal plan includes cleanup of invisible sources. Its size and
        # identifiers are never a public graph count, including to the actor.
        return TaskDetails(
            task_id=task.id, status=task.status, progress=task.progress,
            row_version=task.row_version, stage=task.stage, actions=[],
            succeeded=0, failed=0, unexecuted=0, result_refs=[],
            error_code=int(task.error_code) if task.error_code else None,
        )
    refs = task.plan.get("refs", [])
    failed = int(task.status == "failed")
    actions = {"failed": ["retry"], "paused": ["resume", "cancel"]}.get(
        task.status, ["cancel"] if task.status in ACTIVE else []
    )
    if task.approval_id or task.task_type not in OPERATIONS:
        actions = []
    return TaskDetails(
        task_id=task.id,
        status=task.status,
        stage=task.stage,
        progress=task.progress,
        row_version=task.row_version,
        actions=actions,
        succeeded=len(refs),
        failed=failed,
        unexecuted=max(0, len(task.plan.get("items", [])) - len(refs) - failed),
        result_refs=refs,
        error_code=int(task.error_code) if task.error_code else None,
    )


async def locked(db, tid):
    return await db.get(Task, tid, with_for_update=True, populate_existing=True)


def release(task, status):
    task.status = status
    task.expires_at = task.lease_holder = None


async def claim(db, tid, holder):
    task = await locked(db, tid)
    if not task or task.status not in ACTIVE or not due(task.expires_at):
        return None
    if task.approval_id or task.task_type not in OPERATIONS:
        return None
    if not await authorized(db, task.actor_id, task.auth_epoch):
        release(task, "failed")
        task.error_code = str(ErrorCode.FORBIDDEN)
        await db.commit()
        return None
    task.status = "running"
    task.lease_holder = holder
    task.expires_at = utc_now() + LEASE
    task.lease_no += 1
    task.attempts += 1
    await db.commit()
    return task.lease_no


async def effect(pg, task, index, handler):
    """One PG transaction per item. File handlers additionally use immutable execution keys."""
    item = task.plan["items"][index]
    key = digest([task.task_key, index])
    fingerprint = digest([task.actor_id, task.task_type, item])
    receipt = await pg.scalar(select(ExecutionReceipt).where(ExecutionReceipt.execution_key == key))
    if receipt:
        if receipt.input_hash != fingerprint or receipt.task_id != task.id:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return receipt.result_ref
    if handler is None:
        return None
    ref = await handler(pg, task, item, key)
    pg.add(
        ExecutionReceipt(
            execution_key=key,
            task_id=task.id,
            approved_version=1,
            input_hash=fingerprint,
            result_ref=ref,
            effective_at=utc_now(),
        )
    )
    pg.add(
        AnalyticsEvent(
            event_key=key,
            action="task_result",
            object_type="task",
            object_id=task.id,
            source_version=1,
            payload_ref=ref,
        )
    )
    await pg.commit()
    return ref


def advance(task, ref):
    refs = [*task.plan["refs"], ref]
    task.plan = {**task.plan, "refs": refs}
    task.checkpoint_ref = ref
    task.progress = len(refs) * 100 // len(task.plan["items"])
    task.expires_at = utc_now() + LEASE
    if task.progress == 100:
        release(task, "succeeded")


async def execute(mysql, pgsql, tid, holder, handler, after_commit=None):
    async with mysql() as db:
        lease = await claim(db, tid, holder)
    if not lease:
        return
    while True:
        async with mysql() as db:
            # Serialize one effect with cancellation. Release the lock between items.
            task = await locked(db, tid)
            if (task.lease_no, task.lease_holder, task.status) != (lease, holder, "running") or due(
                task.expires_at
            ):
                return
            if not await authorized(db, task.actor_id, task.auth_epoch):
                release(task, "failed")
                task.error_code = "40301"
                await db.commit()
                return
            refs = task.plan["refs"]
            try:
                if digest([task.actor_id, task.task_type, task.plan["items"]]) != task.plan["hash"]:
                    raise AppException(ErrorCode.VERSION_CONFLICT)
                async with pgsql() as pg:
                    ref = await effect(pg, task, len(refs), handler)
            except Exception as exc:
                release(task, "failed")
                task.error_code = str(exc.code if isinstance(exc, AppException) else 50302)
                await db.commit()
                logging.getLogger(__name__).error("Task %s stopped: %s", tid, type(exc).__name__)
                return
            if after_commit:
                await after_commit()
            if due(task.expires_at):
                return
            advance(task, ref)
            await db.commit()
            if task.status == "succeeded":
                return

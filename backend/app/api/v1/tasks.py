import json
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import BackupManifest, ControlEvent, Task
from app.models.records import utc_now
from app.schemas.common import ApiResponse, PaginatedData, StrictSnakeModel
from app.schemas.standard import TaskAction, TaskDetails, TaskReceipt, TaskStatus
from app.services.context import get_context, ok, page
from app.services.tasks import ledger as l

router = APIRouter()


class BackupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target: Literal["local"] = "local"
    retention_days: int = Field(default=30, ge=1, le=3650)


class Schedule(BackupInput):
    interval_hours: int = Field(ge=1, le=8760)
    enabled: bool


class ScheduleOut(Schedule):
    id: int
    row_version: int


class Operation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["verify", "restore_drill", "expire"]


class BackupOut(StrictSnakeModel):
    id: int
    backup_key: str
    created_at: datetime
    expires_at: datetime | None
    checksum: str
    expired: bool
    row_version: int


class BackupPage(PaginatedData[BackupOut]):
    schedule: ScheduleOut


def operator(ctx):
    return ctx.user.role_code == "admin" and ctx.user.data_scope == "all"


async def ops(ctx=Depends(get_context)):
    if not operator(ctx):
        raise AppException(ErrorCode.FORBIDDEN)
    return ctx


def request_key(key: str = Header(alias="Idempotency-Key")):
    return key


def intent(ctx, path, key, body):
    return Intent("standard", ctx.user.user_id, "POST", path, key).fingerprint(body.model_dump())


async def save(ctx):
    try:
        await ctx.mysql.commit()
    except IntegrityError as exc:
        await ctx.mysql.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from exc


def receipt(req, t):
    return ok(req, TaskReceipt(task_id=t.id, status=t.status, progress=t.progress))


@router.get("/tasks", response_model=ApiResponse[PaginatedData[TaskDetails]])
async def tasks(
    request: Request,
    status: TaskStatus | None = None,
    scope: Literal["mine", "all"] = "mine",
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(get_context),
):
    stmt = select(Task)
    if scope == "mine":
        stmt = stmt.where(Task.actor_id == ctx.user.user_id)
    elif not operator(ctx):
        raise AppException(ErrorCode.FORBIDDEN)
    if status:
        stmt = stmt.where(Task.status == status)
    if not operator(ctx):
        stmt = stmt.where(Task.task_type.not_in([*l.OPERATIONS, "simulation"]))
    return ok(request, await page(ctx.mysql, stmt.order_by(Task.id.desc()), page_no, page_size, l.view))


async def fetch(ctx, id, write=False):
    t = await l.locked(ctx.mysql, id) if write else await ctx.mysql.get(Task, id)
    if not t:
        raise AppException(ErrorCode.NOT_FOUND)
    if not operator(ctx) and (
        t.actor_id != ctx.user.user_id or t.task_type in (*l.OPERATIONS, "simulation")
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    return t


@router.get("/tasks/{id}", response_model=ApiResponse[TaskDetails])
async def detail(id: int, request: Request, response: Response, ctx=Depends(get_context)):
    t = await fetch(ctx, id)
    response.headers["ETag"] = f'"{t.row_version}"'
    return ok(request, l.view(t))


@router.post("/tasks/{id}/actions", response_model=ApiResponse[TaskReceipt])
async def change(
    id: int,
    body: TaskAction,
    request: Request,
    key=Depends(request_key),
    if_match: str = Header(),
    ctx=Depends(get_context),
):
    t = await fetch(ctx, id, True)
    token, stamp = intent(ctx, f"/tasks/{id}/actions", key, body)
    previous = await ctx.mysql.scalar(
        select(ControlEvent).where(ControlEvent.event_key == token).with_for_update()
    )
    if previous:
        if previous.payload_ref != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return receipt(request, t)
    check_version(if_match, t.row_version)
    if body.action not in l.view(t).actions:
        raise AppException(ErrorCode.WORKFLOW_REQUIRED)
    if body.action != "cancel" and not await l.authorized(ctx.mysql, t.actor_id, t.auth_epoch):
        raise AppException(ErrorCode.FORBIDDEN)
    l.release(t, {"cancel": "cancelled", "resume": "queued", "retry": "retrying"}[body.action])
    if body.action == "cancel":
        # A worker may have died after the last target commit but before its checkpoint.
        ref = await l.effect(ctx.pg, t, len(t.plan["refs"]), None)
        if ref is not None:
            l.advance(t, ref)
            if t.status == "cancelled":
                l.release(t, "cancelled")
    t.error_code = None
    ev = l.event(token, body.action, id, stamp, t.row_version)
    ev.status = "recorded"
    ctx.mysql.add(ev)
    if body.action != "cancel":
        ctx.mysql.add(l.event("deliver:" + token, "dispatch", id, t.task_key))
    ctx.audit(body.action, "task", id)
    await save(ctx)
    return receipt(request, t)


@router.get("/backups", response_model=ApiResponse[BackupPage])
async def backups(
    request: Request,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(ops),
):
    def summary(b):
        expired = b.snapshots.get("expired", False)
        return BackupOut(
            id=b.id,
            backup_key=b.backup_key,
            created_at=b.created_at,
            expires_at=b.expires_at,
            checksum=b.checksum,
            expired=expired,
            row_version=2 if expired else 1,
        )

    result = await page(
        ctx.mysql,
        select(BackupManifest).order_by(BackupManifest.id.desc()),
        page_no,
        page_size,
        summary,
    )
    schedule = await ctx.mysql.scalar(select(ControlEvent).where(ControlEvent.event_key == "schedule:1"))
    config = json.loads(schedule.payload_ref) if schedule else {"interval_hours": 24}
    config.pop("epoch", None)
    config["enabled"] = bool(schedule and schedule.status == "scheduled")
    result["schedule"] = ScheduleOut(id=1, row_version=schedule.source_version if schedule else 1, **config)
    return ok(request, result)


@router.post("/backups", response_model=ApiResponse[TaskReceipt])
async def create(body: BackupInput, request: Request, key=Depends(request_key), ctx=Depends(ops)):
    token, _ = intent(ctx, "/backups", key, body)
    t = await l.enqueue(ctx.mysql, ctx.user.user_id, token, "backup", [body.model_dump()])
    await save(ctx)
    return receipt(request, t)


@router.post("/backups/{id}/actions", response_model=ApiResponse[TaskReceipt])
async def operate(
    id: int,
    body: Operation,
    request: Request,
    key=Depends(request_key),
    if_match: str = Header(),
    ctx=Depends(ops),
):
    b = await ctx.mysql.get(BackupManifest, id, with_for_update=True)
    if not b:
        raise AppException(ErrorCode.NOT_FOUND)
    token, _ = intent(ctx, f"/backups/{id}/actions", key, body)
    if not await ctx.mysql.scalar(select(Task.id).where(Task.task_key == token)):
        check_version(if_match, 2 if b.snapshots.get("expired") else 1)
        if b.snapshots.get("expired") or (
            body.action == "expire" and (not b.expires_at or not l.due(b.expires_at))
        ):
            raise AppException(ErrorCode.INVALID_PARAMS)
    t = await l.enqueue(
        ctx.mysql, ctx.user.user_id, token, body.action, [{"backup_id": id, "checksum": b.checksum}]
    )
    await save(ctx)
    return receipt(request, t)


@router.put("/backup-schedules/{id}", response_model=ApiResponse[ScheduleOut])
async def schedule(id: int, body: Schedule, request: Request, if_match: str = Header(), ctx=Depends(ops)):
    # One installation-wide schedule. Disabled and version 1 until first configuration.
    if id != 1:
        raise AppException(ErrorCode.NOT_FOUND)
    db = ctx.mysql
    row = await db.scalar(
        select(ControlEvent).where(ControlEvent.event_key == "schedule:1").with_for_update()
    )
    check_version(if_match, row.source_version if row else 1)
    if not row:
        row = l.event("schedule:1", "schedule", id, "")
        db.add(row)
    row.object_id = ctx.user.user_id
    row.object_type = "backup_schedule"
    row.source_version += 1
    row.status = "scheduled" if body.enabled else "disabled"
    row.next_retry_at = utc_now()
    row.payload_ref = json.dumps({**body.model_dump(), "epoch": await l.epoch(db, ctx.user.user_id)})
    ctx.audit("schedule", "backup", id, body.model_dump())
    await save(ctx)
    return ok(request, ScheduleOut(id=id, row_version=row.source_version, **body.model_dump()))

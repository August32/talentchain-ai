"""Durable analytics reports; task authority always belongs to its original actor."""

import asyncio
import hashlib
import json
from datetime import timedelta

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AuthEpoch, ControlEvent, Task
from app.models.pgsql_models import ChatMessage
from app.models.records import utc_now
from app.models.talent_history import ExecutionReceipt
from app.schemas.analytics_m8 import AnalyticsExportCreate
from app.services.analytics.reports import render_export
from app.services.storage_service import LocalStorageAdapter, get_storage_provider
from app.services.tasks.ledger import digest

KIND = "analytics_export"


def file_path(task):
    provider = get_storage_provider()
    if not isinstance(provider, LocalStorageAdapter):
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "报告任务需要已配置的本地隔离存储")
    extension = task.plan["body"]["export_format"]
    if extension not in ("docx", "pdf"):
        raise AppException(ErrorCode.INVALID_PARAMS)
    return provider.resolve_safe_path(f"reports/{task.task_key}.{extension}")


async def authorize(ctx, task=None):
    await ctx.recheck_access()
    stamp = await ctx.mysql.get(AuthEpoch, ctx.user.user_id, populate_existing=True)
    if not stamp or stamp.blocked_by or stamp.epoch != ctx.user.auth_epoch:
        raise AppException(ErrorCode.FORBIDDEN)
    if task is not None and (
        task.task_type != KIND or task.actor_id != ctx.user.user_id
        or task.auth_epoch != stamp.epoch
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    if ctx.access is None and ctx.user.role_code not in ("hr", "executive", "admin"):
        raise AppException(ErrorCode.FORBIDDEN)


async def enqueue(ctx, body, key, readonly=None):
    await authorize(ctx)
    # Validate ownership/query/source and the read/export intersection even on replay.
    await render_export(ctx, body, readonly)
    await ctx.mysql.scalar(
        select(AuthEpoch).where(AuthEpoch.user_id == ctx.user.user_id).with_for_update(read=True)
    )
    await authorize(ctx)
    task_key = "analytics-" + digest([ctx.user.user_id, key])
    payload = body.model_dump(mode="json")
    fingerprint = digest(payload)
    task = await ctx.mysql.scalar(select(Task).where(Task.task_key == task_key).with_for_update())
    if task:
        await authorize(ctx, task)
        if task.plan["hash"] != fingerprint:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return task
    task = Task(
        task_key=task_key, task_type=KIND, actor_id=ctx.user.user_id,
        auth_epoch=ctx.user.auth_epoch,
        plan={"body": payload, "hash": fingerprint, "refs": [], "items": [payload],
              "access_enabled": ctx.access is not None,
              "space": ctx.access.space if ctx.access is not None else None},
        stage=KIND, status="queued", progress=0, attempts=0, lease_no=0,
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    ctx.mysql.add(ControlEvent(
        event_key="deliver:" + task_key, action=KIND, object_type="task", object_id=task.id,
        source_version=1, payload_ref=task_key,
    ))
    ctx.audit("analytics_export_requested", "task", task.id)
    await ctx.mysql.commit()
    return task


async def execute(ctx, task_id, readonly=None):
    task = await ctx.mysql.scalar(select(Task).where(Task.id == task_id).with_for_update())
    if not task or task.task_type != KIND:
        raise AppException(ErrorCode.NOT_FOUND)
    try:
        await authorize(ctx, task)
        if task.status == "succeeded":
            return
        if task.status not in ("queued", "running", "retrying"):
            return
        if task.expires_at and task.expires_at.replace(tzinfo=utc_now().tzinfo) > utc_now():
            return
        task.status = "running"
        task.attempts += 1
        task.lease_no += 1
        task.expires_at = utc_now() + timedelta(minutes=5)
        lease = task.lease_no
        await ctx.mysql.commit()
        body = AnalyticsExportCreate.model_validate(task.plan["body"])
        if digest(body.model_dump(mode="json")) != task.plan["hash"]:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        # Serializes target receipt creation even after a MySQL lease expires.
        message = await ctx.pg.get(ChatMessage, body.message_id, with_for_update=True)
        if message is None:
            raise AppException(ErrorCode.NOT_FOUND)
        raw = await render_export(ctx, body, readonly)
        await authorize(ctx, task)
        current = await ctx.mysql.get(Task, task.id, populate_existing=True, with_for_update=True)
        if current.lease_no != lease or current.status != "running":
            raise AppException(ErrorCode.VERSION_CONFLICT)
        key = task.task_key
        receipt = await ctx.pg.scalar(
            select(ExecutionReceipt).where(ExecutionReceipt.execution_key == key)
        )
        path = file_path(task)
        if receipt is None:
            checksum = hashlib.sha256(raw).hexdigest()
            # Atomic replace makes a pre-receipt crash recoverable at one deterministic key.
            temporary = path.with_suffix(path.suffix + ".tmp")
            await asyncio.to_thread(temporary.write_bytes, raw)
            await asyncio.to_thread(temporary.replace, path)
            ctx.pg.add(ExecutionReceipt(
                execution_key=key, task_id=task.id, approved_version=1,
                input_hash=task.plan["hash"], effective_at=utc_now(),
                result_ref=json.dumps({"sha256": checksum}),
            ))
            await ctx.pg.commit()
        elif receipt.task_id != task.id or receipt.input_hash != task.plan["hash"]:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        await authorize(ctx, task)
        task.status, task.progress, task.expires_at = "succeeded", 100, None
        task.plan = {**task.plan, "refs": [f"/api/v1/ask-data/exports/{task.id}/download"]}
        task.checkpoint_ref = task.plan["refs"][0]
        await ctx.mysql.commit()
    except AppException as exc:
        await ctx.pg.rollback()
        if exc.code != ErrorCode.VERSION_CONFLICT:
            await asyncio.to_thread(file_path(task).unlink, missing_ok=True)
            task.status, task.error_code, task.expires_at = "failed", str(exc.code), None
            task.plan = {**task.plan, "refs": []}
            await ctx.mysql.commit()
        raise


async def download(ctx, task_id, readonly=None):
    task = await ctx.mysql.get(Task, task_id)
    if not task or task.task_type != KIND:
        raise AppException(ErrorCode.NOT_FOUND)
    # Never allow another actor (including an admin) to delete or download this report.
    if task.actor_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN)
    try:
        await authorize(ctx, task)
        if task.status != "succeeded":
            raise AppException(ErrorCode.VERSION_CONFLICT)
        await render_export(ctx, AnalyticsExportCreate.model_validate(task.plan["body"]), readonly)
        receipt = await ctx.pg.scalar(
            select(ExecutionReceipt).where(ExecutionReceipt.execution_key == task.task_key)
        )
        if not receipt or receipt.input_hash != task.plan["hash"]:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        raw = await asyncio.to_thread(file_path(task).read_bytes)
        if hashlib.sha256(raw).hexdigest() != json.loads(receipt.result_ref)["sha256"]:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        await authorize(ctx, task)
        return raw, task.plan["body"]["export_format"]
    except AppException as exc:
        if exc.code in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND):
            await asyncio.to_thread(file_path(task).unlink, missing_ok=True)
            task.status, task.error_code = "failed", str(exc.code)
            task.plan = {**task.plan, "refs": []}
            await ctx.mysql.commit()
        raise

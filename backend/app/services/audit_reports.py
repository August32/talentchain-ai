"""Bounded redacted trace queries and authorized report artifacts."""

from datetime import UTC, datetime, timedelta

import anyio
from sqlalchemy import func, select

from app.core.contracts import Intent
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import Task
from app.models.mysql_models import AICallLog, AuditLog
from app.schemas.modules import AICallLogOut, AuditLogOut
from app.services.context import out
from app.services.report_service import build_report
from app.services.storage_service import get_storage_provider


async def authorize(ctx):
    if ctx.access is None:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "审计报告需要当前授权策略")
    await ctx.access.authorize("operations", "read")


def business(row):
    result = out(row, AuditLogOut)
    result["detail_json"] = {"redacted": True} if result["detail_json"] is not None else None
    return result


def model_call(row):
    result = out(row, AICallLogOut)
    result["error_msg"] = "模型调用失败，请核对请求标识" if result.get("error_msg") else None
    return result


async def trace(ctx, request_id):
    await authorize(ctx)
    if not request_id or len(request_id) > 64:
        raise AppException(ErrorCode.INVALID_PARAMS)
    logs = (
        await ctx.mysql.scalars(
            select(AuditLog).where(AuditLog.request_id == request_id).order_by(AuditLog.id).limit(1000)
        )
    ).all()
    calls = (
        await ctx.mysql.scalars(
            select(AICallLog).where(AICallLog.request_id == request_id).order_by(AICallLog.id).limit(1000)
        )
    ).all()
    return {
        "request_id": request_id,
        "business": [business(r) for r in logs],
        "model_calls": [model_call(r) for r in calls],
        "truncated": len(logs) == 1000 or len(calls) == 1000,
    }


async def alerts(ctx):
    await authorize(ctx)
    start = datetime.now(UTC) - timedelta(days=7)
    denied = await ctx.mysql.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.created_at >= start, AuditLog.access_decision == "deny")
    )
    failed = await ctx.mysql.scalar(
        select(func.count())
        .select_from(AICallLog)
        .where(AICallLog.created_at >= start, AICallLog.status == "error")
    )
    items = []
    if denied:
        items.append(
            {
                "kind": "access_denied",
                "count": denied,
                "severity": "warning",
                "message": "近7天有访问拒绝记录，请按请求标识核对授权变更",
            }
        )
    if failed:
        items.append(
            {
                "kind": "model_error",
                "count": failed,
                "severity": "warning",
                "message": "近7天有模型调用失败，报告不包含上游原始错误正文",
            }
        )
    return {"items": items, "window_days": 7}


async def create(ctx, start, end, key, path):
    await authorize(ctx)
    if start.tzinfo is None or end.tzinfo is None or end <= start or end - start > timedelta(days=90):
        raise AppException(ErrorCode.INVALID_PARAMS, "请选择含时区且不超过90天的时间范围")
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", path, key or "")
    token, stamp = intent.fingerprint([start.isoformat(), end.isoformat()])
    old = await ctx.mysql.scalar(select(Task).where(Task.task_key == "audit:" + token).with_for_update())
    if old:
        if old.plan["hash"] != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if old.status == "succeeded":
            return {
                "task_id": old.id,
                "status": old.status,
                "download_url": f"/admin/audit-reports/{old.id}/download",
            }
        task = old
    else:
        task = Task(
            task_key="audit:" + token,
            task_type="audit_report",
            actor_id=ctx.user.user_id,
            auth_epoch=ctx.user.auth_epoch,
            stage="redacted_report",
            status="running",
            progress=0,
            attempts=0,
            lease_no=0,
            plan={"hash": stamp, "start": start.isoformat(), "end": end.isoformat()},
        )
        ctx.mysql.add(task)
        await ctx.mysql.flush()
    task_id = task.id
    logs = (
        await ctx.mysql.scalars(
            select(AuditLog)
            .where(AuditLog.created_at >= start, AuditLog.created_at <= end)
            .order_by(AuditLog.id)
            .limit(1001)
        )
    ).all()
    calls = await ctx.mysql.scalar(
        select(func.count())
        .select_from(AICallLog)
        .where(AICallLog.created_at >= start, AICallLog.created_at <= end)
    )
    if len(logs) > 1000:
        raise AppException(ErrorCode.INVALID_PARAMS, "该范围超过1000条，请缩小报告时间范围")
    rows = [
        {
            "时间": r.created_at.isoformat(),
            "请求标识": r.request_id or "—",
            "动作": r.action,
            "结果": r.access_decision or "已记录",
        }
        for r in logs
    ]
    await ctx.mysql.commit()
    await ctx.recheck_access()
    content = (
        f"业务记录{len(rows)}条，模型调用{calls}次。报告只包含操作元数据，不含敏感正文、提示词或原始错误。"
    )
    data = await anyio.to_thread.run_sync(
        build_report,
        "业务与模型审计报告",
        "docx",
        content,
        {"columns": ["时间", "请求标识", "动作", "结果"], "rows": rows},
        None,
    )
    await ctx.recheck_access()
    path = await anyio.to_thread.run_sync(get_storage_provider().save_bytes, "reports", "audit.docx", data)
    await ctx.recheck_access()
    task = await ctx.mysql.get(Task, task_id, with_for_update=True, populate_existing=True)
    task.plan = {**task.plan, "file": path}
    task.status, task.progress = "succeeded", 100
    ctx.audit("audit_report", "task", task_id, {})
    await ctx.mysql.commit()
    return {
        "task_id": task_id,
        "status": "succeeded",
        "download_url": f"/admin/audit-reports/{task_id}/download",
    }


async def download(ctx, task_id):
    await authorize(ctx)
    row = await ctx.mysql.get(Task, task_id)
    if (
        not row
        or row.task_type != "audit_report"
        or row.actor_id != ctx.user.user_id
        or row.auth_epoch != ctx.user.auth_epoch
        or row.status != "succeeded"
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    await ctx.mysql.commit()
    await ctx.recheck_access()
    data = await anyio.to_thread.run_sync(get_storage_provider().read_bytes, row.plan["file"])
    await ctx.recheck_access()
    ctx.audit("audit_report_download", "task", task_id, {})
    await ctx.mysql.commit()
    return data

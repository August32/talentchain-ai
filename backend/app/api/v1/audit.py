from datetime import datetime

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from sqlalchemy import case, func, select

from app.models.mysql_models import AICallLog, AuditLog
from app.schemas import responses as r
from app.schemas.modules import AICallLogOut, AuditLogOut
from app.services.context import get_context, ok, out, page, roles

router = APIRouter()
legacy_admin = roles("admin")


async def admin(ctx=Depends(get_context)):
    if ctx.access is not None:
        from app.services.access.engine import ObjectRef

        await ctx.access.authorize("operations", "read", ObjectRef())
    else:
        return await legacy_admin(ctx)
    return ctx


@router.get("/admin/traces/{request_id}")
async def trace(request_id: str, request: Request, ctx=Depends(admin)):
    from app.services.audit_reports import trace

    return ok(request, await trace(ctx, request_id))


@router.get("/admin/alerts")
async def alerts(request: Request, ctx=Depends(admin)):
    from app.services.audit_reports import alerts

    return ok(request, await alerts(ctx))


@router.post("/admin/audit-reports")
async def report(
    request: Request,
    start_time: datetime,
    end_time: datetime,
    idempotency_key: str | None = Header(None),
    ctx=Depends(admin),
):
    from app.services.audit_reports import create

    return ok(request, await create(ctx, start_time, end_time, idempotency_key, request.url.path))


@router.get("/admin/audit-reports/{id}/download")
async def download(id: int, ctx=Depends(admin)):
    from app.services.audit_reports import download

    return Response(
        await download(ctx, id),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": 'attachment; filename="audit-report.docx"'},
    )


def audit_view(ctx, row):
    result = out(row, AuditLogOut)
    if ctx.access is not None and result["detail_json"] is not None:
        result["detail_json"] = {"redacted": True}
    return result


def call_view(ctx, row):
    result = out(row, AICallLogOut)
    if ctx.access is not None and result["error_msg"]:
        result["error_msg"] = "调用失败，请按请求标识核查"
    return result


@router.get("/admin/audit-logs", responses=r.documented(r.Page[r.mod.AuditLogOut]))
async def logs(
    request: Request,
    action: str | None = None,
    username: str | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(admin),
):
    stmt = select(AuditLog)
    for key, value in {"action": action, "username": username}.items():
        if value:
            stmt = stmt.where(getattr(AuditLog, key) == value)
    if start_time:
        stmt = stmt.where(AuditLog.created_at >= start_time)
    if end_time:
        stmt = stmt.where(AuditLog.created_at <= end_time)
    return ok(
        request,
        await page(
            ctx.mysql,
            stmt.order_by(AuditLog.id.desc()),
            page_no,
            page_size,
            lambda row: audit_view(ctx, row),
        ),
    )


@router.get("/admin/ai-call-logs", responses=r.documented(r.mod.AICallLogPageData))
async def calls(
    request: Request,
    agent_type: str | None = None,
    model_name: str | None = None,
    status: str | None = None,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(admin),
):
    stmt = select(AICallLog)
    for key, value in {"agent_type": agent_type, "model_name": model_name, "status": status}.items():
        if value:
            stmt = stmt.where(getattr(AICallLog, key) == value)
    result = await page(
        ctx.mysql,
        stmt.order_by(AICallLog.id.desc()),
        page_no,
        page_size,
        lambda row: call_view(ctx, row),
    )
    sub = stmt.subquery()
    metrics = (
        await ctx.mysql.execute(
            select(
                func.count(),
                func.sum(sub.c.prompt_tokens + sub.c.completion_tokens),
                func.avg(sub.c.latency_ms),
                func.sum(case((sub.c.status == "error", 1), else_=0)),
            ).select_from(sub)
        )
    ).one()
    result["summary"] = {
        "total_calls": metrics[0],
        "total_tokens": int(metrics[1] or 0),
        "avg_latency_ms": int(metrics[2] or 0),
        "error_rate": float(metrics[3] or 0) / max(1, metrics[0]),
    }
    return ok(request, result)

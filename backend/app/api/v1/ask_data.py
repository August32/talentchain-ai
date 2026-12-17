import anyio
from fastapi import APIRouter, Depends, Header, Query, Request, Response
from sqlalchemy import delete, select

from app.ai.agents.data_decision import decide
from app.core.database import get_pg_readonly_db
from app.core.exceptions import AppException, ErrorCode
from app.models.enums import SessionType
from app.models.pgsql_models import ChatMessage, ChatSession
from app.schemas import responses as r
from app.schemas.analytics_m8 import (
    AnalyticsAskRequest,
    AnalyticsExportCreate,
    AnalyticsResult,
    AnalyticsScope,
)
from app.schemas.common import ApiResponse
from app.schemas.knowledge import PolicyResult
from app.schemas.modules import AskDataExportRequest, ChatMessageOut, ChatSessionOut
from app.schemas.standard import TaskReceipt
from app.services.chat_service import owned_session, streaming
from app.services.context import get_context, ok, out, page, roles
from app.services.report_service import export_report

router = APIRouter()
legacy_reader = roles("hr", "executive", "admin")


async def reader(ctx=Depends(get_context)):
    if ctx.access is None:
        return await legacy_reader(ctx)
    if not await ctx.access.any_authorized("analytics"):
        raise AppException(ErrorCode.FORBIDDEN)
    # The query and export services independently scope their actual source rows.
    return ctx


@router.get("/dashboard/metrics", response_model=ApiResponse[AnalyticsResult])
async def dashboard_metrics(request: Request, scope: AnalyticsScope = Depends(), ctx=Depends(reader)):
    from app.services.analytics import compute

    return ok(request, (await compute(ctx, scope)).model_dump(mode="json"))


@router.post("/ask-data/exports", response_model=ApiResponse[TaskReceipt])
async def create_export(
    request: Request,
    body: AnalyticsExportCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=128),
    ctx=Depends(reader),
    readonly=Depends(get_pg_readonly_db),
):
    from app.services.analytics_tasks import enqueue

    task = await enqueue(ctx, body, idempotency_key, readonly)
    return ok(request, TaskReceipt(task_id=task.id, status=task.status, progress=task.progress))


@router.get("/ask-data/exports/{task_id}/download", response_class=r.Response, responses=r.EXPORT)
async def download_export(task_id: int, ctx=Depends(reader), readonly=Depends(get_pg_readonly_db)):
    from app.services.analytics_tasks import download

    raw, extension = await download(ctx, task_id, readonly)
    return Response(raw, media_type={
        "pdf": "application/pdf",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }[extension], headers={
        "Content-Disposition": f'attachment; filename="talent_report.{extension}"',
    })


@router.post("/ask-data/stream", response_class=r.StreamingResponse, responses=r.STREAM)
async def ask(
    request: Request, body: AnalyticsAskRequest, ctx=Depends(reader), readonly=Depends(get_pg_readonly_db)
):
    from app.services.analytics import compute, fingerprint, resolve_scope

    scope = await resolve_scope(ctx, body)
    skill = await ctx.skill("skill_vanna_ask", rate=True)
    gateway = ctx.gateway("skill_vanna_ask", "data_decision", request.state.request_id)

    async def produce(history):
        if scope is not None:
            clarification = getattr(ctx, "analytics_clarification", None)
            if clarification:
                from app.services.analytics import result

                value = result(scope, "clarification_required", clarification=clarification)
            else:
                value = await compute(ctx, scope)
            data = value.model_dump(mode="json")
            ctx.analytics_source = {
                "version": 1,
                "resource": "analytics",
                "kind": "analytics_m8",
                "scope": data["scope"],
                "auth_epoch": ctx.user.auth_epoch,
                "digest": fingerprint(value.model_dump(exclude={"query_id", "data_as_of"})),
            }
            yield (
                "chart_data",
                {
                    "generated_sql": "",
                    "recommended_chart": "table",
                    "columns": value.columns,
                    "rows": value.rows,
                    "analytics_result": data,
                    "analytics_source": ctx.analytics_source,
                },
            )
            from app.services.analytics import summary

            if gateway.execution is not None and not gateway.mock and value.status == "ready":
                # Live interpretation is optional and must use the same authorized
                # program-recomputed statistics as chart/export. The normal demo
                # keeps its deterministic summary without provider configuration.
                if ctx.access is not None:
                    page_ids, _ = await ctx.access.analytics_projection("page")
                    model_ids, _ = await ctx.access.analytics_projection("model")
                    if (set(page_ids) != set(model_ids)
                            or data["scope"]["metric"] != "structure"
                            or data["scope"]["dimension"] != "department"
                            or value.columns != ["dept_name", "count", "percentage"]):
                        raise AppException(ErrorCode.FORBIDDEN, "图表与模型的当前授权范围不同")
                yield "delta", {"content": "模型试验解读（需人工复核，统计以图表及导出复算值为准）：\n"}
                async for text in gateway.stream(
                    "analysis", {"question": body.question, "statistics": data,
                                 "scope_semantics": {
                                     "department_id": "过滤条件null表示无部门过滤，非记录字段为空",
                                     "missing_dimensions": "未知分类保留，不得推断被排除",
                                 }},
                    mock_text=summary(value)
                ):
                    yield "delta", {"content": text}
            else:
                yield "delta", {"content": summary(value)}
            return
        # Do not feed historical statistics to a model before source revalidation.
        if body.session_id:
            history = []
        source = decide(ctx, gateway, readonly, body.question, history, skill.custom_preference_rule)
        try:
            async for item in source:
                yield item
        finally:
            with anyio.CancelScope(shield=True):
                await source.aclose()

    return await streaming(ctx, request, "ask_data", body, gateway, produce, readonly=readonly)


@router.post("/ask-data/export", response_class=r.Response, responses=r.EXPORT)
async def export(
    request: Request, body: AskDataExportRequest, ctx=Depends(reader), readonly=Depends(get_pg_readonly_db)
):
    await owned_session(ctx, body.session_id, "ask_data")
    message = await ctx.pg.get(ChatMessage, body.message_id)
    if (
        not message
        or message.session_id != body.session_id
        or message.sender_role != "assistant"
        or not message.chart_payload
    ):
        raise AppException(ErrorCode.NOT_FOUND)
    raw = await export_report(ctx, body, message, readonly)
    media = {
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pdf": "application/pdf",
    }
    return Response(
        raw,
        media_type=media[body.export_format],
        headers={"Content-Disposition": f'attachment; filename="talent_report.{body.export_format}"'},
    )


@router.get("/chat/sessions", responses=r.documented(r.Page[r.mod.ChatSessionOut]))
async def sessions(
    request: Request,
    session_type: SessionType | None = None,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(get_context),
):
    stmt = select(ChatSession).where(ChatSession.user_id == ctx.user.user_id)
    if ctx.access is not None:
        stmt = stmt.where(ChatSession.context_meta["auth_epoch"].as_integer() == ctx.user.auth_epoch)
    if session_type:
        stmt = stmt.where(ChatSession.session_type == session_type)
    return ok(
        request,
        await page(
            ctx.pg,
            stmt.order_by(ChatSession.updated_at.desc()),
            page_no,
            page_size,
            lambda r: out(r, ChatSessionOut),
        ),
    )


@router.get("/chat/sessions/{id}/messages", responses=r.documented(r.Items[r.mod.ChatMessageOut]))
async def messages(
    id: int, request: Request, ctx=Depends(get_context), readonly=Depends(get_pg_readonly_db)
):
    session = await owned_session(ctx, id)
    rows = (
        await ctx.pg.scalars(
            select(ChatMessage).where(ChatMessage.session_id == id).order_by(ChatMessage.id)
        )
    ).all()
    if session.session_type == "ask_data":
        from app.services.analytics import validate_message

        for row in rows:
            await validate_message(ctx, row, readonly)
    if session.session_type == "policy_rag":
        from app.services.kb_service import validate_policy_message

        for row in rows:
            await validate_policy_message(ctx, row)
    if session.session_type == "talent_rag":
        from app.services.talent_rag import validate_talent_message

        for row in rows:
            await validate_talent_message(ctx, row)
    items = [out(row, ChatMessageOut) for row in rows]
    if ctx.access is not None:
        for item, row in zip(items, rows, strict=True):
            if row.source_query is not None:
                item["generated_sql"] = (row.chart_payload or {}).get("generated_sql")
    return ok(request, {"items": items})


@router.get("/chat/messages/{id}/sources", responses=r.documented(PolicyResult))
async def policy_sources(id: int, request: Request, ctx=Depends(get_context)):
    from app.services.kb_service import read_sources

    return ok(request, await read_sources(ctx, id))


@router.delete("/chat/sessions/{id}", responses=r.documented(None))
async def delete_session(id: int, request: Request, ctx=Depends(get_context)):
    await owned_session(ctx, id)
    await ctx.pg.execute(delete(ChatMessage).where(ChatMessage.session_id == id))
    await ctx.pg.execute(delete(ChatSession).where(ChatSession.id == id))
    await ctx.pg.commit()
    await ctx.redis.delete("tc:chat_mem:" + str(id))
    return ok(request)

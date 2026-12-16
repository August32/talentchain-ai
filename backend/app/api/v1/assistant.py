from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import StreamingResponse

from app.core.contracts import check_version
from app.core.exceptions import AppException, ErrorCode
from app.schemas.assistant import (
    AssistantAction,
    AssistantBriefings,
    AssistantRunView,
    AssistantStart,
    MemorySettings,
    MemoryView,
    ReadToolCall,
    ReadToolResult,
)
from app.schemas.common import ApiResponse
from app.schemas.model_routes import RunChecksView
from app.services import assistant_service as service
from app.services.chat_service import event
from app.services.context import get_context, ok

router = APIRouter()


@router.get("/assistant/briefings", response_model=ApiResponse[AssistantBriefings])
async def briefings(request: Request, page: str = "dashboard", ctx=Depends(get_context)):
    from app.ai.supervisor.briefings import briefings as build

    return ok(request, await build(ctx, page))


@router.post("/mcp/call", response_model=ApiResponse[ReadToolResult])
async def read_tool(request: Request, body: ReadToolCall, ctx=Depends(get_context)):
    from app.ai.mcp import call

    return ok(request, await call(ctx, body))


@router.post("/assistant/runs", response_model=ApiResponse[AssistantRunView])
async def create(
    request: Request,
    body: AssistantStart,
    idempotency_key: str | None = Header(None),
    ctx=Depends(get_context),
):
    return ok(request, service.view(await service.create(ctx, body, idempotency_key)))


@router.get("/assistant/runs/{id}", response_model=ApiResponse[AssistantRunView])
async def detail(request: Request, id: int, ctx=Depends(get_context)):
    return ok(request, service.view(await service.owned(ctx, id)))


@router.get("/assistant/runs/{id}/checks", response_model=ApiResponse[RunChecksView])
async def checks(request: Request, id: int, ctx=Depends(get_context)):
    row = await service.owned(ctx, id)
    return ok(
        request,
        RunChecksView(
            run_id=row.id, status="needs_human_review" if row.checks else "pending", items=row.checks
        ),
    )


@router.post("/assistant/runs/{id}/actions", response_model=ApiResponse[AssistantRunView])
async def action(
    request: Request,
    id: int,
    body: AssistantAction,
    if_match: str | None = Header(None),
    ctx=Depends(get_context),
):
    row = await service.owned(ctx, id, lock=True)
    check_version(if_match, row.row_version)
    if body.action == "stop":
        row.status, row.stop_reason = "cancelled", "用户已停止，未完成步骤未执行"
    elif body.action == "remove_tags":
        row.tags = [tag for tag in row.tags if tag not in body.talent_ids]
        row.results, row.checks = [], []
        row.status, row.stop_reason = "interrupted", "对象标签已移除，请按新范围新建运行"
    elif row.status == "paused" and row.stop_reason is None:
        pass
    elif row.status == "running" and (
        row.updated_at.replace(tzinfo=UTC) if row.updated_at.tzinfo is None else row.updated_at
    ) < datetime.now(UTC) - timedelta(seconds=120):
        row.status, row.stop_reason = "paused", None
    else:
        raise AppException(ErrorCode.VERSION_CONFLICT, "此运行不可恢复，请新建运行")
    await ctx.save()
    return ok(request, service.view(row))


@router.post("/assistant/runs/{id}/stream")
async def stream(request: Request, id: int, ctx=Depends(get_context)):
    row = await service.owned(ctx, id)
    if row.status != "paused":
        raise AppException(ErrorCode.VERSION_CONFLICT)
    from app.models.pgsql_models import ChatMessage

    message = ChatMessage(
        session_id=row.session_id, sender_role="assistant", content="", generation_status="streaming"
    )
    ctx.pg.add(message)
    await ctx.save()

    async def generate():
        import time

        started = time.monotonic()
        complete = False
        try:
            yield event(
                "meta",
                {
                    "session_id": row.session_id,
                    "message_id": message.id,
                    "request_id": request.state.request_id,
                },
            )
            while True:
                await ctx.recheck_access()
                row_current = await service.owned(ctx, id)
                if row_current.status != "paused":
                    break
                yield event(
                    "step_status", {"step": "analyzing", "label": f"正在执行步骤 {row_current.cursor + 1}"}
                )
                if not await service.advance(ctx, row_current):
                    break
                yield event(
                    "delta",
                    {"content": f"步骤 {row_current.cursor} 已保存，可查看运行详情。\n"},
                )
                if row_current.status == "completed":
                    complete = True
                    break
                if await request.is_disconnected():
                    break
            if complete:
                message.generation_status = "completed"
                message.content = "助手步骤执行完成；输出为待人工核对的预览。"
                await ctx.save()
                from app.models.governance import Task

                task = await ctx.mysql.get(Task, row.task_id, populate_existing=True)
                yield event(
                    "done",
                    {
                        "token_usage": task.plan.get("token_usage", {}) if task else {},
                        "latency_ms": int((time.monotonic() - started) * 1000),
                    },
                )
        except AppException as exc:
            yield event("error", {"code": exc.code, "message": exc.message})
        except Exception as exc:
            import logging

            logging.getLogger(__name__).error("Assistant step failed (%s)", type(exc).__name__)
            yield event(
                "error",
                {"code": ErrorCode.AI_UPSTREAM_ERROR, "message": "助手步骤失败，可查看检查点后重试"},
            )
        finally:
            import anyio
            from sqlalchemy import select
            from sqlalchemy.ext.asyncio import AsyncSession

            from app.models.talent_history import MemoryItem

            with anyio.CancelScope(shield=True):
                async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as db:
                    work = (
                        await db.scalars(
                            select(MemoryItem).where(
                                MemoryItem.user_id == ctx.user.user_id,
                                MemoryItem.session_id == row.session_id,
                                MemoryItem.layer == "work",
                            )
                        )
                    ).all()
                    for item in work:
                        item.disabled = True
                        item.content = None
                    await db.commit()
            if not complete:
                from app.models.assistant import AssistantRun

                with anyio.CancelScope(shield=True):
                    async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as db:
                        stored = await db.get(AssistantRun, id)
                        saved = await db.get(ChatMessage, message.id)
                        if saved:
                            saved.generation_status = "interrupted"
                            saved.content = "生成未完成，可从已保存的检查点继续。"
                        if stored and stored.status == "running":
                            stored.status = "paused"
                        await db.commit()

    return StreamingResponse(
        generate(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )


@router.get("/assistant/memory", response_model=ApiResponse[MemoryView])
async def memory(request: Request, ctx=Depends(get_context)):
    result = await service.memories(ctx)
    await ctx.save()
    return ok(request, result)


@router.post("/assistant/runs/{id}/drafts", response_model=ApiResponse[AssistantRunView])
async def submit_draft(
    request: Request,
    id: int,
    if_match: str | None = Header(None),
    idempotency_key: str | None = Header(None),
    ctx=Depends(get_context),
):
    from app.core.contracts import Intent
    from app.models.mysql_models import Position
    from app.services.training_service import draft_plan

    row = await service.owned(ctx, id, lock=True)
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", request.url.path, idempotency_key or "")
    key, _ = intent.fingerprint({"run_id": row.id})
    training = next((result for result in row.results if result["module"] == "training"), None)
    if training is None or row.status != "completed" or len(row.tags) != 1:
        raise AppException(ErrorCode.INVALID_PARAMS, "请完成单对象培养预览后确认提交")
    talent = await ctx.talent(row.tags[0], resource="training")
    await ctx.access.authorize("training", "edit", ctx.access.ref(talent))
    if training.get("submission_key"):
        if training["submission_key"] != key:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return ok(request, service.view(row))
    check_version(if_match, row.row_version)
    job = await ctx.mysql.get(Position, talent.job_id)
    if job is None or job.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    draft = await draft_plan(ctx, talent, job)
    updated = {
        **training,
        "submission_key": key,
        "approval_id": draft["approval_id"],
        "draft_status": "pending_approval",
    }
    row.results = [updated if item["module"] == "training" else item for item in row.results]
    await ctx.save()
    return ok(request, service.view(row))


@router.put("/assistant/memory", response_model=ApiResponse[MemoryView])
async def memory_settings(
    request: Request, body: MemorySettings, if_match: str | None = Header(None), ctx=Depends(get_context)
):
    return ok(request, await service.settings_write(ctx, body, if_match))


@router.delete("/assistant/memory/{id}", response_model=ApiResponse[MemoryView])
async def memory_delete(
    request: Request, id: int, if_match: str | None = Header(None), ctx=Depends(get_context)
):
    return ok(request, await service.forget(ctx, id, if_match))

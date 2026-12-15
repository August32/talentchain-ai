import asyncio
import json
import time
from contextlib import aclosing
from datetime import UTC, datetime

import anyio
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import ChatMessage, ChatSession
from app.schemas.common import (
    SSEChartDataPayload,
    SSECitationsPayload,
    SSEDeltaPayload,
    SSEDonePayload,
    SSEErrorPayload,
    SSEMetaPayload,
    SSEStepStatusPayload,
)
from app.services.privacy_service import redact_private
from app.services.talent_service import digest

EVENT_MODELS = {
    "meta": SSEMetaPayload,
    "step_status": SSEStepStatusPayload,
    "citations": SSECitationsPayload,
    "chart_data": SSEChartDataPayload,
    "delta": SSEDeltaPayload,
    "done": SSEDonePayload,
    "error": SSEErrorPayload,
}


def event(name, payload):
    data = EVENT_MODELS[name].model_validate(jsonable_encoder(payload)).model_dump(mode="json")
    return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


async def owned_session(ctx, id, type=None):
    row = await ctx.pg.get(ChatSession, id)
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    if row.user_id != ctx.user.user_id or (type and row.session_type != type):
        raise AppException(ErrorCode.FORBIDDEN)
    if ctx.access is not None:
        metadata = row.context_meta or {}
        if metadata.get("auth_epoch") != ctx.user.auth_epoch:
            raise AppException(ErrorCode.FORBIDDEN, "会话授权已变化，请新建会话")
        await ctx.recheck_access()
        if row.session_type == "talent_rag":
            for talent_id in metadata.get("talent_ids", []):
                talent = await ctx.access.talent(talent_id)
                await ctx.access.authorize("talent_archive", "read", ctx.access.ref(talent))
    return row


async def begin(ctx, type, question, session_id=None, meta=None):
    if ctx.access is not None:
        await ctx.recheck_access()
        meta = {**(meta or {}), "auth_epoch": ctx.user.auth_epoch}
    if session_id:
        session = await owned_session(ctx, session_id, type)
        if type == "talent_rag" and session.context_meta != meta:
            raise AppException(ErrorCode.INVALID_PARAMS, "会话已绑定其他档案，请新建会话")
    else:
        session = ChatSession(
            user_id=ctx.user.user_id, session_type=type, title=question[:100], context_meta=meta
        )
        ctx.pg.add(session)
        await ctx.pg.flush()
    session.updated_at = datetime.now(UTC)
    history_rows = (
        await ctx.pg.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == session.id)
            .order_by(ChatMessage.id.desc())
            .limit(12)
        )
    ).all()
    if type == "policy_rag":
        from app.services.kb_service import validate_policy_message

        for previous in history_rows:
            await validate_policy_message(ctx, previous)
    history = [{"role": m.sender_role, "content": m.content[:600]} for m in reversed(history_rows)]
    ctx.pg.add(ChatMessage(session_id=session.id, sender_role="user", content=question))
    message = ChatMessage(
        session_id=session.id, sender_role="assistant", content="", generation_status="streaming"
    )
    ctx.pg.add(message)
    await ctx.save()
    return session, message, history


async def streaming(ctx, request, type, body, gateway, produce, meta=None):
    session, message, history = await begin(ctx, type, body.question, body.session_id, meta)

    async def generate():
        started = time.monotonic()
        content, citations, chart = "", None, None
        interrupted = False
        persisted = False

        async def persist(status="completed"):
            with anyio.CancelScope(shield=True):
                async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as db:
                    stored = await db.get(ChatMessage, message.id)
                    if stored:
                        stored.generation_status = status
                        stored.content = content + ("[用户已中止生成]" if interrupted else "")
                        stored.citations, stored.chart_payload = citations, chart
                        if type == "policy_rag":
                            stored.policy_result = getattr(ctx, "policy_result", None)
                        stored.generated_sql = chart.get("generated_sql") if chart else None
                        if type == "ask_data" and ctx.access is not None and chart:
                            stored.source_query = getattr(ctx, "analytics_source", None)
                            stored.generated_sql = getattr(ctx, "analytics_executed_sql", None)
                        await db.commit()
                    rows = (
                        await db.scalars(
                            select(ChatMessage)
                            .where(ChatMessage.session_id == session.id)
                            .order_by(ChatMessage.id.desc())
                            .limit(12)
                        )
                    ).all()
                    await ctx.redis.setex(
                        "tc:chat_mem:" + str(session.id),
                        7200,
                        json.dumps(
                            [{"role": r.sender_role, "content": r.content} for r in reversed(rows)],
                            ensure_ascii=False,
                        ),
                    )
                await ctx.mysql.commit()
                await ctx.flush_ai_audit()

        try:
            await ctx.recheck_access()
            yield event(
                "meta",
                {
                    "session_id": session.id,
                    "message_id": message.id,
                    "request_id": request.state.request_id,
                },
            )
            async with aclosing(produce(history)) as source:
                async for name, data in source:
                    await ctx.recheck_access()
                    if name == "delta":
                        content += data["content"]
                    elif name == "citations":
                        citations = data["citations"]
                    elif name == "chart_data":
                        chart = jsonable_encoder(data)
                    yield event(name, data)
            await ctx.recheck_access()
            await persist()
            persisted = True
            yield event(
                "done",
                {
                    "token_usage": gateway.token_usage,
                    "latency_ms": int((time.monotonic() - started) * 1000),
                },
            )
        except (asyncio.CancelledError, GeneratorExit):
            interrupted = True
            raise
        except AppException as exc:
            yield event("error", {"code": exc.code, "message": exc.message})
        except Exception:
            yield event(
                "error", {"code": ErrorCode.AI_UPSTREAM_ERROR, "message": "AI处理暂不可用，请稍后重试"}
            )
        finally:
            if not persisted:
                await persist("interrupted" if interrupted else "failed")

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def talent_stream(ctx, request, body):
    skill = await ctx.skill("skill_semantic_search", rate=True)
    talents = [await ctx.talent(id) for id in dict.fromkeys(body.talent_ids)]

    projected = {}
    if ctx.access is not None:
        for talent in talents:
            obj = ctx.access.ref(talent)
            safe = await ctx.access.mask_values("talent_archive", "model", obj, vars(talent))
            projected[talent.id] = json.dumps(safe, ensure_ascii=False, default=str)

    def authorized_digest(t):
        if ctx.access is not None:
            return projected[t.id]
        return digest(t) if ctx.user.role_code in ("hr", "admin") else redact_private(digest(t))

    mock_answer = "；".join(
        t.full_name + "：" + (t.ai_summary or json.dumps(t.profile_tags, ensure_ascii=False))
        for t in talents
    )
    if ctx.user.role_code not in ("hr", "admin"):
        mock_answer = redact_private(mock_answer)

    if ctx.access is not None:
        mock_answer = "；".join(projected.values())
    gateway = ctx.gateway("skill_semantic_search", "archive_parser", request.state.request_id)

    async def produce(history):
        yield "step_status", {"step": "retrieving", "label": "正在读取授权人才档案..."}
        async for chunk in gateway.stream(
            "analysis",
            {
                "question": body.question,
                "chat_history": history,
                "archives": [
                    {"talent_id": t.id, "digest": authorized_digest(t), "radar_scores": t.radar_scores}
                    for t in talents
                ],
            },
            mock_text=mock_answer,
            preference=skill.custom_preference_rule,
        ):
            yield "delta", {"content": chunk}

    return await streaming(
        ctx, request, "talent_rag", body, gateway, produce, {"talent_ids": sorted(set(body.talent_ids))}
    )

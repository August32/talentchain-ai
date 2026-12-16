"""Four read-only, identity-bound tools. No SQL or authority comes from query text."""

import json
from uuid import uuid4

from pydantic import ValidationError
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Position
from app.models.pgsql_models import TalentArchive
from app.schemas.analytics_m8 import AnalyticsScope
from app.schemas.assistant import ReadToolCall, ReadToolResult

TOOLS = {
    "search_talent": "skill_semantic_search",
    "search_job": "skill_job_match",
    "search_policy": "skill_policy_rag",
    "query_metrics": "skill_vanna_ask",
}


async def active(ctx):
    await ctx.recheck_access()
    if ctx.access is None or ctx.access.admin:
        raise AppException(ErrorCode.FORBIDDEN)
    await ctx.access.refresh()
    check = getattr(ctx, "assistant_active_check", None)
    if check:
        await check()


async def talents(ctx, query, limit):
    if not await ctx.access.any_authorized("talent_archive"):
        raise AppException(ErrorCode.FORBIDDEN)
    ids = await ctx.access.authorized_talent_ids("talent_archive", "read")
    rows = (
        await ctx.pg.scalars(
            select(TalentArchive)
            .where(TalentArchive.id.in_(ids), TalentArchive.deleted_at.is_(None))
            .order_by(TalentArchive.id)
        )
    ).all()
    items, evidence = [], []
    for row in rows:
        safe = await ctx.access.mask_values("talent_archive", "page", ctx.access.ref(row), vars(row))
        # These are the existing list-view basic fields, outside MASK_FIELDS.
        safe = {"full_name": row.full_name, "dept_name": row.dept_name, "job_name": row.job_name, **safe}
        # Search only visible fields so hidden fields cannot become an existence oracle.
        if (
            query.casefold()
            not in " ".join(str(safe.get(k, "")) for k in ("full_name", "dept_name", "job_name")).casefold()
        ):
            continue
        items.append(
            {
                "talent_id": row.id,
                **{k: safe[k] for k in ("full_name", "dept_name", "job_name") if k in safe},
            }
        )
        evidence.append({"source_type": "talent", "source_id": row.id, "source_version": row.row_version})
        if len(items) == limit:
            break
    return items, evidence, []


async def jobs(ctx, query, limit):
    from app.services.matching.engine import authorize, job

    await authorize(ctx)
    rows = (
        await ctx.mysql.scalars(
            select(Position)
            .where(Position.deleted_at.is_(None), Position.job_name.contains(query, autoescape=True))
            .order_by(Position.id)
        )
    ).all()
    items, evidence = [], []
    for row in rows:
        try:
            current = await job(ctx, row.id)
        except AppException as exc:
            if exc.code == ErrorCode.FORBIDDEN:
                continue
            raise
        items.append({"job_id": current.id, "job_name": current.job_name, "department_id": current.dept_id})
        evidence.append(
            {"source_type": "position", "source_id": current.id, "source_version": current.row_version}
        )
        if len(items) == limit:
            break
    return items, evidence, []


async def policies(ctx, query, limit):
    from app.services.kb_service import versioned_chunks

    selected = [
        c
        for c in await versioned_chunks(ctx)
        if query.casefold() in (c["source"].doc_title + c["chunk_text"]).casefold()
    ][:limit]
    # Re-read authoritative version/file/visibility state just before output.
    live = {c["source"].evidence_id for c in await versioned_chunks(ctx)}
    selected = [c for c in selected if c["source"].evidence_id in live]
    return (
        [{"text": c["chunk_text"], "title": c["source"].doc_title} for c in selected],
        [c["source"].model_dump(mode="json") for c in selected],
        [],
    )


async def metrics(ctx, query, limit):
    from app.services.analytics import compute

    try:
        raw = json.loads(query)
        if not isinstance(raw, dict):
            raise ValueError("scope")
        scope = AnalyticsScope.model_validate(raw)
    except (ValueError, ValidationError, TypeError):
        raise AppException(
            ErrorCode.INVALID_PARAMS, "统计query须为AnalyticsScope JSON对象，不接受SQL或权限参数"
        ) from None
    if not await ctx.access.any_authorized("analytics"):
        raise AppException(ErrorCode.FORBIDDEN)
    value = await compute(ctx, scope)
    data = value.model_dump(mode="json")
    # Preserve the complete result/denominator; limit bounds objects, not result rows.
    return (
        [data],
        [
            {
                "source_type": "analytics",
                "query_id": value.query_id,
                "scope": data["scope"],
                "data_as_of": data["data_as_of"],
            }
        ],
        value.limitations,
    )


async def call(ctx, body: ReadToolCall):
    call_id, status = uuid4().hex, "denied"
    try:
        await active(ctx)
        if body.tool not in TOOLS:
            raise AppException(ErrorCode.FORBIDDEN)
        query = body.query.strip()
        if not query or query.startswith(("{", "[")) and body.tool != "query_metrics":
            raise AppException(ErrorCode.INVALID_PARAMS, "搜索仅接受可见字段关键词")
        await ctx.skill(TOOLS[body.tool], rate=True)
        operation = {
            "search_talent": talents,
            "search_job": jobs,
            "search_policy": policies,
            "query_metrics": metrics,
        }[body.tool]
        items, evidence, limitations = await operation(ctx, query, body.limit)
        await active(ctx)
        await ctx.skill(TOOLS[body.tool], record=False)
        status = "allowed"
        return ReadToolResult(
            call_id=call_id, tool=body.tool, items=items, evidence=evidence, limitations=limitations
        )
    finally:
        # Audit includes no query text/results, and survives denied/stale authorization.
        ctx.audit("mcp_read_" + status, body.tool, request_id=call_id)
        await ctx.mysql.commit()

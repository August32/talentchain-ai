"""Rebuild legacy SQL history through the same read-only sandbox before disclosure."""

from fastapi.encoders import jsonable_encoder

from app.ai.vanna_engine.engine import execute_with_repair
from app.core.exceptions import AppException


async def validate_sql_message(ctx, message, readonly):
    chart = message.chart_payload or {}
    source = message.source_query or {}
    if chart.get("analytics_result") or message.generation_status != "completed":
        return False
    sql = source.get("sql") if ctx.access is not None else message.generated_sql
    if not sql or (
        ctx.access is not None
        and (
            source.get("version") != 1
            or source.get("resource") != "analytics"
            or source.get("auth_epoch") != ctx.user.auth_epoch
        )
    ):
        return False

    async def no_repair(*args):
        raise ValueError("history cannot be repaired")

    try:
        departments, ids, hidden, details = None, None, set(), None
        if ctx.access is not None:
            ids, hidden = await ctx.access.analytics_projection("page")
            details = await ctx.access.analytics_detail_ids()
        elif ctx.user.data_scope == "dept":
            departments = [ctx.user.dept_id] if ctx.user.dept_id else []
        _, rows = await execute_with_repair(
            readonly,
            sql,
            no_repair,
            departments,
            user_id=ctx.user.user_id if ctx.access is None and ctx.user.data_scope == "self" else None,
            talent_ids=ids,
            forbidden_columns=hidden,
            detail_ids=details,
        )
        await ctx.recheck_access()
        return jsonable_encoder(rows) == chart.get("rows")
    except (AppException, ValueError):
        return False

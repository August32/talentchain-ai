import asyncio
from contextlib import aclosing
from typing import TypedDict

import anyio
from fastapi.encoders import jsonable_encoder
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph

from app.ai.vanna_engine.engine import execute_with_repair, generate_sql
from app.ai.vanna_engine.guard import guard_sql
from app.core.exceptions import AppException, ErrorCode


def chart_type(rows):
    if not rows:
        return "table"
    columns = list(rows[0])
    if any(any(key in c.lower() for key in ("date", "month", "year", "time")) for c in columns):
        return "line"
    if any("专业技术" == c or "dimension" in c or "capability" in c for c in columns):
        return "radar"
    if len(columns) == 2:
        return "pie" if len(rows) <= 6 else "bar"
    return "table"


class DecisionState(TypedDict, total=False):
    sql: str
    chart: dict
    model_allowed: bool


async def summarize_selected(ctx, talents):
    """Supervisor's bounded statistics graph, no model SQL or unrestricted joins."""

    async def query(state):
        ids = []
        for talent in talents:
            await ctx.access.authorize("analytics", "read", ctx.access.ref(talent))
            ids.append(talent.id)
        return {"chart": {"metric": "selected_authorized_talents", "value": len(ids), "talent_ids": ids}}

    graph = StateGraph(DecisionState)
    graph.add_node("query", query)
    graph.add_edge(START, "query")
    graph.add_edge("query", END)
    return (await graph.compile().ainvoke({}))["chart"]


async def decide(ctx, gateway, readonly, question, history, preference=None):
    active_tasks = set()
    async def sql(state):
        get_stream_writer()(("step_status", {"step": "generating_sql", "label": "正在生成安全统计查询..."}))
        return {
            "sql": await generate_sql(
                gateway, ctx.vectors, question, history=history, preference=preference
            )
        }

    async def query(state):
        source_sql = [state["sql"]]
        writer = get_stream_writer()
        writer(("step_status", {"step": "querying_db", "label": "正在执行部门权限内的只读统计..."}))

        async def repair(sql, error):
            writer(
                ("step_status", {"step": "generating_sql", "label": "正在修正统计口径（仅重试一次）..."})
            )
            source_sql[0] = await generate_sql(
                gateway,
                ctx.vectors,
                question,
                failed_sql=sql,
                error=error,
                history=history,
                preference=preference,
            )
            return source_sql[0]

        departments = (
            [ctx.user.dept_id]
            if ctx.user.data_scope == "dept" and ctx.user.dept_id
            else ([] if ctx.user.data_scope == "dept" else None)
        )
        talent_ids = None
        page_hidden, model_hidden = set(), set()
        detail_ids = None
        if ctx.access is not None:
            await ctx.access.refresh()
            talent_ids, page_hidden = await ctx.access.analytics_projection("page")
            _, model_hidden = await ctx.access.analytics_projection("model")
            detail_ids = await ctx.access.analytics_detail_ids()
            # The current object set replaces the legacy claim's filter.
            departments = None
            await ctx.mysql.commit()
            await ctx.recheck_access()
        sql, rows = await execute_with_repair(
            readonly,
            state["sql"],
            repair,
            departments,
            user_id=ctx.user.user_id if ctx.access is None and ctx.user.data_scope == "self" else None,
            talent_ids=talent_ids,
            forbidden_columns=page_hidden,
            detail_ids=detail_ids,
        )
        await ctx.recheck_access()
        if ctx.access is not None:
            ctx.analytics_executed_sql = sql
            ctx.analytics_source = {
                "version": 1,
                "resource": "analytics",
                "auth_epoch": ctx.user.auth_epoch,
                "sql": source_sql[0],
            }
        chart = jsonable_encoder(
            {
                "generated_sql": (
                    "-- 当前可见对象由服务端追加过滤\n" + source_sql[0] if ctx.access is not None else sql
                ),
                "recommended_chart": chart_type(rows),
                "columns": list(rows[0]) if rows else [],
                "rows": rows,
            }
        )
        writer(("chart_data", chart))
        model_allowed = True
        if ctx.access is not None:
            try:
                guard_sql(sql, talent_ids=talent_ids, forbidden_columns=model_hidden)
            except AppException as exc:
                if exc.code != ErrorCode.SQL_GUARD_BLOCKED:
                    raise
                model_allowed = False
        return {"chart": chart, "model_allowed": model_allowed}

    async def analyze(state):
        writer = get_stream_writer()
        if not state.get("model_allowed", True):
            writer(
                (
                    "delta",
                    {
                        "content": (
                            "已返回当前权限内的核验统计。部分字段未获模型读取许可，本次未生成 AI 研判。"
                        )
                    },
                )
            )
            return {}
        writer(("step_status", {"step": "analyzing", "label": "正在分析统计结果与人才结构..."}))
        async with aclosing(gateway.stream(
            "analysis",
            {"question": question, "statistics": state["chart"], "history": history},
            mock_text=f"统计返回{len(state['chart']['rows'])}组结果。请结合岗位编制与能力标准核实人才分布，再制定培养与补位计划。",
        )) as provider:
            async for chunk in provider:
                writer(("delta", {"content": chunk}))
        return {}

    graph = StateGraph(DecisionState)
    for name, node in [("sql", sql), ("query", query), ("analyze", analyze)]:
        async def tracked(state, operation=node):
            task = asyncio.current_task()
            active_tasks.add(task)
            try:
                return await operation(state)
            finally:
                active_tasks.discard(task)

        graph.add_node(name, tracked)
    graph.add_edge(START, "sql")
    graph.add_edge("sql", "query")
    graph.add_edge("query", "analyze")
    graph.add_edge("analyze", END)
    run = graph.compile().astream({}, stream_mode="custom")
    try:
        async for item in run:
            yield item
    finally:
        with anyio.CancelScope(shield=True):
            pending = [
                task for task in active_tasks if task is not asyncio.current_task() and not task.done()
            ]
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
            await run.aclose()

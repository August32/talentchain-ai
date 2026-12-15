from typing import TypedDict

from fastapi.encoders import jsonable_encoder
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph

from app.ai.vanna_engine.engine import execute_with_repair, generate_sql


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


async def decide(ctx, gateway, readonly, question, history, preference=None):
    async def sql(state):
        get_stream_writer()(("step_status", {"step": "generating_sql", "label": "正在生成安全统计查询..."}))
        return {
            "sql": await generate_sql(
                gateway, ctx.vectors, question, history=history, preference=preference
            )
        }

    async def query(state):
        writer = get_stream_writer()
        writer(("step_status", {"step": "querying_db", "label": "正在执行部门权限内的只读统计..."}))

        async def repair(sql, error):
            writer(
                ("step_status", {"step": "generating_sql", "label": "正在修正统计口径（仅重试一次）..."})
            )
            return await generate_sql(
                gateway,
                ctx.vectors,
                question,
                failed_sql=sql,
                error=error,
                history=history,
                preference=preference,
            )

        departments = (
            [ctx.user.dept_id]
            if ctx.user.data_scope == "dept" and ctx.user.dept_id
            else ([] if ctx.user.data_scope == "dept" else None)
        )
        talent_ids = None
        if ctx.access is not None:
            await ctx.access.refresh()
            talent_ids = await ctx.access.authorized_talent_ids("analytics")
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
        )
        await ctx.recheck_access()
        chart = jsonable_encoder(
            {
                "generated_sql": sql,
                "recommended_chart": chart_type(rows),
                "columns": list(rows[0]) if rows else [],
                "rows": rows,
            }
        )
        writer(("chart_data", chart))
        return {"chart": chart}

    async def analyze(state):
        writer = get_stream_writer()
        writer(("step_status", {"step": "analyzing", "label": "正在分析统计结果与人才结构..."}))
        async for chunk in gateway.stream(
            "analysis",
            {"question": question, "statistics": state["chart"], "history": history},
            mock_text=f"统计返回{len(state['chart']['rows'])}组结果。请结合岗位编制与能力标准核实人才分布，再制定培养与补位计划。",
        ):
            writer(("delta", {"content": chunk}))
        return {}

    graph = StateGraph(DecisionState)
    for name, node in [("sql", sql), ("query", query), ("analyze", analyze)]:
        graph.add_node(name, node)
    graph.add_edge(START, "sql")
    graph.add_edge("sql", "query")
    graph.add_edge("query", "analyze")
    graph.add_edge("analyze", END)
    async for item in graph.compile().astream({}, stream_mode="custom"):
        yield item

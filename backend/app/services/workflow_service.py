"""Durable deterministic HITL gate shared by the core StateGraph agents."""

import asyncio
import sys
import uuid
from contextlib import asynccontextmanager
from typing import TypedDict

from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from sqlalchemy import select, update
from sqlalchemy.engine import make_url

from app.core.config import get_settings
from app.models.mysql_models import HITLApproval, Notification, User


class ApprovalState(TypedDict, total=False):
    payload: dict
    approved_payload: dict


@asynccontextmanager
async def checkpointer():
    url = make_url(get_settings().pg_dsn).set(drivername="postgresql")
    async with AsyncPostgresSaver.from_conn_string(url.render_as_string(hide_password=False)) as saver:
        await saver.setup()
        yield saver


def approval_graph(saver):
    def await_hr(state):
        return {"approved_payload": interrupt(state["payload"])}

    graph = StateGraph(ApprovalState)
    graph.add_node("await_hr", await_hr)
    graph.add_edge(START, "await_hr")
    graph.add_edge("await_hr", END)
    return graph.compile(checkpointer=saver)


async def _suspend(thread_id, payload):
    async with checkpointer() as saver:
        await approval_graph(saver).ainvoke(
            {"payload": payload}, {"configurable": {"thread_id": thread_id}}
        )


async def _resume(thread_id, payload, original):
    config = {"configurable": {"thread_id": thread_id}}
    async with checkpointer() as saver:
        graph = approval_graph(saver)
        state = await graph.aget_state(config)
        if not state.values:  # Seeded pending approvals predate the first graph execution.
            await graph.ainvoke({"payload": original}, config)
            state = await graph.aget_state(config)
        if state.next:
            result = await graph.ainvoke(Command(resume=payload), config)
            return result["approved_payload"]
        return state.values["approved_payload"]


async def _decision(thread_id):
    async with checkpointer() as saver:
        state = await approval_graph(saver).aget_state({"configurable": {"thread_id": thread_id}})
        return state.values.get("approved_payload") if state.values else None


async def _terminate(thread_id, original):
    config = {"configurable": {"thread_id": thread_id}}
    async with checkpointer() as saver:
        graph = approval_graph(saver)
        state = await graph.aget_state(config)
        if not state.values:
            await graph.ainvoke({"payload": original}, config)
            state = await graph.aget_state(config)
        if state.next:
            await graph.ainvoke(Command(resume={"rejected": True}), config)


_default_checkpointer = checkpointer


async def _run(operation, *args):
    # Psycopg async explicitly excludes Windows' default Proactor loop. Keep only the durable
    # graph IO on a selector loop; ORM/request work stays on the caller's async event loop.
    if (
        sys.platform == "win32"
        and isinstance(asyncio.get_running_loop(), asyncio.ProactorEventLoop)
        and checkpointer is _default_checkpointer
    ):

        def run():
            return asyncio.run(operation(*args), loop_factory=asyncio.SelectorEventLoop)

        return await asyncio.to_thread(run)
    return await operation(*args)


async def suspend(thread_id, payload):
    return await _run(_suspend, thread_id, payload)


async def resume(thread_id, payload, original):
    return await _run(_resume, thread_id, payload, original)


async def decision(thread_id):
    return await _run(_decision, thread_id)


async def terminate(thread_id, original):
    return await _run(_terminate, thread_id, original)


async def initialize():
    async def setup():
        async with checkpointer():
            pass

    await _run(setup)


async def create_approval(ctx, kind, talent_id, payload, title, reason):
    # Lock the same talent before callers draft, so concurrent drafts serialize across both DBs.
    await ctx.talent(talent_id, lock=True)
    if kind in ("level_change", "task_dispatch"):
        await ctx.mysql.execute(
            update(HITLApproval)
            .where(
                HITLApproval.target_talent_id == talent_id,
                HITLApproval.approval_type == kind,
                HITLApproval.status == "pending",
            )
            .values(status="superseded")
        )
    thread_id = "tc_" + uuid.uuid4().hex
    await suspend(thread_id, payload)
    row = HITLApproval(
        approval_type=kind,
        thread_id=thread_id,
        target_talent_id=talent_id,
        title=title,
        ai_reason=reason,
        draft_payload=payload,
    )
    ctx.mysql.add(row)
    await ctx.mysql.flush()
    staff = (
        await ctx.mysql.scalars(
            select(User).where(
                User.role_code.in_(["admin", "hr"]), User.is_active == 1, User.deleted_at.is_(None)
            )
        )
    ).all()
    talent = await ctx.talent(talent_id)
    for user in staff:
        if user.data_scope == "all" or (user.data_scope == "dept" and user.dept_id == talent.dept_id):
            ctx.mysql.add(
                Notification(
                    receiver_user_id=user.id,
                    notify_type="hitl_pending",
                    title=title,
                    content=reason,
                    link_path="/approvals",
                )
            )
    return row

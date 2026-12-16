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
from app.core.contracts import Intent
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AccessMutationReceipt
from app.models.mysql_models import HITLApproval, Notification, SkillComponent, User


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


async def create_approval(ctx, kind, talent_id, payload, title, reason, *, idempotency_key=None):
    # Lock the same talent before callers draft, so concurrent drafts serialize across both DBs.
    if ctx.access is not None:
        source = (
            "training"
            if kind == "task_dispatch" and payload.get("dispatch_kind") == "training_plan"
            else ("assessment" if kind in ("task_dispatch", "level_change") else "talent_archive")
        )
        await ctx.talent(talent_id, lock=True, resource=source)
    else:
        await ctx.talent(talent_id, lock=True)
    token = stamp = None
    if idempotency_key is not None:
        intent = Intent(
            ctx.access.space if ctx.access else "legacy", ctx.user.user_id,
            "POST", "/internal/import-approvals", idempotency_key,
        )
        token, stamp = intent.fingerprint({
            "kind": kind, "talent_id": talent_id, "payload": payload, "title": title, "reason": reason,
        })
        # Training keeps a pending approval until Context.save rechecks the actor
        # through an independent read connection. Do not exclusively lock that
        # same user here; the skill row provides a stronger serial mutex instead.
        if kind == "task_dispatch" and payload.get("dispatch_kind") == "training_plan":
            mutex = await ctx.mysql.scalar(select(SkillComponent).where(
                SkillComponent.skill_code == "skill_training_plan"
            ).with_for_update())
            if mutex is None:
                raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)
        else:
            await ctx.mysql.get(User, ctx.user.user_id, with_for_update=True)
        receipt = await ctx.mysql.scalar(select(AccessMutationReceipt).where(
            AccessMutationReceipt.intent_hash == token,
        ).with_for_update())
        if receipt:
            if receipt.request_digest != stamp or receipt.result_type != "import_approval":
                raise AppException(ErrorCode.VERSION_CONFLICT)
            existing = await ctx.mysql.get(HITLApproval, receipt.result_id)
            if (
                not existing or existing.target_talent_id != talent_id
                or existing.initiator_id != ctx.user.user_id
            ):
                raise AppException(ErrorCode.VERSION_CONFLICT)
            return existing
    if kind in ("level_change", "task_dispatch"):
        stale_rows = (
            await ctx.mysql.scalars(
                select(HITLApproval).where(
                    HITLApproval.target_talent_id == talent_id,
                    HITLApproval.approval_type == kind,
                    HITLApproval.status == "pending",
                )
            )
        ).all()
        if stale_rows:
            stale_ids = [r.id for r in stale_rows]
            stale_links = [f"/approvals?approval_id={sid}" for sid in stale_ids]
            stale_titles = list({r.title for r in stale_rows})
            await ctx.mysql.execute(
                update(HITLApproval).where(HITLApproval.id.in_(stale_ids)).values(status="superseded")
            )
            stale_notifs = (
                await ctx.mysql.scalars(
                    select(Notification).where(
                        Notification.notify_type == "hitl_pending",
                        (Notification.link_path.in_(stale_links))
                        | (
                            (Notification.link_path == "/approvals")
                            & (Notification.title.in_(stale_titles))
                        ),
                    )
                )
            ).all()
            for sn in stale_notifs:
                sn.is_read = 1
                if not (sn.content or "").startswith("[已"):
                    sn.content = f"[已被新申请替代] {sn.content}"
    thread_id = "tc_import_" + token if token else "tc_" + uuid.uuid4().hex
    if token:
        async def suspend_once():
            async with checkpointer() as saver:
                graph = approval_graph(saver)
                config = {"configurable": {"thread_id": thread_id}}
                state = await graph.aget_state(config)
                if state.values:
                    if state.values.get("payload") != payload:
                        raise AppException(ErrorCode.VERSION_CONFLICT)
                    return
                await graph.ainvoke({"payload": payload}, config)

        await _run(suspend_once)
    else:
        await suspend(thread_id, payload)
    row = HITLApproval(
        initiator_id=ctx.user.user_id,
        approval_type=kind,
        thread_id=thread_id,
        target_talent_id=talent_id,
        title=title,
        ai_reason=reason,
        draft_payload=payload,
    )
    ctx.mysql.add(row)
    await ctx.mysql.flush()
    if token:
        ctx.mysql.add(AccessMutationReceipt(
            intent_hash=token, request_digest=stamp, space_key=intent.space, actor_id=ctx.user.user_id,
            method="POST", canonical_path=intent.path, result_type="import_approval",
            result_id=row.id, result_version=row.draft_version,
        ))
    if ctx.access is not None:
        from app.services.review_service import install

        await install(ctx, row)
        if row.template_id:
            return row
    is_manual_level = kind == "level_change" and ("uid=" in reason or "人工" in reason)
    target_roles = ["admin", "executive"] if is_manual_level else ["admin", "hr"]
    staff = (
        await ctx.mysql.scalars(
            select(User).where(
                User.role_code.in_(target_roles), User.is_active == 1, User.deleted_at.is_(None)
            )
        )
    ).all()
    talent = await ctx.talent(talent_id)
    for user in staff:
        if is_manual_level and user.id == ctx.user.user_id:
            continue
        if user.data_scope == "all" or (user.data_scope == "dept" and user.dept_id == talent.dept_id):
            ctx.mysql.add(
                Notification(
                    receiver_user_id=user.id,
                    notify_type="hitl_pending",
                    title=title,
                    content=reason,
                    link_path=f"/approvals?approval_id={row.id}",
                )
            )
    return row

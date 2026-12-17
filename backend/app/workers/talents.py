"""Durable import and index outbox consumer: python -m app.workers.talents."""

import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager

from sqlalchemy import select

from app.core import standard as st
from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import ControlEvent, Task
from app.models.mysql_models import User
from app.models.records import utc_now
from app.models.talent_history import AnalyticsEvent, ExecutionReceipt
from app.services.access.engine import AccessService
from app.services.context import Context


@asynccontextmanager
async def resolve(mysql, pgsql, task_id):
    async with mysql() as db, pgsql() as pg:
        task = await db.get(Task, task_id)
        if task is None or task.task_type != "talent_import":
            raise AppException(ErrorCode.NOT_FOUND)
        actor = await db.get(User, task.actor_id)
        if actor is None or actor.deleted_at or not actor.is_active:
            raise AppException(ErrorCode.FORBIDDEN)
        identity = CurrentUser(
            user_id=actor.id, username=actor.username, display_name=actor.display_name,
            role_code=actor.role_code, dept_id=actor.dept_id, data_scope=actor.data_scope,
            auth_epoch=task.auth_epoch, jti="internal-talent-worker", exp=int(time.time()) + 300,
        )
        ctx = Context(db, pg, identity)
        ctx.model_task_key = task.task_key
        space = task.plan.get("space")
        if space != "legacy":
            if space != "m0":
                raise AppException(ErrorCode.FORBIDDEN)
            ctx.access = AccessService(db, pg, identity, space)
            await ctx.access.refresh()
        yield ctx, task.task_key


async def run_once(mysql, pgsql, *, fault=None, kind=None, event_id=None):
    from app.services.talent_service import index_talent
    from app.services.talents.imports import get_import, run_import

    async with mysql() as db:
        statement = select(ControlEvent).where(
            ControlEvent.action == "talent_import", ControlEvent.status == "pending",
        )
        if kind is not None:
            statement = statement.where(ControlEvent.id == event_id if kind == "import" else False)
        event = await db.scalar(statement.order_by(ControlEvent.id).limit(1))
        task_id = event.object_id if event else None
        control_id = event.id if event else None
    if task_id is not None:
        async with resolve(mysql, pgsql, task_id) as (ctx, key):
            await run_import(ctx, key)
            if fault:
                await fault("after_import")
            task = await get_import(ctx, key)
            if task.status == "succeeded":
                event = await ctx.mysql.get(ControlEvent, control_id, with_for_update=True)
                event.status = "applied"
                await ctx.mysql.commit()
        return True
    async with pgsql() as pg:
        statement = select(AnalyticsEvent).where(
            AnalyticsEvent.action == "talent_index", AnalyticsEvent.status == "pending",
        )
        if kind is not None:
            statement = statement.where(AnalyticsEvent.id == event_id if kind == "index" else False)
        event = await pg.scalar(statement.order_by(AnalyticsEvent.id).limit(1))
        if event is None:
            return False
        receipt = await pg.scalar(select(ExecutionReceipt).where(
            ExecutionReceipt.execution_key == event.event_key.removesuffix(":index"),
        ))
        if receipt is None or json.loads(receipt.result_ref).get("talent_id") != event.object_id:
            raise AppException(ErrorCode.VERSION_CONFLICT, "索引任务缺少有效导入回执")
        task_id, event_id, talent_id = receipt.task_id, event.id, event.object_id
    async with resolve(mysql, pgsql, task_id) as (ctx, key):
        await get_import(ctx, key)
        event = await ctx.pg.get(AnalyticsEvent, event_id, with_for_update=True)
        if event.status != "pending":
            return True
        row = await ctx.talent(talent_id, lock=True)
        await index_talent(ctx, row)
        if fault:
            await fault("after_index")
        event.status = "applied"
        await ctx.save()
    return True


async def deliver_once(mysql, pgsql, redis):
    """Redis carries event IDs only; both execution branches reload database authority."""
    from redis.exceptions import ResponseError

    stream, group = st.PREFIX + "talent:jobs", "talent-workers"
    try:
        await redis.xgroup_create(stream, group, id="0", mkstream=True)
    except ResponseError as error:
        if "BUSYGROUP" not in str(error):
            raise
    for factory, model, action, kind in (
        (mysql, ControlEvent, "talent_import", "import"),
        (pgsql, AnalyticsEvent, "talent_index", "index"),
        (pgsql, AnalyticsEvent, "talent_skill_graph", "graph"),
    ):
        async with factory() as db:
            events = (await db.scalars(select(model).where(
                model.action == action, model.status == "pending", model.next_retry_at <= utc_now(),
            ).order_by(model.id).limit(20))).all()
            for event in events:
                marker = f"{stream}:published:{kind}:{event.id}"
                if await redis.set(marker, "1", nx=True, ex=30):
                    await redis.xadd(stream, {"kind": kind, "event_id": str(event.id)})
    claimed = await redis.xautoclaim(stream, group, "talent-worker", 30000, "0-0", count=1)
    messages = claimed[1]
    if not messages:
        rows = await redis.xreadgroup(group, "talent-worker", {stream: ">"}, count=1, block=1000)
        messages = rows[0][1] if rows else []
    for message_id, data in messages:
        if (
            data.get("kind") not in ("import", "index", "graph")
            or not str(data.get("event_id", "")).isdigit()
        ):
            await redis.xack(stream, group, message_id)
            await redis.xdel(stream, message_id)
            continue
        try:
            if data["kind"] == "graph":
                await run_graph_once(mysql, pgsql, int(data["event_id"]))
            else:
                await run_once(mysql, pgsql, kind=data["kind"], event_id=int(data["event_id"]))
        except Exception:
            from datetime import timedelta

            factory, model = (mysql, ControlEvent) if data["kind"] == "import" else (pgsql, AnalyticsEvent)
            async with factory() as db:
                failed = await db.get(model, int(data["event_id"]), with_for_update=True)
                if failed and failed.status == "pending":
                    failed.attempts += 1
                    failed.next_retry_at = utc_now() + timedelta(seconds=30)
                    await db.commit()
            raise
        await redis.xack(stream, group, message_id)
        await redis.xdel(stream, message_id)
        await redis.delete(f'{stream}:published:{data["kind"]}:{data["event_id"]}')
    return bool(messages)


async def run_graph_once(mysql, pgsql, event_id, adapter=None):
    from app.models.talent_history import TalentSkill
    from app.services.talent_graph import project_skills

    async with mysql() as my, pgsql() as pg:
        event = await pg.get(AnalyticsEvent, event_id, with_for_update=True)
        if not event or event.action != "talent_skill_graph" or event.status != "pending":
            return
        principal = json.loads(event.payload_ref)
        if principal.get("space") != "m0":
            raise AppException(ErrorCode.FORBIDDEN)
        actor = await my.get(User, principal["actor_id"])
        if actor is None or actor.deleted_at or not actor.is_active:
            raise AppException(ErrorCode.FORBIDDEN)
        identity = CurrentUser(
            user_id=actor.id, username=actor.username, display_name=actor.display_name,
            role_code=actor.role_code, dept_id=actor.dept_id, data_scope=actor.data_scope,
            auth_epoch=principal["auth_epoch"], jti="internal-talent-graph", exp=int(time.time()) + 300,
        )
        ctx = Context(my, pg, identity)
        ctx.access = AccessService(my, pg, identity, "m0")
        await ctx.access.refresh()
        skill = await pg.get(TalentSkill, event.object_id)
        if skill is None:
            raise AppException(ErrorCode.NOT_FOUND)
        await project_skills(ctx, skill.talent_id, adapter)
        event.status = "applied"
        await ctx.save()


async def main():
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.core.database import get_redis
    from app.core.readiness import migration_status

    settings = get_settings()
    st.validate(settings)
    await st.check(settings)
    status = await migration_status(settings)
    st.require(all(item.get("ready") for item in status.values()), "talent worker migrations not ready")
    engines = [create_async_engine(dsn) for dsn in (settings.mysql_dsn, settings.pg_dsn)]
    mysql, pgsql = [async_sessionmaker(engine, expire_on_commit=False) for engine in engines]
    try:
        while True:
            try:
                changed = await deliver_once(mysql, pgsql, get_redis())
                if not changed:
                    await asyncio.sleep(1)
            except Exception:
                logging.getLogger(__name__).exception("Talent outbox attempt failed")
                await asyncio.sleep(2)
    finally:
        for engine in engines:
            await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())

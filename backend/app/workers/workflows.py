"""Dedicated pinned workflow queue: TC_STANDARD=m0 python -m app.workers.workflows [--once]."""

import asyncio
import logging
import sys
from contextlib import asynccontextmanager
from datetime import timedelta

from redis.exceptions import RedisError, ResponseError
from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError

from app.core import standard as st
from app.core.config import get_settings
from app.core.database import get_mysql_db, get_pg_db, get_redis
from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import ControlEvent, Task
from app.models.mysql_models import User
from app.models.records import utc_now
from app.services.access.engine import AccessService
from app.services.context import Context
from app.services.workflows.service import KIND, execute

STREAM = st.PREFIX + "queue:workflows"
GROUP = "workflow_m8"


async def tick():
    cache = get_redis()
    try:
        await cache.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
    except ResponseError as exc:
        if "BUSYGROUP" not in str(exc):
            raise
    async with asynccontextmanager(get_mysql_db)() as db:
        rows = (await db.execute(select(ControlEvent, Task).join(
            Task, Task.id == ControlEvent.object_id
        ).where(
            ControlEvent.action == KIND, Task.task_type == KIND,
            Task.status.in_(["queued", "running", "retrying"]),
            ControlEvent.next_retry_at <= utc_now(),
            or_(Task.expires_at.is_(None), Task.expires_at <= utc_now()),
        ).with_for_update(skip_locked=True).limit(16))).all()
        for event, task in rows:
            await cache.xadd(STREAM, {"task_id": task.id})
            event.status = "sent"
            event.next_retry_at = utc_now() + timedelta(minutes=2)
        await db.commit()
    pending = await cache.xautoclaim(STREAM, GROUP, "workflow-worker", 300000, "0-0", count=1)
    messages = pending[1]
    if not messages:
        groups = await cache.xreadgroup(GROUP, "workflow-worker", {STREAM: ">"}, count=1, block=1000)
        messages = groups[0][1] if groups else []
    for event_id, fields in messages:
        async with (
            asynccontextmanager(get_mysql_db)() as mysql,
            asynccontextmanager(get_pg_db)() as pg,
        ):
            task = await mysql.get(Task, int(fields["task_id"]))
            if task is None or task.task_type != KIND:
                await cache.xack(STREAM, GROUP, event_id)
                continue
            user = await mysql.get(User, task.actor_id)
            if user is None or not user.is_active or user.deleted_at:
                task.status, task.error_code = "failed", "40301"
                await mysql.commit()
                await cache.xack(STREAM, GROUP, event_id)
                continue
            identity = CurrentUser(
                user_id=user.id, username=user.username, display_name=user.display_name,
                role_code=user.role_code, dept_id=user.dept_id, data_scope=user.data_scope,
                auth_epoch=task.auth_epoch, jti="internal-workflow-worker",
                exp=int(utc_now().timestamp()) + 3600,
            )
            ctx = Context(mysql, pg, identity)
            ctx.model_task_key = task.task_key
            if task.plan.get("access_enabled") or get_settings().access_policy_enabled:
                ctx.access = AccessService(mysql, pg, identity, "m0")
                await ctx.access.refresh()
            try:
                await execute(ctx, task.id)
            except AppException as exc:
                if exc.code not in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND, ErrorCode.VERSION_CONFLICT):
                    raise
        await cache.xack(STREAM, GROUP, event_id)
        await cache.xdel(STREAM, event_id)


async def main():
    await st.check(get_settings())
    while True:
        try:
            await tick()
        except (RedisError, SQLAlchemyError) as exc:
            if "--once" in sys.argv:
                raise
            # The service refuses to POST a dispatching/unknown task again.
            logging.getLogger(__name__).error("Workflow transport stopped: %s", type(exc).__name__)
        if "--once" in sys.argv:
            return
        await asyncio.sleep(1)


if __name__ == "__main__":
    asyncio.run(main())

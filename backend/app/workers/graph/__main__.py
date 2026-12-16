"""Run: TC_STANDARD=m0 uv run python -m app.workers.graph (provisioned services only)."""

import asyncio
import logging
from contextlib import asynccontextmanager

from app.ai.milvus_init import STANDARD_SPACE
from app.core import standard as st
from app.core.config import get_settings
from app.core.database import get_mysql_db, get_pg_db, get_redis
from app.core.exceptions import AppException, ErrorCode
from app.core.readiness import migration_status
from app.core.security import CurrentUser
from app.models.governance import Task
from app.models.mysql_models import User
from app.services.access.engine import AccessService
from app.services.context import Context
from app.workers.graph import publish_outbox
from app.workers.graph.worker import consume_once


@asynccontextmanager
async def resolve(task_id):
    async with asynccontextmanager(get_mysql_db)() as my, asynccontextmanager(get_pg_db)() as pg:
        task = await my.get(Task, task_id)
        if task is None or task.task_type != "graph_sync":
            raise AppException(ErrorCode.NOT_FOUND, "图谱任务不可用")
        user = await my.get(User, task.actor_id)
        if user is None or user.deleted_at or not user.is_active:
            raise AppException(ErrorCode.FORBIDDEN, "图谱任务身份不可用")
        identity = CurrentUser(
            user_id=user.id,
            username=user.username,
            display_name=user.display_name,
            role_code=user.role_code,
            dept_id=user.dept_id,
            data_scope=user.data_scope,
            auth_epoch=task.auth_epoch,
            jti="internal-graph-worker",
            exp=0,
        )
        ctx = Context(my, pg, identity)
        ctx.access = AccessService(my, pg, identity, "m0")
        ctx.policy_projection_namespace = STANDARD_SPACE
        await ctx.access.refresh()
        await my.rollback()
        yield ctx


async def startup():
    settings = get_settings()
    st.validate(settings)
    await st.check(settings)
    status = await migration_status(settings)
    st.require(
        bool(status) and all(value.get("ready") is True for value in status.values()),
        "graph worker requires ready database migrations",
    )
    return get_redis()


async def main():
    redis = await startup()
    # Durable outbox dispatch requires the same verified task actor as execution.
    while True:
        try:
            async with asynccontextmanager(get_mysql_db)() as db:
                from sqlalchemy import select

                from app.models.governance import ControlEvent

                event = await db.scalar(
                    select(ControlEvent)
                    .where(ControlEvent.action == "graph_sync", ControlEvent.status == "pending")
                    .order_by(ControlEvent.id)
                    .limit(1)
                )
            if event:
                async with resolve(event.object_id) as ctx:
                    await publish_outbox(ctx)
            await consume_once(redis, resolve, "graph-worker")
        except Exception:
            logging.getLogger(__name__).exception("Graph worker attempt failed")
            await asyncio.sleep(1)


if __name__ == "__main__":
    asyncio.run(main())

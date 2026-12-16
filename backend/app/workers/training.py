"""Periodic learning reminders using current learner authority; no model calls."""

import argparse
import asyncio
import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.exceptions import AppException
from app.core.readiness import migration_status
from app.core.security import CurrentUser
from app.core.standard import check
from app.models.governance import AuthEpoch
from app.models.mysql_models import User
from app.models.pgsql_models import TalentArchive, TrainingPlan
from app.models.records import utc_now
from app.services.access.engine import AccessService
from app.services.context import Context
from app.services.training.learning import load, remind


async def tick(mysql, pgsql):
    async with pgsql() as pg:
        ids = list(await pg.scalars(select(TrainingPlan.id).where(
            TrainingPlan.status.in_(["active", "overdue"]), TrainingPlan.due_date < utc_now(),
        ).order_by(TrainingPlan.id).limit(100)))
    for plan_id in ids:
        async with mysql() as db, pgsql() as pg:
            row = await pg.get(TrainingPlan, plan_id)
            talent = await pg.get(TalentArchive, row.talent_id) if row else None
            actor = await db.get(User, talent.user_id) if talent and talent.user_id else None
            epoch = (await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == actor.id))
                     if actor else None)
            if not actor or not actor.is_active or actor.deleted_at or not epoch or epoch.blocked_by:
                continue
            identity = CurrentUser(
                user_id=actor.id, username=actor.username, display_name=actor.display_name,
                role_code=actor.role_code, data_scope=actor.data_scope, dept_id=actor.dept_id,
                auth_epoch=epoch.epoch, jti="training-reminder", exp=int(time.time()) + 300,
            )
            ctx = Context(db, pg, identity)
            if get_settings().access_policy_enabled:
                ctx.access = AccessService(db, pg, identity, "m0")
                await ctx.access.refresh()
            try:
                plan = await load(ctx, plan_id, personal=True)
                await remind(ctx, plan)
                await ctx.save()
            except AppException:
                await pg.rollback()
                await db.rollback()


async def run(*, once=False):
    cfg = get_settings()
    await check(cfg)
    if not all(item["ready"] for item in (await migration_status(cfg)).values()):
        raise RuntimeError("migration required")
    engines = [create_async_engine(dsn, pool_pre_ping=True) for dsn in (cfg.mysql_dsn, cfg.pg_dsn)]
    factories = [async_sessionmaker(engine, expire_on_commit=False) for engine in engines]
    try:
        while True:
            await tick(*factories)
            if once:
                return
            await asyncio.sleep(60)
    finally:
        for engine in engines:
            await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    asyncio.run(run(once=parser.parse_args().once))

"""Offline timeout adapter. Coordinator owns periodic scheduling and service lifecycle."""

import time

from sqlalchemy import or_, select

from app.core.config import get_settings
from app.core.exceptions import AppException
from app.core.security import CurrentUser
from app.models.governance import AuthEpoch
from app.models.mysql_models import User
from app.models.pgsql_models import AssessmentTask, TalentArchive
from app.models.records import utc_now
from app.services.access.engine import AccessService
from app.services.context import Context


async def process_due(mysql_factory, pg_factory, limit=16):
    from app.services.assessment_service import submit, task

    completed, blocked = [], []
    async with pg_factory() as pg:
        ids = list(
            (
                await pg.scalars(
                    select(AssessmentTask.id)
                    .where(
                        AssessmentTask.status == "assigned",
                        AssessmentTask.started_at.is_not(None),
                        or_(
                            AssessmentTask.deadline_at <= utc_now(),
                            AssessmentTask.submitted_at.is_not(None),
                        ),
                    )
                    .order_by(AssessmentTask.id)
                    .limit(max(1, min(limit, 100)))
                )
            ).all()
        )
    for task_id in ids:
        async with mysql_factory() as my, pg_factory() as pg:
            try:
                row = await pg.get(AssessmentTask, task_id)
                talent = await pg.get(TalentArchive, row.talent_id)
                actor = await my.get(User, talent.user_id) if talent and talent.user_id else None
                epoch = (
                    await my.scalar(select(AuthEpoch).where(AuthEpoch.user_id == actor.id))
                    if actor
                    else None
                )
                if (
                    not actor
                    or not actor.is_active
                    or actor.deleted_at
                    or not talent
                    or talent.deleted_at
                    or not epoch
                    or epoch.blocked_by
                ):
                    blocked.append(task_id)
                    continue
                identity = CurrentUser(
                    user_id=actor.id,
                    username=actor.username,
                    display_name=actor.display_name,
                    role_code=actor.role_code,
                    dept_id=actor.dept_id,
                    data_scope=actor.data_scope,
                    auth_epoch=epoch.epoch,
                    jti="internal-assessment-timeout",
                    exp=int(time.time()) + 300,
                )
                ctx = Context(my, pg, identity)
                if get_settings().access_policy_enabled:
                    ctx.access = AccessService(my, pg, identity, "m0")
                    await ctx.access.refresh()
                locked = await task(ctx, task_id)
                await submit(ctx, locked, timeout=True)
                completed.append(task_id)
            except AppException:
                await pg.rollback()
                await my.rollback()
                blocked.append(task_id)
    return {"completed": completed, "blocked": blocked}

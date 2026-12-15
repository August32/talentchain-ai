from datetime import UTC, datetime

from sqlalchemy import func, select, update

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Department, Notification, Position, User
from app.models.pgsql_models import TalentArchive
from app.schemas.auth_org import UserProfileOut
from app.services.context import out


async def profile(ctx, row):
    result = out(row, UserProfileOut)
    result["bound_talent_id"] = await ctx.pg.scalar(
        select(TalentArchive.id).where(TalentArchive.user_id == row.id, TalentArchive.deleted_at.is_(None))
    )
    result["unread_notification_count"] = await ctx.mysql.scalar(
        select(func.count(Notification.id)).where(
            Notification.receiver_user_id == row.id, Notification.is_read == 0
        )
    )
    return result


async def department_update(ctx, id, data):
    row = await ctx.mysql.get(Department, id)
    if not row or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    if ctx.access is not None:
        version = row.row_version
        await ctx.change_scope("department", id, data, version)
        return await ctx.mysql.get(Department, id, populate_existing=True)
    parent = data.get("parent_id")
    visited = {id}
    while parent:
        if parent in visited:
            raise AppException(ErrorCode.INVALID_PARAMS, "部门层级不能成环")
        visited.add(parent)
        ancestor = await ctx.mysql.get(Department, parent)
        if not ancestor or ancestor.deleted_at:
            raise AppException(ErrorCode.INVALID_PARAMS, "上级部门不存在")
        parent = ancestor.parent_id
    for key, value in data.items():
        setattr(row, key, value)
    await ctx.pg.execute(
        update(TalentArchive).where(TalentArchive.dept_id == id).values(dept_name=row.dept_name)
    )
    await ctx.save()
    return row


async def delete_department(ctx, id):
    row = await ctx.mysql.get(Department, id)
    if not row or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    occupied = await ctx.mysql.scalar(select(User.id).where(User.dept_id == id, User.deleted_at.is_(None)))
    jobs = await ctx.mysql.scalar(
        select(Position.id).where(Position.dept_id == id, Position.deleted_at.is_(None))
    )
    children = await ctx.mysql.scalar(
        select(Department.id).where(Department.parent_id == id, Department.deleted_at.is_(None))
    )
    if ctx.access is not None:
        from app.models.governance import AuthEpoch, RuleTarget
        from app.services.access.engine import ObjectRef

        await ctx.access.authorize("access_governance", "manage", ObjectRef())
        talent = await ctx.pg.scalar(
            select(TalentArchive.id).where(TalentArchive.dept_id == id, TalentArchive.deleted_at.is_(None))
        )
        target = await ctx.mysql.scalar(
            select(RuleTarget.id).where(
                RuleTarget.object_type == "department",
                RuleTarget.object_id == id,
                RuleTarget.deleted_at.is_(None),
            )
        )
        if talent or target:
            raise AppException(ErrorCode.INVALID_PARAMS, "部门仍有人才或授权规则引用")
        epochs = (
            await ctx.mysql.scalars(select(AuthEpoch).order_by(AuthEpoch.user_id).with_for_update())
        ).all()
        if any(r.blocked_by is not None for r in epochs):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        for epoch in epochs:
            epoch.epoch += 1
    if occupied or jobs or children:
        raise AppException(ErrorCode.INVALID_PARAMS, "部门仍有关联账号、岗位或子部门")
    row.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    if ctx.access is not None:
        await ctx.pg.rollback()
        await ctx.mysql.commit()
    else:
        await ctx.save()

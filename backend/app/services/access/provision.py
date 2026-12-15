"""Initialize only freshly inserted accounts in the caller's transaction."""

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.enums import UserRole
from app.models.governance import AccessScopeChange, AuthEpoch, Role, UserRoleBinding
from app.schemas.access import AccessBindingInput


def preset_scope(code, legacy_scope):
    # Employee business rules are explicitly self-scoped. The binding must
    # also permit the separate global public-policy rule; this grants no
    # talent/assessment/training access beyond those rules.
    return "all" if code == "employee" and legacy_scope == "self" else legacy_scope


async def insert_accounts(db, users):
    """Never infer permissions at login or repair existing accounts implicitly."""
    if not users or any(user.id is not None or user.role_code not in set(UserRole) for user in users):
        raise AppException(ErrorCode.INVALID_PARAMS)
    # Serialize account insertion against whole-unit scope preparation.
    await db.scalars(select(Role).order_by(Role.id).with_for_update())
    pending = await db.scalar(
        select(AccessScopeChange.id).where(AccessScopeChange.status == "pending").limit(1).with_for_update()
    )
    if pending is not None:
        raise AppException(ErrorCode.VERSION_CONFLICT, "组织范围正在变更，请稍后重试")
    roles = dict(
        (
            await db.execute(
                select(Role.code, Role.id)
                .where(
                    Role.code.in_({user.role_code for user in users}),
                    Role.is_preset.is_(True),
                    Role.status == "active",
                    Role.deleted_at.is_(None),
                )
                .with_for_update(read=True)
            )
        ).all()
    )
    if any(user.role_code not in roles for user in users):
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "预设角色尚未就绪")
    db.add_all(users)
    await db.flush()
    for user in users:
        binding = AccessBindingInput(
            role_id=roles[user.role_code], scope_type=preset_scope(user.role_code, user.data_scope)
        )
        db.add(UserRoleBinding(user_id=user.id, **binding.model_dump()))
        db.add(AuthEpoch(user_id=user.id, epoch=1))
    await db.flush()


async def sync_preset_edit(db, user, changes):
    """The legacy form can represent only a single matching preset binding."""
    new_code = changes.get("role_code", user.role_code)
    new_scope = changes.get("data_scope", user.data_scope)
    if (new_code, new_scope) == (user.role_code, user.data_scope):
        return
    if new_code is None or new_scope is None:
        raise AppException(ErrorCode.INVALID_PARAMS)
    roles = dict(
        (
            await db.execute(
                select(Role.code, Role.id)
                .where(
                    Role.code.in_({user.role_code, new_code}),
                    Role.is_preset.is_(True),
                    Role.status == "active",
                    Role.deleted_at.is_(None),
                )
                .order_by(Role.id)
                .with_for_update()
            )
        ).all()
    )
    links = (
        await db.scalars(
            select(UserRoleBinding)
            .where(UserRoleBinding.user_id == user.id)
            .execution_options(include_revoked=True, populate_existing=True)
            .with_for_update()
        )
    ).all()
    active = [link for link in links if link.deleted_at is None]
    if (
        len(active) != 1
        or active[0].role_id != roles.get(user.role_code)
        or active[0].scope_type != preset_scope(user.role_code, user.data_scope)
        or new_code not in roles
        or any(link.role_id == roles[new_code] and link.deleted_at is not None for link in links)
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT, "角色绑定需在权限治理中核对")
    active[0].role_id = roles[new_code]
    active[0].scope_type = preset_scope(new_code, new_scope)

"""Server-only provisioning for an empty, migrated Standard space."""

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AuthEpoch, MaskRule, Role, RoleRule, UserRoleBinding
from app.models.mysql_models import User
from app.schemas.access import MASK_FIELDS, AccessRuleInput, MaskRuleInput, MaskScenario
from app.services.access.epochs import advance_epoch

PRESETS = {
    "employee": {"assessment": ("read",), "training": ("read",), "policy_kb": ("read",)},
    "hr": {
        "talent_archive": ("read", "read_sensitive_detail", "edit"),
        "position_matching": ("read", "edit"),
        "assessment": ("read", "edit", "approve"),
        "training": ("read", "edit", "approve"),
        "analytics": ("read", "export"),
        "policy_kb": ("read",),
        "approval": ("read", "approve"),
        "skills": ("read",),
    },
    "executive": {
        "position_matching": ("read",),
        "analytics": ("read", "export"),
        "policy_kb": ("read",),
        "approval": ("read",),
        "access_grant": ("read", "approve", "revoke"),
    },
    "admin": {
        "access_governance": ("read", "manage"),
        "operations": ("read", "manage"),
        "skills": ("read", "manage"),
        "policy_kb": ("read", "edit"),
        "access_grant": ("read", "apply", "revoke"),
        # Eligibility for an explicit grant. No direct sensitive-field permission.
        "talent_archive": ("read",),
    },
}


async def verify_initialized_space(db):
    """Explicit activation refuses a partial policy or unbound active account."""
    if not await db.scalar(select(RoleRule.id).limit(1)):
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "请先初始化权限规则")
    for uid in await db.scalars(select(User.id).where(User.deleted_at.is_(None), User.is_active.is_(True))):
        epoch = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == uid))
        bound = await db.scalar(
            select(UserRoleBinding.id)
            .join(Role)
            .where(
                UserRoleBinding.user_id == uid,
                UserRoleBinding.deleted_at.is_(None),
                Role.deleted_at.is_(None),
                Role.status == "active",
            )
            .limit(1)
        )
        if not epoch or epoch.blocked_by is not None or not bound:
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "存在未初始化或待恢复的账号授权")


async def initialize_empty_space(db):
    """Caller owns transaction. Never merge grants with a previous installation."""
    rows = (
        await db.scalars(
            select(Role)
            .order_by(Role.id)
            .with_for_update()
            .execution_options(include_revoked=True, populate_existing=True)
        )
    ).all()
    if {r.code for r in rows} != set(PRESETS) or any(
        not r.is_preset or r.deleted_at or r.status != "active" for r in rows
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT, "需要完整且未修改的四个预设角色")
    for model in (User, UserRoleBinding, AuthEpoch, RoleRule, MaskRule):
        if (
            await db.scalar(
                select(model.id).limit(1).with_for_update().execution_options(include_revoked=True)
            )
            is not None
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT, "已有账号或策略，不能覆盖")
    lead = Role(code="hr_lead", is_preset=False, status="active")
    db.add(lead)
    await db.flush()
    for role in [*rows, lead]:
        resources = PRESETS.get(role.code, {"access_grant": ("read", "approve", "revoke")})
        for resource, actions in resources.items():
            for action in actions:
                rule = AccessRuleInput(
                    resource=resource,
                    action=action,
                    effect="allow",
                    scope_type=("self" if role.code == "employee" and resource != "policy_kb" else "all"),
                )
                db.add(RoleRule(role_id=role.id, **rule.model_dump(exclude={"targets"})))
        for entity, fields in MASK_FIELDS.items():
            if entity not in resources:
                continue
            for field in fields:
                for scenario in MaskScenario:
                    # For admin, an absent page method lets the dedicated grant endpoint
                    # apply its explicit field whitelist. Ordinary views always hide it.
                    if role.code == "admin" and scenario == "page" and field != "resume_file_path":
                        continue
                    method = "hide"
                    if (
                        role.code == "hr"
                        and entity == "approval"
                        and scenario == "approval"
                        and field in ("before_snapshot", "after_snapshot")
                    ):
                        # The handler reconstructs an allowlisted diff and then
                        # applies source-field masks; never an opaque snapshot.
                        method = "reveal"
                    if scenario == "page" and role.code == "hr" and entity == "talent_archive":
                        if field in ("phone", "email"):
                            method = "partial"
                        elif field == "birth_year":
                            method = "reveal"
                    if entity == "assessment" and scenario == "page" and field == "dimension_scores":
                        method = "reveal"
                    if (
                        role.code == "employee"
                        and entity == "assessment"
                        and scenario == "model"
                        and field in ("answers_json", "dimension_scores")
                    ):
                        method = "reveal"
                    mask = MaskRuleInput(entity=entity, field_name=field, scenario=scenario, method=method)
                    db.add(MaskRule(role_id=role.id, **mask.model_dump()))
    await db.flush()


async def appoint_hr_lead(db, user_id):
    """Explicit initial appointment only. Inherit the active HR binding's scope."""
    user = await db.get(User, user_id, with_for_update=True, populate_existing=True)
    if not user or user.deleted_at or not user.is_active or user.role_code != "hr":
        raise AppException(ErrorCode.FORBIDDEN)
    roles = dict(
        (
            await db.execute(
                select(Role.code, Role)
                .where(Role.code.in_(("hr", "hr_lead")), Role.status == "active", Role.deleted_at.is_(None))
                .order_by(Role.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    )
    if set(roles) != {"hr", "hr_lead"} or not roles["hr"].is_preset or roles["hr_lead"].is_preset:
        raise AppException(ErrorCode.FORBIDDEN)
    links = {
        r.role_id: r
        for r in (
            await db.scalars(
                select(UserRoleBinding)
                .where(UserRoleBinding.user_id == user_id)
                .with_for_update()
                .execution_options(include_revoked=True, populate_existing=True)
            )
        ).all()
    }
    hr = links.get(roles["hr"].id)
    if not hr or hr.deleted_at or hr.scope_type not in ("self", "dept", "dept_tree", "all"):
        raise AppException(ErrorCode.FORBIDDEN)
    if roles["hr_lead"].id in links:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    await advance_epoch(db, user_id)
    db.add(UserRoleBinding(user_id=user.id, role_id=roles["hr_lead"].id, scope_type=hr.scope_type))
    user.row_version += 1
    await db.flush()

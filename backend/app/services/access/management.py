"""Role/field collections and durable success receipts, in caller-owned transactions."""

import re

from sqlalchemy import select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.enums import UserRole
from app.models.governance import (
    AccessMutationReceipt,
    AuthEpoch,
    MaskRule,
    Role,
    RoleRule,
    RuleTarget,
    UserRoleBinding,
)
from app.models.mysql_models import Department, User
from app.models.talent_history import Project
from app.schemas import access as s
from app.services.access.engine import denied
from app.services.access.epochs import advance_epoch

RESERVED = {*UserRole, "hr_lead"}


async def mutation(service, intent: Intent, payload, *, path, method, if_match=None, versioned=False):
    if (intent.space, intent.actor_id, intent.method.upper(), intent.path) != (
        service.space,
        service.user.id,
        method,
        path,
    ):
        denied()
    if versioned and (not if_match or not re.fullmatch(r'"[1-9][0-9]*"', if_match)):
        raise AppException(ErrorCode.INVALID_PARAMS)
    token, digest = intent.fingerprint({"body": payload, "if_match": if_match})
    old = await service.mysql.scalar(
        select(AccessMutationReceipt)
        .where(AccessMutationReceipt.intent_hash == token)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if old and old.request_digest != digest:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    return token, digest, old


async def receipt(service, mutation_info, kind, row):
    token, digest, _ = mutation_info
    await service.mysql.flush()
    service.mysql.add(
        AccessMutationReceipt(
            intent_hash=token,
            request_digest=digest,
            space_key=service.space,
            actor_id=service.user.id,
            method=service._intent.method.upper(),
            canonical_path=service._intent.path,
            result_type=kind,
            result_id=row.id,
            result_version=row.row_version,
            expires_at=None,
        )
    )
    await service.mysql.flush()


async def begin_manage(service, intent, payload, *, path, method, if_match=None, versioned=False):
    await service.refresh(write=True)
    await service.authorize("access_governance", "manage")
    service._intent = intent
    return await mutation(
        service, intent, payload, path=path, method=method, if_match=if_match, versioned=versioned
    )


async def get_role(service, role_id, *, lock=False):
    row = await service.mysql.get(Role, role_id, with_for_update=lock, populate_existing=True)
    if row is None or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    return row


async def role_view(service, row):
    rules = (
        await service.mysql.scalars(
            select(RoleRule)
            .where(RoleRule.role_id == row.id, RoleRule.deleted_at.is_(None))
            .order_by(RoleRule.id)
        )
    ).all()
    values = []
    for rule in rules:
        targets = (
            await service.mysql.scalars(
                select(RuleTarget)
                .where(RuleTarget.rule_id == rule.id, RuleTarget.deleted_at.is_(None))
                .order_by(RuleTarget.id)
            )
        ).all()
        values.append(
            s.AccessRuleOut(
                id=rule.id,
                resource=rule.resource,
                action=rule.action,
                effect=rule.effect,
                scope_type=rule.scope_type,
                targets=targets,
            )
        )
    return s.AccessRoleOut(
        id=row.id,
        code=row.code,
        is_preset=row.is_preset,
        status=row.status,
        row_version=row.row_version,
        rules=values,
    )


async def replace_rules(service, role, rules):
    for rule in rules:
        for target in rule.targets:
            db, model = (
                (service.mysql, Department) if target.object_type == "department" else (service.pg, Project)
            )
            row = await db.get(model, target.object_id, populate_existing=True)
            if row is None or row.deleted_at:
                raise AppException(ErrorCode.INVALID_PARAMS, "范围目标不存在")
    old = (
        await service.mysql.scalars(
            select(RoleRule).where(RoleRule.role_id == role.id, RoleRule.deleted_at.is_(None))
        )
    ).all()
    for rule in old:
        rule.deleted_at = service.now()
        for target in (
            await service.mysql.scalars(
                select(RuleTarget).where(RuleTarget.rule_id == rule.id, RuleTarget.deleted_at.is_(None))
            )
        ).all():
            target.deleted_at = service.now()
    for item in rules:
        rule = RoleRule(role_id=role.id, **item.model_dump(exclude={"targets"}))
        service.mysql.add(rule)
        await service.mysql.flush()
        for target in item.targets:
            service.mysql.add(RuleTarget(rule_id=rule.id, **target.model_dump()))


async def affected_epochs(service, role_id):
    ids = (
        await service.mysql.scalars(
            select(UserRoleBinding.user_id)
            .where(UserRoleBinding.role_id == role_id, UserRoleBinding.deleted_at.is_(None))
            .order_by(UserRoleBinding.user_id)
            .with_for_update()
        )
    ).all()
    for uid in ids:
        await advance_epoch(service.mysql, uid)


def replay_matches(old, kind, object_id=None):
    if old.result_type != kind or (object_id is not None and old.result_id != object_id):
        raise AppException(ErrorCode.VERSION_CONFLICT)


async def list_roles(service, page=1, page_size=20):
    await service.refresh()
    await service.authorize("access_governance", "read")
    rows = (
        await service.mysql.scalars(select(Role).where(Role.deleted_at.is_(None)).order_by(Role.id))
    ).all()
    return s.AccessRolePage(
        items=[await role_view(service, r) for r in slice_page(rows, page, page_size)],
        total=len(rows),
        page=page,
        page_size=page_size,
    )


def slice_page(rows, page, size):
    if type(page) is not int or type(size) is not int or page < 1 or not 1 <= size <= 100:
        raise AppException(ErrorCode.INVALID_PARAMS)
    return rows[(page - 1) * size : page * size]


async def create_role(service, body: s.AccessRoleCreate, intent: Intent):
    info = await begin_manage(
        service, intent, body.model_dump(mode="json"), path="/api/v1/admin/roles", method="POST"
    )
    if body.code in RESERVED:
        denied()
    if info[2]:
        replay_matches(info[2], "role")
        return await role_view(service, await get_role(service, info[2].result_id))
    if await service.mysql.scalar(
        select(Role.id).where(Role.code == body.code).execution_options(include_revoked=True)
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT)
    row = Role(code=body.code, is_preset=False, status="active")
    service.mysql.add(row)
    await service.mysql.flush()
    await replace_rules(service, row, body.rules)
    service.audit("access_role_create", "role", row.id)
    await receipt(service, info, "role", row)
    return await role_view(service, row)


async def update_role(service, role_id, body: s.AccessRoleUpdate, intent, if_match):
    info = await begin_manage(
        service,
        intent,
        body.model_dump(mode="json"),
        path=f"/api/v1/admin/roles/{role_id}",
        method="PUT",
        if_match=if_match,
        versioned=True,
    )
    row = await get_role(service, role_id, lock=True)
    if role_id in service.roles or row.code == "hr_lead":
        denied()
    if (row.is_preset or row.code in RESERVED) and body.status != "active":
        denied()
    if info[2]:
        replay_matches(info[2], "role", row.id)
        return await role_view(service, row)
    check_version(if_match, row.row_version)
    row.row_version += 1
    row.status = body.status
    await replace_rules(service, row, body.rules)
    await affected_epochs(service, row.id)
    service.audit("access_role_update", "role", row.id)
    await receipt(service, info, "role", row)
    return await role_view(service, row)


async def bindings_view(service, user):
    rows = (
        await service.mysql.scalars(
            select(UserRoleBinding)
            .where(UserRoleBinding.user_id == user.id, UserRoleBinding.deleted_at.is_(None))
            .order_by(UserRoleBinding.role_id)
        )
    ).all()
    epoch = await service.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == user.id))
    if epoch is None:
        denied()
    return s.AccessUserBindings(
        user_id=user.id,
        username=user.username,
        display_name=user.display_name,
        primary_role_code=user.role_code,
        dept_id=user.dept_id,
        row_version=user.row_version,
        auth_epoch=epoch,
        bindings=[s.AccessBindingInput(role_id=r.role_id, scope_type=r.scope_type) for r in rows],
    )


async def list_bindings(service, page=1, page_size=20):
    await service.refresh()
    await service.authorize("access_governance", "read")
    # Uninitialized accounts cannot be represented as an initialized epoch-1 user.
    rows = (
        await service.mysql.scalars(
            select(User)
            .join(AuthEpoch, AuthEpoch.user_id == User.id)
            .where(User.deleted_at.is_(None))
            .order_by(User.id)
        )
    ).all()
    return s.AccessUserPage(
        items=[await bindings_view(service, u) for u in slice_page(rows, page, page_size)],
        total=len(rows),
        page=page,
        page_size=page_size,
    )


async def replace_bindings(service, user_id, body: s.AccessBindingsUpdate, intent, if_match):
    info = await begin_manage(
        service,
        intent,
        body.model_dump(mode="json"),
        path=f"/api/v1/admin/users/{user_id}/roles",
        method="PUT",
        if_match=if_match,
        versioned=True,
    )
    if user_id == service.user.id:
        denied()
    user = await service.mysql.get(User, user_id, with_for_update=True, populate_existing=True)
    if user is None or user.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    if info[2]:
        replay_matches(info[2], "bindings", user.id)
        return await bindings_view(service, user)
    check_version(if_match, user.row_version)
    old = {
        r.role_id: r
        for r in (
            await service.mysql.scalars(
                select(UserRoleBinding)
                .where(UserRoleBinding.user_id == user_id)
                .with_for_update()
                .execution_options(include_revoked=True, populate_existing=True)
            )
        ).all()
    }
    requested = {b.role_id: b for b in body.bindings}
    for rid in set(old) | set(requested):
        role = await get_role(service, rid, lock=True)
        if role.code == "hr_lead":
            # Appointment remains a controlled bootstrap responsibility.
            if (
                rid not in requested
                or rid not in old
                or old[rid].deleted_at
                or (requested[rid].scope_type != old[rid].scope_type)
            ):
                denied()
        if rid in requested and role.status != "active":
            raise AppException(ErrorCode.INVALID_PARAMS)
    user.row_version += 1
    for rid, row in old.items():
        row.deleted_at = None if rid in requested else service.now()
        if rid in requested:
            row.scope_type = requested[rid].scope_type
    for rid, item in requested.items():
        if rid not in old:
            service.mysql.add(UserRoleBinding(user_id=user_id, **item.model_dump()))
    await advance_epoch(service.mysql, user_id)
    service.audit("access_bindings_replace", "user", user_id)
    await receipt(service, info, "bindings", user)
    return await bindings_view(service, user)


async def masks_view(service, role):
    rows = (
        await service.mysql.scalars(
            select(MaskRule)
            .where(MaskRule.role_id == role.id, MaskRule.deleted_at.is_(None))
            .order_by(MaskRule.id)
        )
    ).all()
    return s.MaskRulesView(
        role_id=role.id,
        role_version=role.row_version,
        rules=[s.MaskRuleOut.model_validate(r) for r in rows],
    )


async def get_masks(service, role_id):
    await service.refresh()
    await service.authorize("access_governance", "read")
    return await masks_view(service, await get_role(service, role_id))


async def replace_masks(service, role_id, body: s.MaskRulesUpdate, intent, if_match):
    info = await begin_manage(
        service,
        intent,
        body.model_dump(mode="json"),
        path=f"/api/v1/admin/mask-rules?role_id={role_id}",
        method="PUT",
        if_match=if_match,
        versioned=True,
    )
    role = await get_role(service, role_id, lock=True)
    if role_id in service.roles or role.code == "hr_lead":
        denied()
    if info[2]:
        replay_matches(info[2], "masks", role.id)
        return await masks_view(service, role)
    check_version(if_match, role.row_version)
    role.row_version += 1
    old = {
        (r.entity, r.field_name, r.scenario): r
        for r in (
            await service.mysql.scalars(
                select(MaskRule).where(MaskRule.role_id == role_id).execution_options(include_revoked=True)
            )
        ).all()
    }
    for row in old.values():
        row.deleted_at = service.now()
    for item in body.rules:
        key = (item.entity, item.field_name, item.scenario)
        if key in old:
            old[key].deleted_at, old[key].method = None, item.method
        else:
            service.mysql.add(MaskRule(role_id=role_id, **item.model_dump()))
    await affected_epochs(service, role_id)
    service.audit("access_masks_replace", "role", role_id)
    await receipt(service, info, "masks", role)
    return await masks_view(service, role)


async def initialize_role(service, code, rules, masks, *, is_preset):
    """Server-only bootstrap: explicit approved lists, no defaults, no HTTP path.

    Coordinator owns authorization, migration target validation and transaction.
    Refuse overwrite; this must not silently add legacy permissions.
    """
    if bool(code in set(UserRole)) != bool(is_preset):
        raise AppException(ErrorCode.INVALID_PARAMS)
    if await service.mysql.scalar(
        select(Role.id).where(Role.code == code).execution_options(include_revoked=True)
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT)
    # Validate supplied lists using the same shared schemas as normal mutations.
    rules = [s.AccessRuleInput.model_validate(r) for r in rules]
    masks = s.MaskRulesUpdate(rules=masks).rules
    role = Role(code=code, is_preset=is_preset, status="active")
    service.mysql.add(role)
    await service.mysql.flush()
    await replace_rules(service, role, rules)
    for item in masks:
        service.mysql.add(MaskRule(role_id=role.id, **item.model_dump()))
    await service.mysql.flush()
    return role


async def initialize_user(service, user_id, bindings):
    """Server-only, first initialization, no merge with legacy role/scope."""
    body = s.AccessBindingsUpdate(bindings=bindings)
    user = await service.mysql.get(User, user_id, with_for_update=True, populate_existing=True)
    if not user or user.deleted_at or not user.is_active:
        denied()
    if await service.mysql.scalar(select(AuthEpoch.id).where(AuthEpoch.user_id == user_id)) or (
        await service.mysql.scalar(
            select(UserRoleBinding.id)
            .where(UserRoleBinding.user_id == user_id)
            .execution_options(include_revoked=True)
        )
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT)
    for item in body.bindings:
        role = await get_role(service, item.role_id)
        if role.status != "active":
            denied()
        service.mysql.add(UserRoleBinding(user_id=user_id, **item.model_dump()))
    service.mysql.add(AuthEpoch(user_id=user_id, epoch=1))
    user.row_version += 1
    await service.mysql.flush()

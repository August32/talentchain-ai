from fastapi import APIRouter, Depends, Request

from app.schemas.common import ApiResponse
from app.schemas.standard import Capabilities, PermissionContext
from app.services.access.engine import ObjectRef
from app.services.context import get_context, ok

router = APIRouter()


async def permissions(ctx=Depends(get_context)) -> PermissionContext:
    if ctx.access is not None:
        return await access_permissions(ctx.access)
    admin = ctx.user.role_code == "admin"
    ops = admin and ctx.user.data_scope == "all"
    return PermissionContext(
        user_id=ctx.user.user_id,
        role_code=ctx.user.role_code,
        dept_id=ctx.user.dept_id,
        scope=ctx.user.data_scope,
        auth_epoch=ctx.user.auth_epoch,
        features=frozenset({"tasks", "backups", "simulations", "quality"} if ops else {"tasks"}),
        actions=frozenset({"health:probe"} if admin else set())
        | ({"backups:manage", "simulations:manage", "quality:scan"} if ops else set())
        | ({"policy:manage"} if ctx.user.role_code in ("hr", "admin") else set()),
    )


@router.get("/capabilities", response_model=ApiResponse[Capabilities])
async def capabilities(request: Request, principal=Depends(permissions)):
    return ok(request, Capabilities(features=sorted(principal.features), actions=sorted(principal.actions)))


async def access_permissions(service):
    """Navigation hints only. Every operation authorizes its actual objects independently."""
    user = service.user

    async def allows(resource, action="read", obj=None):
        if obj is None:
            return await service.any_authorized(resource, action)
        effects, _ = await service.effects(resource, action, obj)
        return effects == {"allow"}

    features = {"access:v1"}
    actions = set()
    if await allows("policy_kb", "read", ObjectRef()):
        features.add("policy:bounded")
    if await allows("policy_kb", "edit", ObjectRef()):
        actions.add("policy:manage")
    if any([await allows(resource) for resource in (
        "talent_archive", "position_matching", "training", "skills", "policy_kb"
    )]):
        features.add("nav:graph")
    for resource, path in (
        ("talent_archive", "talents"),
        ("position_matching", "matching"),
        ("assessment", "assessments"),
        ("training", "training"),
        ("analytics", "analytics"),
        ("policy_kb", "knowledge"),
        ("approval", "approvals"),
        ("skills", "skills"),
        ("operations", "operations"),
    ):
        if resource == "talent_archive" and service.admin:
            continue
        if await allows(resource):
            features.add("nav:" + path)
            if resource == "approval":
                features.add("reviews:v1")
    if await allows("operations", "manage", ObjectRef()):
        features.update(("tasks", "backups", "simulations", "quality", "nav:admin", "admin:operations"))
        actions.update(("health:probe", "backups:manage", "simulations:manage", "quality:scan"))
        actions.add("graph:rebuild")
    if await allows("skills", "manage", ObjectRef()):
        actions.add("skills:manage")
    for kind, resource in (
        ("archive", "talent_archive"),
        ("position", "position_matching"),
        ("weights", "position_matching"),
        ("course", "training"),
        ("policy", "policy_kb"),
    ):
        if kind == "archive" and service.admin:
            continue
        obj = ObjectRef() if kind in ("course", "policy") else None
        if await allows(resource, obj=obj) and not (
            service.has_identity("employee") and resource == "training"
        ):
            features.update(("versions:v1", "versions:" + kind, "nav:operations"))
    if await allows("operations", "read", ObjectRef()):
        features.update(("audit:v1", "nav:operations"))
        features.add("graph:sync")
        features.add("models:v1")
    if await allows("operations", "manage", ObjectRef()):
        actions.add("models:manage")
    if await allows("access_governance", "read", ObjectRef()) and await allows(
        "access_governance", "manage", ObjectRef()
    ):
        features.update(("nav:admin", "access:roles", "access:mask_rules"))
        features.add("reviews:templates")
        actions.update(("roles:manage", "mask_rules:manage"))
    if await allows("access_grant"):
        features.update(("nav:admin", "access:grants"))
        if service.admin and await allows("access_grant", "apply"):
            actions.add("access_grants:apply")
        if (
            service.has_identity("executive")
            or (service.has_identity("hr") and service.has_identity("hr_lead"))
        ) and await allows("access_grant", "approve"):
            actions.add("access_grants:approve")
        if await allows("access_grant", "revoke"):
            actions.add("access_grants:revoke")
    if len(features) > 1:
        features.add("nav:dashboard")
        if "nav:operations" in features:
            features.add("tasks")
        if not service.admin:
            features.add("assistant:v1")
    return PermissionContext(
        user_id=user.id,
        role_code=user.role_code,
        dept_id=user.dept_id,
        scope=user.data_scope,
        auth_epoch=service.identity.auth_epoch,
        features=features,
        actions=actions,
    )

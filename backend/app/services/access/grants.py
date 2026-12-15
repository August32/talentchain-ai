"""Narrow page-only grants; no implicit model/export/file authorization."""

from sqlalchemy import select

from app.core.contracts import check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AccessGrant
from app.models.mysql_models import Department, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import Project
from app.schemas import access as s
from app.services.access.engine import AccessService, ObjectRef, aware, denied, project_values
from app.services.access.epochs import advance_epoch
from app.services.access.management import mutation, receipt, replay_matches, slice_page
from app.services.access.policy import grant_window_active


async def get_grant(service, grant_id, *, lock=False):
    row = await service.mysql.get(AccessGrant, grant_id, with_for_update=lock, populate_existing=True)
    if row is None:
        raise AppException(ErrorCode.NOT_FOUND)
    return row


async def applicant_service(service, user_id):
    """Internal current-subject evaluation; never accept claims from a request body."""
    from app.services.access.engine import current_login_epoch

    user = await service.mysql.get(User, user_id, populate_existing=True)
    if not user or user.deleted_at or not user.is_active:
        denied()
    epoch = await current_login_epoch(service.mysql, user_id)
    identity = service.identity.model_copy(
        update={
            "user_id": user.id,
            "username": user.username,
            "display_name": user.display_name,
            "auth_epoch": epoch,
        }
    )
    subject = AccessService(
        service.mysql, service.pg, identity, service.space, service.request_id, service.clock
    )
    await subject.refresh()
    return subject


async def grant_targets(service, snapshot):
    return [await service.talent(i) for i in snapshot.object_ids]


async def eligible_applicant(subject, snapshot):
    if not subject.admin:
        denied()
    for row in await grant_targets(subject, snapshot):
        obj = subject.ref(row)
        await subject.authorize("access_grant", "apply", obj)
        await subject.authorize("talent_archive", "read", obj)
        effects, _ = await subject.effects("talent_archive", "read_sensitive_detail", obj)
        if "deny" in effects:
            denied()


async def can_approve(service, grant):
    if grant.applicant_id == service.user.id:
        return False
    if not (
        service.has_identity("executive")
        or (service.has_identity("hr") and service.has_identity("hr_lead"))
    ):
        return False
    snapshot = s.AccessGrantScope.model_validate(grant.scope_snapshot)
    try:
        for row in await grant_targets(service, snapshot):
            await service.authorize("access_grant", "approve", service.ref(row))
    except AppException as exc:
        if exc.code == ErrorCode.FORBIDDEN:
            return False
        raise
    return True


async def can_revoke(service, grant):
    snapshot = s.AccessGrantScope.model_validate(grant.scope_snapshot)
    for row in await grant_targets(service, snapshot):
        try:
            await service.authorize("access_grant", "revoke", service.ref(row))
        except AppException as exc:
            if exc.code == ErrorCode.FORBIDDEN:
                return False
            raise
    return grant.applicant_id == service.user.id or await can_approve(service, grant)


async def visible(service, grant):
    if grant.applicant_id == service.user.id:
        await service.authorize(
            "access_grant",
            "read",
            ObjectRef(
                owner_id=service.user.id,
                dept_id=service.user.dept_id,
            ),
        )
        return True
    if not await can_approve(service, grant):
        return False
    snapshot = s.AccessGrantScope.model_validate(grant.scope_snapshot)
    for row in await grant_targets(service, snapshot):
        await service.authorize("access_grant", "read", service.ref(row))
    return True


async def grant_view(service, grant):
    if not await visible(service, grant):
        denied()
    now = service.now()
    actions = []
    if grant.status == "pending" and now < aware(grant.expires_at) and await can_approve(service, grant):
        actions.extend(("approve", "reject"))
    if (
        grant.status in {"pending", "approved"}
        and now < aware(grant.expires_at)
        and await can_revoke(service, grant)
    ):
        actions.append("revoke")
    status = grant.status
    if status in {"pending", "approved"} and now >= aware(grant.expires_at):
        status = "expired"
    return s.AccessGrantOut(
        id=grant.id,
        applicant_id=grant.applicant_id,
        approver_id=grant.approver_id,
        purpose=grant.purpose,
        scope_snapshot=grant.scope_snapshot,
        starts_at=aware(grant.starts_at),
        expires_at=aware(grant.expires_at),
        status=status,
        revoked_at=aware(grant.revoked_at) if grant.revoked_at else None,
        row_version=grant.row_version,
        is_currently_active=grant_window_active(
            grant, user_id=grant.applicant_id, purpose=grant.purpose, now=now
        ),
        available_actions=actions,
        server_time=now,
    )


async def list_grants(service, page=1, page_size=20):
    await service.refresh()
    rows = (await service.mysql.scalars(select(AccessGrant).order_by(AccessGrant.id))).all()
    permitted = []
    for row in rows:
        try:
            if await visible(service, row):
                permitted.append(row)
        except AppException as exc:
            if exc.code != ErrorCode.FORBIDDEN:
                raise
    return s.AccessGrantPage(
        items=[await grant_view(service, row) for row in slice_page(permitted, page, page_size)],
        total=len(permitted),
        page=page,
        page_size=page_size,
        server_time=service.now(),
    )


async def detail_grant(service, grant_id):
    await service.refresh()
    return await grant_view(service, await get_grant(service, grant_id))


async def create_grant(service, body: s.AccessGrantCreate, intent):
    await service.refresh(write=True)
    await eligible_applicant(service, body.scope_snapshot)
    service._intent = intent
    info = await mutation(
        service, intent, body.model_dump(mode="json"), path="/api/v1/access-grants", method="POST"
    )
    if info[2]:
        replay_matches(info[2], "grant")
        return await grant_view(service, await get_grant(service, info[2].result_id))
    if body.expires_at <= service.now():
        raise AppException(ErrorCode.INVALID_PARAMS, "授权期限已结束")
    row = AccessGrant(
        applicant_id=service.user.id,
        approver_id=None,
        purpose=body.purpose,
        scope_snapshot=body.scope_snapshot.model_dump(mode="json"),
        starts_at=body.starts_at,
        expires_at=body.expires_at,
        status="pending",
        revoked_at=None,
    )
    service.mysql.add(row)
    await service.mysql.flush()
    service.audit("access_grant_apply", "access_grant", row.id)
    await receipt(service, info, "grant", row)
    return await grant_view(service, row)


async def decide_grant(service, grant_id, body: s.AccessGrantDecision, intent, if_match):
    await service.refresh(write=True)
    row = await get_grant(service, grant_id, lock=True)
    if not await visible(service, row):
        denied()
    allowed = await can_revoke(service, row) if body.action == "revoke" else await can_approve(service, row)
    if not allowed:
        denied()
    service._intent = intent
    info = await mutation(
        service,
        intent,
        body.model_dump(mode="json"),
        path=f"/api/v1/access-grants/{grant_id}/actions",
        method="POST",
        if_match=if_match,
        versioned=True,
    )
    if info[2]:
        replay_matches(info[2], "grant", row.id)
        return await grant_view(service, row)
    check_version(if_match, row.row_version)
    now = service.now()
    if now >= aware(row.expires_at) or row.status not in {"pending", "approved"}:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    if body.action != "revoke" and row.status != "pending":
        raise AppException(ErrorCode.VERSION_CONFLICT)
    if body.action == "approve":
        snapshot = s.AccessGrantScope.model_validate(row.scope_snapshot)
        await eligible_applicant(await applicant_service(service, row.applicant_id), snapshot)
        if service.now() >= aware(row.expires_at):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        row.status, row.approver_id = "approved", service.user.id
    elif body.action == "reject":
        row.status, row.approver_id = "rejected", service.user.id
    else:
        row.status, row.revoked_at = "revoked", now
    # Includes rejection/revocation of pending grants: old clients must refresh.
    await advance_epoch(service.mysql, row.applicant_id)
    service.audit(
        "access_grant_" + body.action,
        "access_grant",
        row.id,
        detail={"has_review_comment": bool(body.review_comment)},
    )
    await receipt(service, info, "grant", row)
    return await grant_view(service, row)


async def read_granted_fields(service, grant_id, body: s.SensitiveAccessRequest):
    await service.refresh()
    row = await get_grant(service, grant_id)
    if not await visible(service, row):
        denied()
    now = service.now()
    if now >= aware(row.expires_at):
        service.denial_reason = "grant_expired"
        denied()
    if not service.admin or not grant_window_active(
        row, user_id=service.user.id, purpose=body.purpose, now=now
    ):
        denied()
    snapshot = s.AccessGrantScope.model_validate(row.scope_snapshot)
    if body.object_id not in snapshot.object_ids:
        denied()
    talent = await service.talent(body.object_id)
    obj = service.ref(talent)
    await service.authorize("talent_archive", "read", obj)
    effects, _ = await service.effects("talent_archive", "read_sensitive_detail", obj)
    if "deny" in effects:
        denied()
    # Current approval authority must remain valid. Removing a leader or scope
    # cannot leave an old approval as an unlimited surviving permission.
    approver = await applicant_service(service, row.approver_id)
    if not await can_approve(approver, row):
        denied()
    methods = await service.field_methods("talent_archive", "page", obj)
    effective = {field: methods.get(field, "reveal") for field in snapshot.fields}
    values = project_values(
        "talent_archive", {field: getattr(talent, field) for field in snapshot.fields}, effective
    )
    now = service.now()
    if now >= aware(row.expires_at):
        service.denial_reason = "grant_expired"
        denied()
    if not grant_window_active(row, user_id=service.user.id, purpose=body.purpose, now=now):
        denied()
    service.audit(
        "access_grant_read",
        "access_grant",
        row.id,
        detail={"object_id": talent.id, "field_names": snapshot.fields},
    )
    return s.SensitiveAccessView(
        grant_id=row.id,
        object_id=talent.id,
        purpose=row.purpose,
        expires_at=aware(row.expires_at),
        server_time=now,
        values=values,
    )


async def list_choices(service, query: s.AccessChoiceQuery):
    await service.refresh()
    await service.authorize("access_governance", "read")
    items = []
    if query.kind == "department":
        rows = (
            await service.mysql.scalars(
                select(Department).where(Department.deleted_at.is_(None)).order_by(Department.id)
            )
        ).all()
        resolve = await service.effect_resolver("access_governance", "read")
        for row in rows:
            effects, _ = resolve(ObjectRef(dept_id=row.id))
            if effects == {"allow"}:
                items.append(s.AccessChoice(object_id=row.id, label=row.dept_name))
    elif query.kind == "project":
        # Project maintenance is restricted to globally authorized governance;
        # available resource scopes provide no project-only governance object.
        rows = (
            await service.pg.scalars(
                select(Project).where(Project.deleted_at.is_(None)).order_by(Project.id)
            )
        ).all()
        items = [s.AccessChoice(object_id=row.id, label=row.name) for row in rows]
    else:
        rows = (
            await service.pg.scalars(
                select(TalentArchive).where(TalentArchive.deleted_at.is_(None)).order_by(TalentArchive.id)
            )
        ).all()
        resolve = await service.effect_resolver("talent_archive", "read")
        for row in rows:
            effects, _ = resolve(service.ref(row))
            if effects == {"allow"}:
                items.append(s.AccessChoice(object_id=row.id, label=row.full_name))
    filtered = [item for item in items if query.q.casefold() in item.label.casefold()]
    return s.AccessChoicePage(
        items=slice_page(filtered, query.page, query.page_size),
        total=len(filtered),
        page=query.page,
        page_size=query.page_size,
    )

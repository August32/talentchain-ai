"""Durable whole-unit scope barriers; caller must release prior read locks.

prepare(...) -> journal ID, committing only plan + blocked epochs in MySQL.
apply(...) -> None, PG receipt/effects commit first, then MySQL source + unblock.
fault(stage) may be sync or async at the four documented commit boundaries.

Factories must select the same verified space on every call. All competing scope
writers/provisioners must use the epoch barrier; this is not distributed XA.
The internal AnalyticsEvent receipt has status 'recorded', never queue-ready.
It must be retained with the journal and ignored by business event dispatchers.
"""

import hashlib
import inspect as python_inspect
import json
import re
from datetime import UTC, date, datetime
from decimal import Decimal

from pydantic import ValidationError
from sqlalchemy import Date, DateTime, Numeric, inspect, select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AccessScopeChange, AuthEpoch, Role, UserRoleBinding
from app.models.mysql_models import Department, Position, User
from app.models.pgsql_models import TalentArchive
from app.models.records import utc_now
from app.models.talent_history import AnalyticsEvent, Project, ProjectMember
from app.schemas.modules import PositionUpdateRequest
from app.schemas.standard import MAX_ID
from app.services.access.engine import AccessService, ObjectRef

SOURCES = {"department": Department, "position": Position, "project_member": ProjectMember}
FORMAT = "scope-change-v1"


def fail(code=ErrorCode.VERSION_CONFLICT):
    raise AppException(code)


def encoded(value):
    if isinstance(value, datetime):
        return (
            value.replace(tzinfo=UTC).isoformat()
            if value.tzinfo is None
            else value.astimezone(UTC).isoformat()
        )
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    return value


def snapshot(row):
    # Pin full sources except talent organizational fields + row_version and
    # member free text. No private talent body is copied into the MySQL plan.
    columns = inspect(type(row)).columns
    if isinstance(row, TalentArchive):
        keys = {"id", "row_version", "user_id", "dept_id", "dept_name", "job_id", "job_name", "deleted_at"}
        columns = [c for c in columns if c.key in keys]
    elif isinstance(row, ProjectMember):
        columns = [c for c in columns if c.key != "responsibility"]
    return json.loads(json.dumps({c.key: encoded(getattr(row, c.key)) for c in columns}, allow_nan=False))


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()


def valid_id(value):
    if type(value) is not int or not 1 <= value <= MAX_ID:
        fail(ErrorCode.INVALID_PARAMS)


def normalize(resource, changes):
    if resource not in SOURCES or not isinstance(changes, dict) or not changes:
        fail(ErrorCode.INVALID_PARAMS)
    data = dict(changes)
    if resource == "department":
        if set(data) - {"parent_id", "dept_name", "sort_order"}:
            fail(ErrorCode.INVALID_PARAMS)
        if "sort_order" in data and (
            type(data["sort_order"]) is not int or abs(data["sort_order"]) > 2**31 - 1
        ):
            fail(ErrorCode.INVALID_PARAMS)
        if "parent_id" in data and data["parent_id"] is not None:
            valid_id(data["parent_id"])
        if "dept_name" in data:
            if (
                not isinstance(data["dept_name"], str)
                or not data["dept_name"].strip()
                or len(data["dept_name"]) > 128
            ):
                fail(ErrorCode.INVALID_PARAMS)
            data["dept_name"] = data["dept_name"].strip()
    elif resource == "position":
        if set(data) - set(PositionUpdateRequest.model_fields) or any(v is None for v in data.values()):
            fail(ErrorCode.INVALID_PARAMS)
        if "dept_id" in data:
            valid_id(data["dept_id"])
        if "target_headcount" in data and type(data["target_headcount"]) is not int:
            fail(ErrorCode.INVALID_PARAMS)
        if "min_work_years" in data and (type(data["min_work_years"]) not in (float, int)):
            fail(ErrorCode.INVALID_PARAMS)
        for key, limit in (("job_name", 128), ("jd_raw_text", None)):
            if key in data and (
                not isinstance(data[key], str)
                or not data[key].strip()
                or (limit is not None and len(data[key]) > limit)
            ):
                fail(ErrorCode.INVALID_PARAMS)
        try:
            data = PositionUpdateRequest.model_validate(data).model_dump(mode="json", exclude_unset=True)
            if "min_work_years" in data:
                # Persisted numeric has one decimal place; don't accept a plan
                # whose exact after-image cannot be represented by the model.
                years = Decimal(str(data["min_work_years"]))
                if (
                    not years.is_finite()
                    or years < 0
                    or years > Decimal("99.9")
                    or years != years.quantize(Decimal("0.1"))
                ):
                    fail(ErrorCode.INVALID_PARAMS)
                data["min_work_years"] = str(years.quantize(Decimal("0.1")))
        except (ValidationError, ValueError):
            fail(ErrorCode.INVALID_PARAMS)
    else:
        if set(data) - {"start_date", "end_date", "retire"}:
            fail(ErrorCode.INVALID_PARAMS)
        if "retire" in data and type(data["retire"]) is not bool:
            fail(ErrorCode.INVALID_PARAMS)
        for key in ("start_date", "end_date"):
            if key in data:
                value = data[key]
                if key == "end_date" and value is None:
                    continue
                if type(value) is date:
                    data[key] = value.isoformat()
                elif isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                    try:
                        data[key] = date.fromisoformat(value).isoformat()
                    except ValueError:
                        fail(ErrorCode.INVALID_PARAMS)
                else:
                    fail(ErrorCode.INVALID_PARAMS)
    try:
        json.dumps(data, allow_nan=False)
    except (ValueError, TypeError):
        fail(ErrorCode.INVALID_PARAMS)
    return data


async def get_source(db, model, object_id):
    row = await db.scalar(
        select(model)
        .where(model.id == object_id)
        .with_for_update()
        .execution_options(include_revoked=True, populate_existing=True)
    )
    if row is None:
        fail(ErrorCode.NOT_FOUND)
    return row


async def epochs(db):
    return (
        await db.scalars(
            select(AuthEpoch)
            .order_by(AuthEpoch.user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()


async def check_users(db, rows):
    all_users = set((await db.scalars(select(User.id))).all())
    users = (await db.scalars(select(User.id).where(User.deleted_at.is_(None)).order_by(User.id))).all()
    if (
        not users
        or not set(users) <= {r.user_id for r in rows}
        or not {r.user_id for r in rows} <= all_users
    ):
        fail(ErrorCode.FORBIDDEN)
    # Include all initialized epochs, also previously deleted accounts, so no
    # initialized subject can escape the conservative whole-unit barrier.
    return [r.user_id for r in rows]


async def reauthorize(db, pg, identity, space, rows, old):
    actor_epoch = next((r for r in rows if r.user_id == identity.user_id), None)
    if actor_epoch is None or type(identity.auth_epoch) is not int:
        fail(ErrorCode.FORBIDDEN)
    service = AccessService(db, pg, identity, space)
    if old is not None and actor_epoch.blocked_by == old.id:
        # Replay of the exact accepted intent is the sole exception to the
        # barrier's login guard. Recheck current live roles/rules without clearing
        # blocked_by, and accept only the original token generation + one bump.
        original = old.payload.get("actor_epoch")
        if identity.auth_epoch != original or actor_epoch.epoch != original + 1:
            fail(ErrorCode.FORBIDDEN)
        user = await db.get(User, identity.user_id, with_for_update=True, populate_existing=True)
        if not user or user.deleted_at or not user.is_active:
            fail(ErrorCode.FORBIDDEN)
        service.user = user
        links = (
            await db.execute(
                select(Role, UserRoleBinding)
                .join(UserRoleBinding, UserRoleBinding.role_id == Role.id)
                .where(
                    Role.status == "active",
                    Role.deleted_at.is_(None),
                    UserRoleBinding.user_id == user.id,
                    UserRoleBinding.deleted_at.is_(None),
                )
                .execution_options(populate_existing=True)
            )
        ).all()
        service.roles = {r.id: r for r, _ in links}
        service.bindings = {r.id: b for r, b in links}
        if not links:
            fail(ErrorCode.FORBIDDEN)
    else:
        await service.refresh()
    await service.authorize("access_governance", "manage", ObjectRef())


async def references(db, pg, resource, source, after):
    if resource == "department":
        parents = dict(
            (
                await db.execute(
                    select(Department.id, Department.parent_id)
                    .where(Department.deleted_at.is_(None))
                    .with_for_update()
                )
            ).all()
        )
        current, visited = after["parent_id"], {source.id}
        while current is not None:
            if current not in parents or current in visited:
                fail(ErrorCode.INVALID_PARAMS)
            visited.add(current)
            current = parents[current]
    elif resource == "position":
        dept = await get_source(db, Department, after["dept_id"])
        if dept.deleted_at:
            fail(ErrorCode.INVALID_PARAMS)
        return snapshot(dept)
    else:
        project = await get_source(pg, Project, source.project_id)
        talent = await get_source(pg, TalentArchive, source.talent_id)
        if project.deleted_at or talent.deleted_at:
            fail(ErrorCode.INVALID_PARAMS)
        if after["end_date"] is not None and after["start_date"] >= after["end_date"]:
            fail(ErrorCode.INVALID_PARAMS)
    return None


async def impacted(pg, resource, source):
    if resource == "project_member":
        return []
    condition = (
        TalentArchive.dept_id == source.id
        if resource == "department"
        else TalentArchive.job_id == source.id
    )
    return (
        await pg.scalars(
            select(TalentArchive)
            .where(condition, TalentArchive.deleted_at.is_(None))
            .order_by(TalentArchive.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).all()


async def prepare(
    mysql_factory,
    pg_factory,
    identity,
    space,
    resource_type,
    object_id,
    changes,
    expected_version,
    change_key,
) -> int:
    """Accept once, block whole unit, commit before any business source changes.

    change_key is a space/actor-bound opaque intent (1..64 printable ASCII).
    Same key with different source/version/changes/space conflicts. A pending
    exact replay must reauthorize under its own barrier; other barriers refuse.
    """
    valid_id(object_id)
    valid_id(expected_version)
    valid_id(identity.user_id)
    if not isinstance(space, str) or not space or len(space) > 128:
        fail(ErrorCode.INVALID_PARAMS)
    if not isinstance(change_key, str) or not re.fullmatch(r"[!-~]{1,64}", change_key):
        fail(ErrorCode.INVALID_PARAMS)
    data = normalize(resource_type, changes)
    request = dict(
        space=space,
        actor_id=identity.user_id,
        resource=resource_type,
        object_id=object_id,
        version=expected_version,
        changes=data,
    )
    stamp = digest(request)
    async with mysql_factory() as db, pg_factory() as pg:
        await db.scalars(select(Role).order_by(Role.id).with_for_update())
        rows = await epochs(db)
        affected = await check_users(db, rows)
        old = await db.scalar(
            select(AccessScopeChange)
            .where(AccessScopeChange.change_key == change_key)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if any(r.blocked_by is not None and (old is None or r.blocked_by != old.id) for r in rows):
            fail(ErrorCode.FORBIDDEN)
        if old and old.actor_id != identity.user_id:
            fail(ErrorCode.FORBIDDEN)
        await reauthorize(db, pg, identity, space, rows, old)
        if old:
            if old.payload.get("request_digest") != stamp:
                fail()
            if old.status not in {"pending", "applied"}:
                fail()
            return old.id
        if any(r.blocked_by is not None for r in rows):
            fail(ErrorCode.FORBIDDEN)
        model = SOURCES[resource_type]
        source_db = pg if resource_type == "project_member" else db
        source = await get_source(source_db, model, object_id)
        if source.deleted_at or source.row_version != expected_version:
            fail()
        before = snapshot(source)
        after = {**before, **{k: v for k, v in data.items() if k != "retire"}}
        if data.get("retire"):
            after["deleted_at"] = encoded(utc_now())
        after["row_version"] = expected_version + 1
        dept = await references(db, pg, resource_type, source, after)
        pg_plan = []
        for talent in await impacted(pg, resource_type, source):
            prior = snapshot(talent)
            desired = dict(prior)
            if resource_type == "department":
                desired["dept_name"] = after["dept_name"]
            else:
                desired.update(
                    dept_id=after["dept_id"], dept_name=dept["dept_name"], job_name=after["job_name"]
                )
            desired["row_version"] += 1
            pg_plan.append({"before": prior, "after": desired})
        if resource_type == "project_member":
            pg_plan = [{"before": before, "after": after}]
        payload = dict(
            format=FORMAT,
            request=request,
            request_digest=stamp,
            actor_epoch=identity.auth_epoch,
            source_before=before,
            source_after=after,
            department=dept,
            pg_rows=pg_plan,
            epochs={str(r.user_id): r.epoch + 1 for r in rows},
        )
        payload["plan_digest"] = digest(payload)
        journal = AccessScopeChange(
            change_key=change_key,
            actor_id=identity.user_id,
            resource_type=resource_type,
            object_id=object_id,
            status="pending",
            payload=payload,
            affected_users=affected,
            error_type=None,
        )
        db.add(journal)
        await db.flush()
        for row in rows:
            row.epoch += 1
            row.blocked_by = journal.id
        await db.commit()
        return journal.id


def assign(row, before, after):
    for field in before:
        if field in {"id", "created_at", "updated_at"} or before[field] == after[field]:
            continue
        value = after[field]
        kind = inspect(type(row)).columns[field].type
        if isinstance(kind, Numeric):
            value = Decimal(value)
        elif value is not None and isinstance(kind, DateTime):
            value = datetime.fromisoformat(value)
        elif value is not None and isinstance(kind, Date):
            value = date.fromisoformat(value)
        setattr(row, field, value)


def same(row, expected):
    # DB-generated update timestamps differ between backends. Every other
    # column and explicit row_version must match the exact accepted image.
    live = snapshot(row)
    return {k: v for k, v in live.items() if k != "updated_at"} == {
        k: v for k, v in expected.items() if k != "updated_at"
    }


async def checkpoint(fault, stage):
    if fault:
        result = fault(stage)
        if python_inspect.isawaitable(result):
            await result


async def apply(mysql_factory, pg_factory, change_id, *, fault=None):
    """Recover an accepted plan. Never unblock on error or bypass a source conflict.

    Uses only persistent plan identity; external callers must not expose this as
    an unauthenticated arbitrary-plan endpoint. PG receipt proves this plan's
    commit, including a zero-row snapshot refresh. Duplicate apply is a no-op.
    """
    valid_id(change_id)
    try:
        async with mysql_factory() as db, pg_factory() as pg:
            # Same lock order as prepare: all epochs, then journal, then sources.
            rows = await epochs(db)
            journal = await db.get(
                AccessScopeChange, change_id, with_for_update=True, populate_existing=True
            )
            if not journal:
                fail(ErrorCode.NOT_FOUND)
            if journal.status == "applied":
                return
            plan = journal.payload
            if journal.status != "pending" or plan.get("format") != FORMAT:
                fail()
            if digest({k: v for k, v in plan.items() if k != "plan_digest"}) != plan.get("plan_digest"):
                fail()
            request = plan["request"]
            if (request["resource"], request["object_id"], request["actor_id"]) != (
                journal.resource_type,
                journal.object_id,
                journal.actor_id,
            ) or digest(request) != plan["request_digest"]:
                fail()
            if await check_users(db, rows) != journal.affected_users or any(
                r.blocked_by != journal.id or r.epoch != plan["epochs"].get(str(r.user_id)) for r in rows
            ):
                fail()
            resource = journal.resource_type
            if resource not in SOURCES:
                fail()
            source_db = pg if resource == "project_member" else db
            source = await get_source(source_db, SOURCES[resource], journal.object_id)
            if resource != "project_member" and not same(source, plan["source_before"]):
                fail()
            # Validate target existence/cycles again before either commit.
            dept = await references(db, pg, resource, source, plan["source_after"])
            if dept != plan["department"]:
                fail()
            event_key = "access-scope:" + digest([request["space"], journal.change_key])
            marker = await pg.scalar(
                select(AnalyticsEvent)
                .where(AnalyticsEvent.event_key == event_key)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if marker and (
                marker.action != "access_scope_change"
                or marker.object_type != resource
                or marker.source_version != 1
                or marker.object_id != journal.id
                or marker.payload_ref != plan["plan_digest"]
                or marker.status != "recorded"
            ):
                fail()
            targets = [source] if resource == "project_member" else await impacted(pg, resource, source)
            if [t.id for t in targets] != [p["before"]["id"] for p in plan["pg_rows"]]:
                fail()
            for row, item in zip(targets, plan["pg_rows"], strict=True):
                if not same(row, item["after"] if marker else item["before"]):
                    fail()
                if not marker:
                    assign(row, item["before"], item["after"])
            if not marker:
                pg.add(
                    AnalyticsEvent(
                        event_key=event_key,
                        action="access_scope_change",
                        object_type=resource,
                        object_id=journal.id,
                        source_version=1,
                        payload_ref=plan["plan_digest"],
                        status="recorded",
                    )
                )
                await pg.flush()
                await checkpoint(fault, "before_pg_commit")
                await pg.commit()
                await checkpoint(fault, "after_pg_commit")
                # Repin committed PG after-images through MySQL completion.
                if resource == "project_member":
                    targets = [await get_source(pg, ProjectMember, journal.object_id)]
                else:
                    targets = await impacted(pg, resource, source)
                if [t.id for t in targets] != [p["after"]["id"] for p in plan["pg_rows"]] or any(
                    not same(row, item["after"]) for row, item in zip(targets, plan["pg_rows"], strict=True)
                ):
                    fail()
                if await references(db, pg, resource, source, plan["source_after"]) != plan["department"]:
                    fail()
            if resource != "project_member":
                assign(source, plan["source_before"], plan["source_after"])
            journal.status, journal.error_type = "applied", None
            for row in rows:
                row.epoch += 1
                row.blocked_by = None
            await db.flush()
            await checkpoint(fault, "before_mysql_commit")
            await db.commit()
            await checkpoint(fault, "after_mysql_commit")
    except Exception as exc:
        # Don't retain exception messages, SQL, source text or credential details.
        # A post-commit hook failure must never reblock a completed plan.
        async with mysql_factory() as db:
            journal = await db.get(
                AccessScopeChange, change_id, with_for_update=True, populate_existing=True
            )
            if journal and journal.status == "pending":
                journal.error_type = type(exc).__name__[:64]
                await db.commit()
        raise

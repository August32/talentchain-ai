"""Dual SQLite fault/replay tests; not real MySQL/PG concurrency acceptance."""

from datetime import date
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import AccessScopeChange, AuthEpoch, Role, RoleRule, UserRoleBinding
from app.models.mysql_models import Department, Position
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import AnalyticsEvent, Project, ProjectMember
from app.services.access.engine import current_login_epoch
from app.services.access.epochs import require_epoch
from app.services.access.scope_changes import apply, prepare


@pytest_asyncio.fixture
async def scope_world(world):
    async with world.mysql() as db:
        role = Role(code="scope_manager", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=1, role_id=role.id, scope_type="all"))
        db.add(
            RoleRule(
                role_id=role.id,
                resource="access_governance",
                action="manage",
                effect="allow",
                scope_type="all",
            )
        )
        await db.commit()
        rid = role.id
    token = create_access_token(
        user_id=1,
        username="admin1",
        display_name="admin",
        role_code="admin",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    return SimpleNamespace(world=world, identity=decode_access_token(token), role_id=rid)


async def accept(w, resource="department", object_id=1, changes=None, version=1, key="scope-change"):
    return await prepare(
        w.world.mysql,
        w.world.pg,
        w.identity,
        "test-space",
        resource,
        object_id,
        changes or {"dept_name": "新研发部"},
        version,
        key,
    )


async def assert_blocked(w, cid):
    async with w.world.mysql() as db:
        rows = (await db.scalars(select(AuthEpoch))).all()
        assert len(rows) == 5 and all(row.blocked_by == cid and row.epoch == 2 for row in rows)
        for uid in range(1, 6):
            with pytest.raises(AppException):
                await current_login_epoch(db, uid)
            with pytest.raises(AppException):
                await require_epoch(db, uid, 1)
        change = await db.get(AccessScopeChange, cid)
        assert change.status == "pending"


async def test_department_two_phase_barrier_and_exact_replay(scope_world):
    w = scope_world
    cid = await accept(w)
    await assert_blocked(w, cid)
    async with w.world.mysql() as db, w.world.pg() as pg:
        assert (await db.get(Department, 1)).dept_name == "研发部"
        assert (await pg.get(TalentArchive, 1)).dept_name == "研发部"
        journal = await db.get(AccessScopeChange, cid)
        assert "phone" not in str(journal.payload)
    assert await accept(w) == cid  # Exact pending replay reauthorizes without clearing barrier.
    with pytest.raises(AppException) as changed:
        await accept(w, changes={"dept_name": "不同"})
    assert changed.value.code == 40902
    with pytest.raises(AppException):
        await accept(w, key="competing")
    await apply(w.world.mysql, w.world.pg, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    async with w.world.mysql() as db, w.world.pg() as pg:
        dept = await db.get(Department, 1)
        talent = await pg.get(TalentArchive, 1)
        assert (dept.dept_name, dept.row_version) == ("新研发部", 2)
        assert (talent.dept_name, talent.row_version) == ("新研发部", 2)
        assert await pg.scalar(select(func.count()).select_from(AnalyticsEvent)) == 1
        assert (await db.get(AccessScopeChange, cid)).status == "applied"
        rows = (await db.scalars(select(AuthEpoch))).all()
        assert all(row.blocked_by is None and row.epoch == 3 for row in rows)
        with pytest.raises(AppException):
            await require_epoch(db, 1, 1)
        assert await current_login_epoch(db, 1) == 3
    fresh = w.identity.model_copy(update={"auth_epoch": 3})
    assert (
        await prepare(
            w.world.mysql,
            w.world.pg,
            fresh,
            "test-space",
            "department",
            1,
            {"dept_name": "新研发部"},
            1,
            "scope-change",
        )
        == cid
    )


@pytest.mark.parametrize(
    "stage", ["before_pg_commit", "after_pg_commit", "before_mysql_commit", "after_mysql_commit"]
)
async def test_commit_boundary_failure_and_recovery(scope_world, stage):
    w = scope_world
    cid = await accept(w)

    async def fault(point):
        if point == stage:
            raise OSError("private source text must not enter error_type")

    with pytest.raises(OSError):
        await apply(w.world.mysql, w.world.pg, cid, fault=fault)
    async with w.world.mysql() as db, w.world.pg() as pg:
        journal = await db.get(AccessScopeChange, cid)
        assert journal.error_type == (None if stage == "after_mysql_commit" else "OSError")
        assert (await db.get(Department, 1)).row_version == (2 if stage == "after_mysql_commit" else 1)
        assert (await pg.get(TalentArchive, 1)).row_version == (1 if stage == "before_pg_commit" else 2)
    if stage != "after_mysql_commit":
        await assert_blocked(w, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    async with w.world.mysql() as db, w.world.pg() as pg:
        assert (await db.get(Department, 1)).row_version == 2
        assert (await pg.get(TalentArchive, 1)).row_version == 2
        assert (await db.get(AccessScopeChange, cid)).error_type is None


async def test_position_move_updates_talent_department_and_job_snapshot(scope_world):
    w = scope_world
    cid = await accept(w, "position", 1, {"dept_id": 2, "job_name": "新岗位", "target_headcount": 4})
    await apply(w.world.mysql, w.world.pg, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    async with w.world.mysql() as db, w.world.pg() as pg:
        job = await db.get(Position, 1)
        assert (job.dept_id, job.job_name, job.target_headcount, job.row_version) == (2, "新岗位", 4, 2)
        talents = (await pg.scalars(select(TalentArchive).where(TalentArchive.job_id == 1))).all()
        assert len(talents) == 3
        assert all(
            (t.dept_id, t.dept_name, t.job_name, t.row_version) == (2, "人事部", "新岗位", 2)
            for t in talents
        )


@pytest.mark.parametrize("changes", [{"retire": True}, {"end_date": "2026-01-02"}])
async def test_project_member_removal_recovery(scope_world, changes):
    w = scope_world
    async with w.world.pg() as pg:
        pg.add(Project(id=71, code="P71", name="测试项目"))
        await pg.flush()
        member = ProjectMember(
            project_id=71, talent_id=1, responsibility="测试", start_date=date(2026, 1, 1), end_date=None
        )
        pg.add(member)
        await pg.commit()
        mid = member.id
    cid = await accept(w, "project_member", mid, changes)

    def fault(point):
        if point == "after_pg_commit":
            raise RuntimeError("stopped")

    with pytest.raises(RuntimeError):
        await apply(w.world.mysql, w.world.pg, cid, fault=fault)
    await assert_blocked(w, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    async with w.world.pg() as pg:
        row = await pg.scalar(
            select(ProjectMember).where(ProjectMember.id == mid).execution_options(include_revoked=True)
        )
        assert row.row_version == 2
        assert bool(row.deleted_at) == bool(changes.get("retire"))
        if "end_date" in changes:
            assert row.end_date == date(2026, 1, 2)


@pytest.mark.parametrize(
    "resource,changes",
    [
        ("department", {"parent_id": 1}),
        ("department", {"parent_id": 999}),
        ("department", {"dept_name": ""}),
        ("department", {"sort_order": True}),
        ("department", {"sort_order": 2**31}),
        ("position", {"dept_id": 999}),
        ("position", {"job_name": None}),
        ("position", {"target_headcount": True}),
        ("position", {"min_work_years": 1.23}),
        ("project", {"status": "disabled"}),
        ("project_member", {"retire": "true"}),
    ],
)
async def test_invalid_plan_never_creates_barrier(scope_world, resource, changes):
    w = scope_world
    with pytest.raises(AppException):
        await accept(w, resource, 1, changes)
    async with w.world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(AccessScopeChange)) == 0
        assert all(
            r.blocked_by is None and r.epoch == 1 for r in (await db.scalars(select(AuthEpoch))).all()
        )


@pytest.mark.parametrize("mode", ["missing_epoch", "scope", "deny", "stale", "missing_binding", "version"])
async def test_prepare_fails_closed_before_barrier(scope_world, mode):
    w = scope_world
    async with w.world.mysql() as db:
        if mode == "missing_epoch":
            row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
            await db.delete(row)
        elif mode == "scope":
            (
                await db.scalar(select(UserRoleBinding).where(UserRoleBinding.role_id == w.role_id))
            ).scope_type = "dept"
        elif mode == "deny":
            db.add(
                RoleRule(
                    role_id=w.role_id,
                    resource="access_governance",
                    action="manage",
                    effect="deny",
                    scope_type="all",
                )
            )
        elif mode == "missing_binding":
            (
                await db.scalar(select(UserRoleBinding).where(UserRoleBinding.role_id == w.role_id))
            ).deleted_at = date(2026, 1, 1)
        await db.commit()
    if mode == "stale":
        w.identity = w.identity.model_copy(update={"auth_epoch": 99})
    with pytest.raises(AppException):
        await accept(w, version=99 if mode == "version" else 1)
    async with w.world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(AccessScopeChange)) == 0


@pytest.mark.parametrize("side", ["mysql_source", "pg_source", "target_department", "pg_after_commit"])
async def test_unexpected_content_version_or_target_change_retains_barrier(scope_world, side):
    w = scope_world
    cid = await accept(w, "position", 1, {"dept_id": 2})
    if side == "pg_after_commit":

        def fault(point):
            if point == "after_pg_commit":
                raise OSError()

        with pytest.raises(OSError):
            await apply(w.world.mysql, w.world.pg, cid, fault=fault)
    async with w.world.mysql() as db, w.world.pg() as pg:
        if side == "mysql_source":
            (await db.get(Position, 1)).job_name = "unexpected"
        elif side == "target_department":
            (await db.get(Department, 2)).dept_name = "unexpected"
        else:
            (await pg.get(TalentArchive, 1)).job_name = "unexpected"
        await pg.commit()
        await db.commit()
    with pytest.raises(AppException) as conflict:
        await apply(w.world.mysql, w.world.pg, cid)
    assert conflict.value.code == 40902
    await assert_blocked(w, cid)


async def test_pending_replay_reauthorizes_and_does_not_reblock_new_users(scope_world):
    w = scope_world
    cid = await accept(w)
    async with w.world.mysql() as db:
        row = await db.scalar(select(RoleRule).where(RoleRule.role_id == w.role_id))
        row.deleted_at = date(2026, 1, 1)
        await db.commit()
    with pytest.raises(AppException):
        await accept(w)
    await assert_blocked(w, cid)


async def test_pg_commit_gap_rechecks_after_image_before_unblocking(scope_world):
    w = scope_world
    cid = await accept(w)

    async def fault(point):
        if point == "after_pg_commit":
            async with w.world.pg() as pg:
                (await pg.get(TalentArchive, 1)).dept_name = "unexpected after commit"
                await pg.commit()

    with pytest.raises(AppException):
        await apply(w.world.mysql, w.world.pg, cid, fault=fault)
    await assert_blocked(w, cid)


async def test_matching_after_image_without_own_receipt_is_a_conflict(scope_world):
    w = scope_world
    cid = await accept(w)
    async with w.world.pg() as pg:
        for tid in (1, 3):
            (await pg.get(TalentArchive, tid)).dept_name = "新研发部"
        await pg.commit()
    with pytest.raises(AppException):
        await apply(w.world.mysql, w.world.pg, cid)
    await assert_blocked(w, cid)


async def test_pending_barrier_rejects_new_epoch_set_and_missing_receipt(scope_world):
    w = scope_world
    cid = await accept(w)

    def fault(point):
        if point == "after_pg_commit":
            raise OSError()

    with pytest.raises(OSError):
        await apply(w.world.mysql, w.world.pg, cid, fault=fault)
    async with w.world.pg() as pg:
        marker = await pg.scalar(select(AnalyticsEvent))
        await pg.delete(marker)
        await pg.commit()
    with pytest.raises(AppException):
        await apply(w.world.mysql, w.world.pg, cid)
    await assert_blocked(w, cid)


async def test_department_tree_move_changes_only_accepted_source_once(scope_world):
    w = scope_world
    cid = await accept(w, changes={"parent_id": 2})
    await apply(w.world.mysql, w.world.pg, cid)
    await apply(w.world.mysql, w.world.pg, cid)
    async with w.world.mysql() as db:
        row = await db.get(Department, 1)
        assert row.parent_id == 2 and row.row_version == 2


async def test_existing_department_route_uses_journal_and_invalidates_old_logins(scope_world):
    w = scope_world.world
    w.app.state.access_policy_ready = True
    w.app.state.access_space_key = "test-space"
    response = await w.request("PUT", "/departments/1", role="admin", json={"dept_name": "治理研发部"})
    assert response.status_code == 200, response.text
    assert response.json()["data"]["dept_name"] == "治理研发部"
    assert (await w.request("GET", "/auth/me", role="employee")).status_code == 403
    async with w.mysql() as db, w.pg() as pg:
        rows = (await db.scalars(select(AuthEpoch))).all()
        assert all(row.epoch == 3 and row.blocked_by is None for row in rows)
        record = await db.scalar(select(AccessScopeChange))
        assert record.status == "applied"
        assert (await pg.get(TalentArchive, 1)).dept_name == "治理研发部"


async def test_pending_scope_change_blocks_account_creation(scope_world):
    from app.models.mysql_models import User
    from app.services.access.provision import insert_accounts

    w = scope_world
    async with w.world.mysql() as db:
        db.add(Role(code="employee", is_preset=True, status="active"))
        await db.commit()
    await accept(w)
    async with w.world.mysql() as db:
        with pytest.raises(AppException) as error:
            await insert_accounts(
                db,
                [
                    User(
                        username="new_during_change",
                        display_name="test",
                        role_code="employee",
                        data_scope="self",
                        password_hash="disabled",
                    )
                ],
            )
        assert error.value.code == 40902
    async with w.world.mysql() as db:
        assert await db.scalar(select(User.id).where(User.username == "new_during_change")) is None

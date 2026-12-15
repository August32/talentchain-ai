from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.core.exceptions import AppException
from app.models.governance import AccessGrant, AuthEpoch
from app.schemas.standard import Scope
from app.services.access.epochs import advance_epoch, require_epoch
from app.services.access.policy import combine_effects, grant_window_active, scope_matches


def matches(scope, **overrides):
    values = dict(
        user_id=3,
        user_dept_id=1,
        owner_user_id=3,
        object_dept_id=2,
        department_parents={1: None, 2: 1, 4: None},
    )
    return scope_matches(scope, **(values | overrides))


@pytest.mark.parametrize(
    "scope,expected",
    [(Scope.SELF, True), (Scope.DEPT, False), (Scope.DEPT_TREE, True),
     (Scope.SELECTED_DEPTS, False), (Scope.PROJECT, False), (Scope.ALL, True)],
)
def test_six_scopes_have_no_implicit_targets(scope, expected):
    assert matches(scope) is expected


def test_dept_transfer_and_cross_department_remove_access():
    assert matches(Scope.DEPT, object_dept_id=1)
    assert not matches(Scope.DEPT, object_dept_id=1, user_dept_id=4)
    assert not matches(Scope.DEPT_TREE, object_dept_id=4)
    assert not matches(Scope.SELF, owner_user_id=None)
    assert not matches(Scope.DEPT, user_dept_id=None, object_dept_id=None)
    assert matches(Scope.SELECTED_DEPTS, selected_department_ids={2})
    assert not matches(Scope.SELECTED_DEPTS, selected_department_ids={4})


@pytest.mark.parametrize("parents", [{1: 2, 2: 1}, {2: 1}, {1: 99, 2: 1}])
def test_incomplete_or_cyclic_tree_never_grants(parents):
    assert not matches(Scope.DEPT_TREE, department_parents=parents)


def test_project_requires_both_live_members_and_same_rule_targets():
    values = dict(allowed_project_ids={7}, user_project_ids={7}, object_project_ids={7, 8})
    assert matches(Scope.PROJECT, **values)
    assert not matches(Scope.PROJECT, **(values | {"user_project_ids": set()}))
    assert not matches(Scope.PROJECT, **(values | {"object_project_ids": {8}}))
    assert not matches(Scope.PROJECT, **(values | {"allowed_project_ids": {9}}))


@pytest.mark.parametrize(
    "effects,expected", [(set(), False), ({"allow"}, True), ({"deny"}, False),
                         ({"allow", "deny"}, False), ({"allow", "unknown"}, False)],
)
def test_explicit_deny_and_unknown_effect_win(effects, expected):
    assert combine_effects(effects) is expected


def test_read_scope_does_not_grant_export_scope():
    # Each operation resolves its own matching rules; an unrelated broad read
    # grant must never widen the export rule's departmental scope.
    read = matches(Scope.ALL)
    export = matches(Scope.DEPT)
    assert combine_effects({"allow"} if read else set())
    assert not combine_effects({"allow"} if export else set())


def grant(**overrides):
    return AccessGrant(**(dict(
        applicant_id=1, approver_id=2, purpose="核查履历", status="approved",
        starts_at=datetime(2026, 12, 14, 8, tzinfo=UTC),
        expires_at=datetime(2026, 12, 14, 9, tzinfo=UTC), revoked_at=None,
        scope_snapshot={},
    ) | overrides))


@pytest.mark.parametrize("minutes,expected", [(-1, False), (0, True), (59, True), (60, False)])
def test_grant_time_boundaries(minutes, expected):
    now = datetime(2026, 12, 14, 8, tzinfo=UTC) + timedelta(minutes=minutes)
    assert grant_window_active(grant(), user_id=1, purpose="核查履历", now=now) is expected


@pytest.mark.parametrize("change", [
    {"status": "pending"}, {"status": "rejected"}, {"approver_id": None},
    {"approver_id": 1}, {"revoked_at": datetime(2026, 12, 14, 8, tzinfo=UTC)},
])
def test_grant_must_be_approved_by_another_person_and_not_revoked(change):
    assert not grant_window_active(
        grant(**change), user_id=1, purpose="核查履历", now=datetime(2026, 12, 14, 8, tzinfo=UTC)
    )


def test_window_checks_identity_purpose_and_utc_storage():
    row = grant(starts_at=datetime(2026, 12, 14, 8), expires_at=datetime(2026, 12, 14, 9))
    now = datetime(2026, 12, 14, 8, tzinfo=UTC)
    assert grant_window_active(row, user_id=1, purpose="核查履历", now=now)
    assert not grant_window_active(row, user_id=2, purpose="核查履历", now=now)
    assert not grant_window_active(row, user_id=1, purpose="其他用途", now=now)
    with pytest.raises(ValueError):
        grant_window_active(row, user_id=1, purpose="核查履历", now=now.replace(tzinfo=None))


async def test_epoch_missing_backfill_old_token_cache_and_transaction_rollback(uninitialized_world):
    world = uninitialized_world
    async with world.mysql() as db:
        # A missing epoch is not interpreted as a universal epoch-1 grant.
        with pytest.raises(AppException):
            await require_epoch(db, 3, 1)
        with pytest.raises(AppException):
            await advance_epoch(db, 3)
        db.add(AuthEpoch(user_id=3, epoch=1))
        await db.commit()
        assert await require_epoch(db, 3, 1) == 1
        for invalid in (None, True, 0, -1, 2):
            with pytest.raises(AppException):
                await require_epoch(db, 3, invalid)
        assert await advance_epoch(db, 3) == 2
        await db.rollback()
        assert await require_epoch(db, 3, 1) == 1
        assert await advance_epoch(db, 3) == 2
        await db.commit()
    async with world.mysql() as fresh:
        # A cached decision or token tagged 1 is rejected on a fresh storage read.
        with pytest.raises(AppException) as stale:
            await require_epoch(fresh, 3, 1)
        assert stale.value.code == 40301
        assert await require_epoch(fresh, 3, 2) == 2
        assert await fresh.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == 3)) == 2

"""Offline operations authorization; SQLite does not establish MySQL lock semantics."""

import json

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.core.exceptions import AppException
from app.models.governance import AuthEpoch, ControlEvent, Role, RoleRule, RuleTarget, Task, UserRoleBinding
from app.models.mysql_models import User
from app.models.records import utc_now
from app.services.tasks import ledger as l
from app.workers.tasks import schedule


@pytest_asyncio.fixture
async def operator(world):
    # Existing world supplies accounts/epochs; this test explicitly provisions
    # the current operations policy instead of relying on admin/all fallback.
    async with world.mysql() as db:
        role = Role(code="task_operator", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=1, role_id=role.id, scope_type="all"))
        allow = RoleRule(
            role_id=role.id, resource="operations", action="manage", effect="allow", scope_type="all"
        )
        db.add(allow)
        await db.commit()
        ids = role.id, allow.id
    return world, ids


async def test_current_policy_can_plan_claim_and_execute(operator):
    world, _ = operator
    async with world.mysql() as db:
        assert await l.authorized(db, 1, 1)
        task = await l.enqueue(db, 1, "current", "restore_drill", ["one"])
        await db.commit()
        tid = task.id
    calls = []

    async def handler(pg, task, item, key):
        calls.append(item)
        return "verified-result"

    await l.execute(world.mysql, world.pg, tid, "worker", handler)
    async with world.mysql() as db:
        task = await db.get(Task, tid)
        assert task.status == "succeeded" and task.plan["refs"] == ["verified-result"]
    assert calls == ["one"]


@pytest.mark.parametrize("change", ["removed", "deny", "disabled_role", "removed_binding"])
async def test_current_admin_cannot_claim_after_operations_authority_lost(operator, change):
    world, (rid, aid) = operator
    async with world.mysql() as db:
        task = await l.enqueue(db, 1, "before-loss", "backup", ["one"])
        await db.commit()
        tid = task.id
    async with world.mysql() as db:
        if change == "removed":
            (await db.get(RoleRule, aid)).deleted_at = utc_now()
        elif change == "deny":
            db.add(
                RoleRule(
                    role_id=rid, resource="operations", action="manage", effect="deny", scope_type="all"
                )
            )
        elif change == "disabled_role":
            (await db.get(Role, rid)).status = "disabled"
        else:
            row = await db.scalar(select(UserRoleBinding).where(UserRoleBinding.role_id == rid))
            row.deleted_at = utc_now()
        await db.commit()
    async with world.mysql() as db:
        assert not await l.authorized(db, 1, 1)  # Epoch/admin/all deliberately unchanged.
        assert await l.claim(db, tid, "denied-worker") is None
        task = await db.get(Task, tid)
        assert task.status == "failed" and task.error_code == "40301"
        assert task.lease_no == 0 and task.attempts == 0
        with pytest.raises(AppException) as denied:
            await l.enqueue(db, 1, "new-plan", "backup", ["one"])
        assert denied.value.code == 40301


@pytest.mark.parametrize("expected", [None, True, 0, -1, 2])
async def test_stale_or_missing_epoch_cannot_restore(operator, expected):
    world, _ = operator
    async with world.mysql() as db:
        assert not await l.authorized(db, 1, expected)


@pytest.mark.parametrize(
    "rule_scope,binding_scope",
    [
        ("dept", "all"),
        ("self", "all"),
        ("dept_tree", "all"),
        ("selected_depts", "all"),
        ("all", "dept"),
        ("all", "self"),
    ],
)
async def test_whole_unit_operation_never_borrows_actor_department(operator, rule_scope, binding_scope):
    world, (rid, aid) = operator
    async with world.mysql() as db:
        (await db.get(RoleRule, aid)).scope_type = rule_scope
        if rule_scope == "selected_depts":
            db.add(RuleTarget(rule_id=aid, object_type="department", object_id=1))
        row = await db.scalar(select(UserRoleBinding).where(UserRoleBinding.role_id == rid))
        row.scope_type = binding_scope
        await db.commit()
    async with world.mysql() as db:
        assert not await l.authorized(db, 1, 1)


@pytest.mark.parametrize("effect", ["allow", "deny"])
async def test_project_rule_without_pg_is_not_ignored_even_with_global_allow(operator, effect):
    world, (rid, _) = operator
    async with world.mysql() as db:
        rule = RoleRule(
            role_id=rid, resource="operations", action="manage", effect=effect, scope_type="project"
        )
        db.add(rule)
        await db.flush()
        db.add(RuleTarget(rule_id=rule.id, object_type="project", object_id=77))
        await db.commit()
    async with world.mysql() as db:
        assert not await l.authorized(db, 1, 1)


async def test_schedule_disabled_when_current_manage_removed(operator):
    world, (_, aid) = operator
    async with world.mysql() as db:
        db.add(
            ControlEvent(
                event_key="schedule:1",
                action="schedule",
                object_type="backup",
                object_id=1,
                source_version=1,
                payload_ref=json.dumps({"epoch": 1, "retention_days": 7, "interval_hours": 24}),
                status="scheduled",
                next_retry_at=utc_now(),
            )
        )
        (await db.get(RoleRule, aid)).deleted_at = utc_now()
        await db.commit()
        await schedule(db)
        await db.commit()
        row = await db.scalar(select(ControlEvent).where(ControlEvent.event_key == "schedule:1"))
        assert row.status == "disabled"
        assert await db.scalar(select(func.count()).select_from(Task)) == 0


async def test_execution_rechecks_between_claim_and_effect(operator, monkeypatch):
    world, (_, aid) = operator
    async with world.mysql() as db:
        task = await l.enqueue(db, 1, "between-claim-effect", "verify", ["one"])
        await db.commit()
        tid = task.id
    original = l.claim

    async def claim_then_revoke(db, tid, holder):
        lease = await original(db, tid, holder)
        async with world.mysql() as other:
            (await other.get(RoleRule, aid)).deleted_at = utc_now()
            await other.commit()
        return lease

    monkeypatch.setattr(l, "claim", claim_then_revoke)
    calls = []

    async def handler(pg, task, item, key):
        calls.append(item)
        return "forbidden-result"

    await l.execute(world.mysql, world.pg, tid, "worker", handler)
    assert calls == []
    async with world.mysql() as db:
        task = await db.get(Task, tid)
        assert task.status == "failed" and task.error_code == "40301"


async def test_uninitialized_current_roles_have_no_legacy_fallback(world):
    async with world.mysql() as db:
        assert not await l.authorized(db, 1, 1)
        with pytest.raises(AppException) as denied:
            await l.enqueue(db, 1, "missing-policy", "backup", ["one"])
        assert denied.value.code == 40301


@pytest.mark.parametrize("change", ["role", "scope", "inactive", "epoch"])
async def test_existing_admin_all_active_and_epoch_boundaries_remain(operator, change):
    world, _ = operator
    async with world.mysql() as db:
        user = await db.get(User, 1)
        if change == "role":
            user.role_code = "hr"
        elif change == "scope":
            user.data_scope = "dept"
        elif change == "inactive":
            user.is_active = 0
        else:
            row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 1))
            row.epoch = 2
        await db.commit()
    async with world.mysql() as db:
        assert not await l.authorized(db, 1, 1)


async def test_current_authority_can_recover_failed_task_and_stale_task_cannot_claim(operator):
    world, (_, aid) = operator
    async with world.mysql() as db:
        task = await l.enqueue(db, 1, "recover", "verify", ["one"])
        await db.commit()
        tid = task.id
        (await db.get(RoleRule, aid)).deleted_at = utc_now()
        await db.commit()
        assert await l.claim(db, tid, "denied") is None
    async with world.mysql() as db:
        rule = await db.scalar(
            select(RoleRule).where(RoleRule.id == aid).execution_options(include_revoked=True)
        )
        rule.deleted_at = None
        task = await db.get(Task, tid)
        assert await l.authorized(db, task.actor_id, task.auth_epoch)
        # Same precondition used by API retry; no real restore handler is called.
        l.release(task, "queued")
        await db.commit()
        assert await l.claim(db, tid, "renewed") == 1
    async with world.mysql() as db:
        task = await db.get(Task, tid)
        l.release(task, "queued")
        row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 1))
        row.epoch += 1
        await db.commit()
        assert await l.claim(db, tid, "old-task-epoch") is None
        assert (await db.get(Task, tid)).error_code == "40301"

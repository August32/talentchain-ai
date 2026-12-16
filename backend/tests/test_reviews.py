from contextlib import asynccontextmanager

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.core.security import create_access_token, decode_access_token
from app.models.governance import (
    ApprovalStep,
    ApprovalTemplate,
    MaskRule,
    Role,
    RoleRule,
    Task,
    UserRoleBinding,
)
from app.models.mysql_models import HITLApproval, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import ExecutionReceipt
from app.services.access.engine import AccessService
from app.services.context import Context
from app.services.review_service import install
from app.workers.reviews import execute


@pytest_asyncio.fixture
async def rw(world):
    async with world.mysql() as db:
        for code, users in (("admin", [1]), ("hr", [2, 5]), ("reviewer", [3, 4])):
            role = Role(code=code, is_preset=code in ("admin", "hr"), status="active")
            db.add(role)
            await db.flush()
            for uid in users:
                db.add(UserRoleBinding(user_id=uid, role_id=role.id, scope_type="all"))
            actions = [("approval", "read"), ("approval", "approve")]
            if code == "admin":
                actions += [("access_governance", "read"), ("access_governance", "manage")]
            for resource, action in actions:
                db.add(
                    RoleRule(
                        role_id=role.id, resource=resource, action=action, effect="allow", scope_type="all"
                    )
                )
            for field in ("before_snapshot", "after_snapshot"):
                db.add(
                    MaskRule(
                        role_id=role.id,
                        entity="approval",
                        field_name=field,
                        scenario="approval",
                        method="reveal",
                    )
                )
        template = ApprovalTemplate(
            code="level_change",
            version_no=1,
            nodes={
                "nodes": [{"approver_ids": [2], "mode": "all"}, {"approver_ids": [4, 5], "mode": "all"}]
            },
        )
        db.add(template)
        row = HITLApproval(
            initiator_id=3,
            approval_type="level_change",
            thread_id="modern-test",
            target_talent_id=1,
            title="等级调整",
            ai_reason="合成测评建议",
            draft_payload={"talent_id": 1, "new_level": "L3"},
        )
        db.add(row)
        await db.commit()
        approval_id = row.id
    world.app.state.access_space_key = "review-test"
    world.app.state.access_policy_ready = True

    async def token(uid):
        async with world.mysql() as db:
            user = await db.get(User, uid)
            return create_access_token(
                user_id=uid,
                username=user.username,
                display_name=user.display_name,
                role_code=user.role_code,
                dept_id=user.dept_id,
                data_scope=user.data_scope,
                auth_epoch=1,
            )[0]

    @asynccontextmanager
    async def context(uid):
        async with world.mysql() as db, world.pg() as pg:
            ctx = Context(db, pg, decode_access_token(await token(uid)))
            ctx.access = AccessService(db, pg, ctx.user, "review-test")
            await ctx.access.refresh()
            yield ctx

    async with context(3) as ctx:
        row = await ctx.mysql.get(HITLApproval, approval_id)
        await install(ctx, row)
        await ctx.mysql.commit()

    async def request(uid, method, path, **kwargs):
        headers = {"Authorization": "Bearer " + await token(uid), **kwargs.pop("headers", {})}
        return await world.client.request(method, "/api/v1" + path, headers=headers, **kwargs)

    async def decision(uid, action="approve", modified=None, key=None, version=None):
        path = f"/reviews/approvals/{approval_id}"
        current = await request(uid, "GET", path)
        data = current.json()["data"]
        return await request(
            uid,
            "POST",
            path + "/decisions",
            json={"action": action, "review_comment": "已核对合成证据", "modified_payload": modified},
            headers={
                "If-Match": version or f'"{data["row_version"]}"',
                "Idempotency-Key": key or f"{uid}:{action}:{data['row_version']}",
            },
        )

    from types import SimpleNamespace

    return SimpleNamespace(world=world, request=request, decide=decision, id=approval_id, context=context)


async def test_sequence_countersign_and_execution_receipt(rw):
    assert (await rw.decide(4)).status_code == 403
    assert (await rw.decide(3)).status_code == 403
    first = await rw.decide(2)
    assert first.status_code == 200, first.text
    assert first.json()["data"]["task_id"] is None
    assert (await rw.decide(4)).json()["data"]["status"] == "pending"
    last = await rw.decide(5)
    assert last.status_code == 200, last.text
    data = last.json()["data"]
    assert data["status"] == "approved" and data["task_id"]
    async with rw.world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L2"
    await execute(rw.world.mysql, rw.world.pg, data["task_id"])
    await execute(rw.world.mysql, rw.world.pg, data["task_id"])
    async with rw.world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L3"
        assert await db.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
    async with rw.world.mysql() as db:
        assert (await db.get(Task, data["task_id"])).status == "succeeded"


async def test_duplicate_same_intent_and_stale_competition(rw):
    initial = (await rw.request(2, "GET", f"/reviews/approvals/{rw.id}")).json()["data"]
    version = f'"{initial["row_version"]}"'
    one = await rw.decide(2, key="same", version=version)
    two = await rw.decide(2, key="same", version=version)
    assert one.status_code == two.status_code == 200
    assert (await rw.decide(2, key="other", version=version)).status_code == 409


async def test_return_revision_restarts_all_nodes(rw):
    assert (await rw.decide(2, "return")).json()["data"]["status"] == "returned"
    changed = await rw.decide(3, modified={"new_level": "L4"})
    assert changed.status_code == 200, changed.text
    data = changed.json()["data"]
    assert data["draft_version"] == 2 and data["status"] == "pending"
    assert not any(s["status"] == "approved" for s in data["steps"])
    assert (await rw.decide(4)).status_code == 403


async def test_revision_by_reviewer_is_not_an_approval(rw):
    result = await rw.decide(2, modified={"new_level": "L4"})
    assert result.status_code == 200
    assert result.json()["data"]["draft_version"] == 2
    assert result.json()["data"]["task_id"] is None
    assert result.json()["data"]["steps"][0]["status"] == "pending"


async def test_withdraw_and_legacy_cannot_skip_nodes(rw):
    assert (await rw.request(2, "POST", f"/approvals/{rw.id}/approve", json={})).status_code == 409
    assert (await rw.decide(3, "withdraw")).json()["data"]["status"] == "withdrawn"
    assert (await rw.decide(2)).status_code == 409


async def test_pg_commit_interruption_recovers_without_reapplying(rw):
    for uid in (2, 4, 5):
        response = await rw.decide(uid)
    task_id = response.json()["data"]["task_id"]

    async def crash(stage):
        raise RuntimeError("synthetic interruption")

    with pytest.raises(RuntimeError):
        await execute(rw.world.mysql, rw.world.pg, task_id, fault=crash)
    await execute(rw.world.mysql, rw.world.pg, task_id)
    async with rw.world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1


async def test_merge_pg_interruption_preserves_lineage_and_applies_once(rw):
    from app.models.talent_history import ArchiveMerge, ArchiveVersion

    async with rw.world.mysql() as db:
        row = await db.get(HITLApproval, rw.id)
        row.approval_type = "archive_merge"
        row.draft_payload = {
            "primary_talent_id": 1, "duplicate_talent_id": 3,
            "after": {"ai_summary": "合成合并结果"},
        }
        template = await db.get(ApprovalTemplate, row.template_id)
        template.code = "archive_merge"
        await db.commit()
    for uid in (2, 4, 5):
        result = await rw.decide(uid)
        assert result.status_code == 200, result.text
    task_id = result.json()["data"]["task_id"]

    async def crash(stage):
        raise RuntimeError("synthetic merge interruption")

    with pytest.raises(RuntimeError, match="synthetic merge interruption"):
        await execute(rw.world.mysql, rw.world.pg, task_id, fault=crash)
    from app.core.exceptions import AppException
    from app.models.governance import RuleTarget
    from app.models.records import utc_now

    async with rw.world.pg() as db:
        source = await db.get(TalentArchive, 3)
        source.dept_id = 2
        await db.commit()
    async with rw.world.mysql() as db:
        role = await db.scalar(select(Role).where(Role.code == "hr"))
        deny = RoleRule(
            role_id=role.id, resource="approval", action="read", effect="deny", scope_type="selected_depts",
        )
        db.add(deny)
        await db.flush()
        db.add(RuleTarget(rule_id=deny.id, object_type="department", object_id=2))
        await db.commit()
        deny_id = deny.id
    with pytest.raises(AppException) as error:
        await execute(rw.world.mysql, rw.world.pg, task_id)
    assert int(error.value.code) == 40301
    async with rw.world.mysql() as db:
        deny = await db.get(RoleRule, deny_id)
        deny.deleted_at = utc_now()
        await db.commit()
    await execute(rw.world.mysql, rw.world.pg, task_id)
    await execute(rw.world.mysql, rw.world.pg, task_id)
    async with rw.world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
        assert await db.scalar(select(func.count()).select_from(ArchiveMerge)) == 1
        assert (await db.get(TalentArchive, 3)).deleted_at is not None
        source = await db.scalar(select(ArchiveVersion).where(ArchiveVersion.talent_id == 3))
        assert source.snapshot["full_name"] == "人才3"


async def test_time_expiry_only_reminds_and_never_approves(rw):
    from datetime import timedelta

    from app.models.records import utc_now

    async with rw.world.mysql() as db:
        for step in await db.scalars(select(ApprovalStep)):
            step.expires_at = utc_now() - timedelta(days=1)
        await db.commit()
    result = await rw.request(2, "GET", f"/reviews/approvals/{rw.id}")
    assert result.json()["data"]["status"] == "pending"
    assert result.json()["data"]["task_id"] is None


async def test_any_node_and_failed_execution_can_be_reauthorized(rw):
    async with rw.world.mysql() as db:
        template = await db.scalar(select(ApprovalTemplate))
        template.nodes = {
            "nodes": [{"approver_ids": [2], "mode": "all"}, {"approver_ids": [4, 5], "mode": "any"}]
        }
        await db.commit()
    await rw.decide(2)
    result = await rw.decide(4)
    data = result.json()["data"]
    assert data["status"] == "approved"
    assert any(step["status"] == "skipped" for step in data["steps"])
    async with rw.world.mysql() as db:
        task = await db.get(Task, data["task_id"])
        task.status = "failed"
        await db.commit()
    retried = await rw.decide(4, key="retry-execution")
    assert retried.status_code == 200, retried.text
    assert retried.json()["data"]["execution_status"] == "retrying"
    await execute(rw.world.mysql, rw.world.pg, data["task_id"])


async def test_reminder_is_deduplicated_and_never_changes_decision(rw):
    from datetime import timedelta

    from app.models.mysql_models import Notification
    from app.models.records import utc_now
    from app.workers.reviews import tick

    async with rw.world.mysql() as db:
        step = await db.scalar(select(ApprovalStep).where(ApprovalStep.status == "pending"))
        step.expires_at = utc_now() - timedelta(days=1)
        await db.commit()
    await tick(rw.world.mysql, rw.world.pg)
    await tick(rw.world.mysql, rw.world.pg)
    async with rw.world.mysql() as db:
        assert (
            await db.scalar(
                select(func.count())
                .select_from(Notification)
                .where(Notification.notify_type == "review_reminder")
            )
            == 1
        )
        assert (await db.get(HITLApproval, rw.id)).status == "pending"


async def test_micro_adjustment_cannot_expand_department_scope(rw):
    result = await rw.decide(2, modified={"after": {"dept_id": 2}})
    assert result.status_code == 403
    async with rw.world.mysql() as db:
        assert (await db.get(HITLApproval, rw.id)).draft_version == 1

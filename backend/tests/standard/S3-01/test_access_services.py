"""Synthetic SQLite behavior tests; not a MySQL concurrency/space acceptance."""

from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from app.api.v1 import access
from app.core.contracts import Intent
from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import (
    AccessMutationReceipt,
    AuthEpoch,
    MaskRule,
    RoleRule,
    UserRoleBinding,
)
from app.models.mysql_models import AuditLog, Department, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import Project, ProjectMember
from app.schemas import access as s
from app.services.access import grants
from app.services.access import management as m
from app.services.access.engine import AccessService, ObjectRef, mask_value, project_values

NOW = datetime(2026, 12, 15, 8, tzinfo=UTC)
SPACE = "test-access-space"


def rule(resource, action, scope="all", effect="allow", targets=()):
    return s.AccessRuleInput(
        resource=resource, action=action, scope_type=scope, effect=effect, targets=targets
    )


def intent(service, method, path, key="same-intent"):
    return Intent(service.space, service.identity.user_id, method, "/api/v1" + path, key)


def request_grant():
    return s.AccessGrantCreate(
        purpose="核查履历",
        starts_at=NOW - timedelta(minutes=1),
        expires_at=NOW + timedelta(minutes=1),
        scope_snapshot=s.AccessGrantScope(
            resource="talent_archive",
            object_ids=[1],
            actions=["read"],
            scenarios=["page"],
            fields=["phone", "work_experiences"],
        ),
    )


@pytest_asyncio.fixture
async def aw(uninitialized_world):
    world = uninitialized_world
    clock = [NOW]
    async with world.mysql() as db, world.pg() as pg:
        token = create_access_token(user_id=1, username="admin1", display_name="admin", role_code="admin")[
            0
        ]
        boot = AccessService(db, pg, decode_access_token(token), SPACE, clock=lambda: clock[0])
        admin = await m.initialize_role(
            boot,
            "admin",
            [
                rule("access_governance", "read"),
                rule("access_governance", "manage"),
                rule("talent_archive", "read"),
                rule("talent_archive", "export"),
                rule("access_grant", "apply"),
                rule("access_grant", "read"),
                rule("access_grant", "revoke"),
            ],
            [],
            is_preset=True,
        )
        hr = await m.initialize_role(
            boot,
            "hr",
            [
                rule("talent_archive", "read"),
                rule("access_grant", "approve"),
                rule("access_grant", "read"),
                rule("access_grant", "revoke"),
            ],
            [],
            is_preset=True,
        )
        executive = await m.initialize_role(
            boot,
            "executive",
            [
                rule("access_grant", "approve"),
                rule("access_grant", "read"),
                rule("access_grant", "revoke"),
            ],
            [],
            is_preset=True,
        )
        employee = await m.initialize_role(
            boot,
            "employee",
            [
                rule("talent_archive", "read", "self"),
                rule("talent_archive", "read_sensitive_detail", "self"),
            ],
            [],
            is_preset=True,
        )
        leader = await m.initialize_role(boot, "hr_lead", [], [], is_preset=False)
        reader = await m.initialize_role(
            boot,
            "reader",
            [
                rule("talent_archive", "read"),
                rule("talent_archive", "read_sensitive_detail"),
            ],
            [
                s.MaskRuleInput(
                    entity="talent_archive", field_name="phone", scenario="page", method="reveal"
                )
            ],
            is_preset=False,
        )
        roles = dict(
            admin=admin.id,
            hr=hr.id,
            executive=executive.id,
            employee=employee.id,
            hr_lead=leader.id,
            reader=reader.id,
        )
        for uid, names in [
            (1, ["admin"]),
            (2, ["hr"]),
            (3, ["employee"]),
            (4, ["executive"]),
            (5, ["hr", "hr_lead"]),
        ]:
            await m.initialize_user(
                boot, uid, [s.AccessBindingInput(role_id=roles[n], scope_type="all") for n in names]
            )
        await db.commit()

    async def identity(uid, epoch="current"):
        async with world.mysql() as db:
            user = await db.get(User, uid)
            if epoch == "current":
                epoch = await db.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == uid))
            token = create_access_token(
                user_id=uid,
                username=user.username,
                display_name=user.display_name,
                role_code=user.role_code,
                dept_id=user.dept_id,
                data_scope=user.data_scope,
                auth_epoch=epoch,
            )[0]
        return decode_access_token(token), token

    @asynccontextmanager
    async def service(uid=1, epoch="current"):
        user, _ = await identity(uid, epoch)
        async with world.mysql() as db, world.pg() as pg:
            yield AccessService(db, pg, user, SPACE, "test-request", clock=lambda: clock[0])

    world.app.state.access_space_key = SPACE

    # Exercise the real dependency/handlers with a deterministic server clock.
    original = access.AccessService

    def fixed_clock(*args, **kwargs):
        return original(*args, **kwargs, clock=lambda: clock[0])

    # Scope this patch to the fixture via pytest monkeypatch owned by world.
    from unittest.mock import patch

    async def request(method, path, uid=1, epoch="current", key=None, version=None, **kwargs):
        _, token = await identity(uid, epoch)
        headers = {"Authorization": "Bearer " + token}
        if key is not None:
            headers["Idempotency-Key"] = key
        if version is not None:
            headers["If-Match"] = version
        return await world.client.request(method, "/api/v1" + path, headers=headers, **kwargs)

    with patch.object(access, "AccessService", fixed_clock):
        yield SimpleNamespace(world=world, service=service, request=request, roles=roles, clock=clock)


async def approved(aw, *, approver=4):
    async with aw.service() as svc:
        created = await grants.create_grant(svc, request_grant(), intent(svc, "POST", "/access-grants"))
        await svc.mysql.commit()
    async with aw.service(approver) as svc:
        result = await grants.decide_grant(
            svc,
            created.id,
            s.AccessGrantDecision(action="approve"),
            intent(svc, "POST", f"/access-grants/{created.id}/actions"),
            '"1"',
        )
        await svc.mysql.commit()
    return result.id


async def test_uninitialized_and_old_claims_fail_closed_and_login_uses_storage(aw):
    for epoch in (None, 99):
        response = await aw.request("GET", "/admin/roles", epoch=epoch)
        assert response.status_code == 403
    result = await aw.world.client.post(
        "/api/v1/auth/login", json={"username": "admin1", "password": "Talent@2026"}
    )
    assert result.status_code == 200
    assert set(result.json()["data"]) == {"access_token", "expires_in", "user"}
    assert decode_access_token(result.json()["data"]["access_token"]).auth_epoch == 1
    aw.world.app.state.access_space_key = None
    assert (await aw.request("GET", "/admin/roles")).status_code == 503


async def test_collection_versions_replay_body_condition_and_role_target_binding(aw):
    body = s.AccessRoleCreate(code="custom_test", rules=[rule("talent_archive", "read", "dept")])
    async with aw.service() as svc:
        created = await m.create_role(svc, body, intent(svc, "POST", "/admin/roles"))
        await svc.mysql.commit()
        role_id = created.id
    async with aw.service() as svc:
        replay = await m.create_role(svc, body, intent(svc, "POST", "/admin/roles"))
        assert replay.id == role_id
        assert await svc.mysql.scalar(select(func.count()).select_from(AccessMutationReceipt)) == 1
        with pytest.raises(AppException) as conflict:
            await m.create_role(
                svc, body.model_copy(update={"code": "other_code"}), intent(svc, "POST", "/admin/roles")
            )
        assert conflict.value.code == 40902
    masks = s.MaskRulesUpdate(
        rules=[
            s.MaskRuleInput(
                entity="talent_archive", field_name="phone", scenario="export", method="partial"
            )
        ]
    )
    path = f"/admin/mask-rules?role_id={role_id}"
    async with aw.service() as svc:
        updated = await m.replace_masks(svc, role_id, masks, intent(svc, "PUT", path), '"1"')
        assert updated.role_version == 2
        await svc.mysql.commit()
    async with aw.service() as svc:
        replay = await m.replace_masks(svc, role_id, masks, intent(svc, "PUT", path), '"1"')
        assert replay.role_version == 2  # Replay precedes current-version comparison.
        with pytest.raises(AppException) as changed_condition:
            await m.replace_masks(svc, role_id, masks, intent(svc, "PUT", path), '"2"')
        assert changed_condition.value.code == 40902
    async with aw.service() as svc:
        rows = (await svc.mysql.scalars(select(AccessMutationReceipt))).all()
        assert all(r.expires_at is None for r in rows)
        assert any(f"role_id={role_id}" in r.canonical_path for r in rows)


async def test_bound_role_self_binding_and_reserved_leader_cannot_be_changed(aw):
    response = await aw.request(
        "POST", "/admin/roles", key="reserved", json={"code": "hr_lead", "rules": []}
    )
    assert response.status_code == 403
    response = await aw.request(
        "PUT", "/admin/users/1/roles", key="self", version='"2"', json={"bindings": []}
    )
    assert response.status_code == 403
    response = await aw.request(
        "PUT",
        f"/admin/roles/{aw.roles['admin']}",
        key="own-role",
        version='"1"',
        json={"status": "active", "rules": []},
    )
    assert response.status_code == 403
    response = await aw.request(
        "PUT",
        f"/admin/roles/{aw.roles['employee']}",
        key="disable",
        version='"1"',
        json={"status": "disabled", "rules": []},
    )
    assert response.status_code == 403
    async with aw.world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(AccessMutationReceipt)) == 0
        assert (
            await db.scalar(
                select(func.count()).select_from(AuditLog).where(AuditLog.access_decision == "deny")
            )
            == 4
        )


async def test_binding_replacement_revives_unique_rows_and_invalidates_old_epoch(aw):
    async with aw.service() as svc:
        target = await svc.mysql.get(User, 3)
        version = target.row_version
        body = s.AccessBindingsUpdate(
            bindings=[s.AccessBindingInput(role_id=aw.roles["reader"], scope_type="dept")]
        )
        result = await m.replace_bindings(
            svc, 3, body, intent(svc, "PUT", "/admin/users/3/roles"), f'"{version}"'
        )
        await svc.mysql.commit()
        assert result.auth_epoch == 2 and result.row_version == version + 1
    async with aw.service(3, epoch=1) as svc:
        with pytest.raises(AppException):
            await svc.refresh()
    async with aw.service() as svc:
        body = s.AccessBindingsUpdate(
            bindings=[s.AccessBindingInput(role_id=aw.roles["employee"], scope_type="all")]
        )
        result = await m.replace_bindings(
            svc, 3, body, intent(svc, "PUT", "/admin/users/3/roles", "restore"), f'"{version + 1}"'
        )
        await svc.mysql.commit()
        assert result.auth_epoch == 3
        assert (
            await svc.mysql.scalar(
                select(func.count())
                .select_from(UserRoleBinding)
                .where(UserRoleBinding.user_id == 3, UserRoleBinding.role_id == aw.roles["employee"])
            )
            == 1
        )


async def test_binding_intersection_action_isolation_and_scoped_deny(aw):
    async with aw.world.mysql() as db:
        db.add(UserRoleBinding(user_id=3, role_id=aw.roles["reader"], scope_type="dept"))
        db.add(
            RoleRule(
                role_id=aw.roles["reader"],
                resource="talent_archive",
                action="export",
                effect="allow",
                scope_type="self",
            )
        )
        # A matching deny must beat both self and custom-role allowances.
        db.add(
            RoleRule(
                role_id=aw.roles["reader"],
                resource="talent_archive",
                action="read",
                effect="deny",
                scope_type="dept",
            )
        )
        await db.commit()
    async with aw.service(3) as svc:
        await svc.refresh()
        with pytest.raises(AppException):
            await svc.authorize("talent_archive", "read", ObjectRef(owner_id=None, dept_id=2, talent_id=2))
        with pytest.raises(AppException):
            await svc.authorize("talent_archive", "read", ObjectRef(owner_id=3, dept_id=1, talent_id=1))
        with pytest.raises(AppException):
            await svc.authorize(
                "talent_archive", "export", ObjectRef(owner_id=None, dept_id=1, talent_id=3)
            )


async def test_ordinary_hr_self_review_and_grant_expiry_revoke_replay(aw):
    async with aw.service() as svc:
        row = await grants.create_grant(svc, request_grant(), intent(svc, "POST", "/access-grants"))
        await svc.mysql.commit()
        gid = row.id
    for uid in (1, 2):
        response = await aw.request(
            "POST",
            f"/access-grants/{gid}/actions",
            uid=uid,
            key="approve",
            version='"1"',
            json={"action": "approve"},
        )
        assert response.status_code == 403
    response = await aw.request(
        "POST",
        f"/access-grants/{gid}/actions",
        uid=5,
        key="approve",
        version='"1"',
        json={"action": "approve"},
    )
    assert response.status_code == 200 and response.json()["data"]["approver_id"] == 5
    assert (await aw.request("GET", f"/access-grants/{gid}", epoch=1)).status_code == 403
    read = {"object_id": 1, "purpose": "核查履历"}
    result = await aw.request("POST", f"/access-grants/{gid}/read", json=read)
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    assert result.json()["data"]["values"]["phone"] == "13812345671"
    assert (
        await aw.request("POST", f"/access-grants/{gid}/read", json=read | {"object_id": 2})
    ).status_code == 403
    assert (
        await aw.request("POST", f"/access-grants/{gid}/read", json=read | {"purpose": "其他"})
    ).status_code == 403
    aw.clock[0] = NOW + timedelta(minutes=1)
    assert (await aw.request("POST", f"/access-grants/{gid}/read", json=read)).status_code == 403
    replay = await aw.request(
        "POST",
        f"/access-grants/{gid}/actions",
        uid=5,
        key="approve",
        version='"1"',
        json={"action": "approve"},
    )
    assert replay.status_code == 200 and replay.json()["data"]["status"] == "expired"
    assert not replay.json()["data"]["is_currently_active"]


async def test_admin_sensitive_gate_and_grant_never_overrides_explicit_masks_or_deny(aw):
    async with aw.world.mysql() as db:
        # Even another business role's sensitive allow cannot bypass admin gate.
        db.add(UserRoleBinding(user_id=1, role_id=aw.roles["reader"], scope_type="all"))
        db.add(
            MaskRule(
                role_id=aw.roles["admin"],
                entity="talent_archive",
                field_name="phone",
                scenario="page",
                method="partial",
            )
        )
        db.add(
            MaskRule(
                role_id=aw.roles["admin"],
                entity="talent_archive",
                field_name="work_experiences",
                scenario="page",
                method="hide",
            )
        )
        await db.commit()
    async with aw.service() as svc:
        await svc.refresh()
        with pytest.raises(AppException):
            await svc.authorize(
                "talent_archive", "read_sensitive_detail", ObjectRef(dept_id=1, talent_id=1)
            )
        for scenario in s.MaskScenario:
            result = await svc.mask_values(
                "talent_archive",
                scenario,
                ObjectRef(dept_id=1, talent_id=1),
                {"phone": "13812345671", "resume_file_path": "secret", "raw": "secret"},
            )
            assert result == {"phone": None, "resume_file_path": None}
    gid = await approved(aw)
    async with aw.service() as svc:
        result = await grants.read_granted_fields(
            svc, gid, s.SensitiveAccessRequest(object_id=1, purpose="核查履历")
        )
        assert result.values == {"phone": "138****5671", "work_experiences": []}
    for action in ("read", "read_sensitive_detail"):
        async with aw.world.mysql() as db:
            deny = RoleRule(
                role_id=aw.roles["admin"],
                resource="talent_archive",
                action=action,
                effect="deny",
                scope_type="all",
            )
            db.add(deny)
            await db.commit()
            did = deny.id
        async with aw.service() as svc:
            with pytest.raises(AppException):
                await grants.read_granted_fields(
                    svc, gid, s.SensitiveAccessRequest(object_id=1, purpose="核查履历")
                )
        async with aw.world.mysql() as db:
            (await db.get(RoleRule, did)).deleted_at = NOW
            await db.commit()
    response = await aw.request(
        "POST", f"/access-grants/{gid}/actions", key="revoke", version='"2"', json={"action": "revoke"}
    )
    assert response.status_code == 200 and response.json()["data"]["status"] == "revoked"
    assert (
        await aw.request("POST", f"/access-grants/{gid}/read", json={"object_id": 1, "purpose": "核查履历"})
    ).status_code == 403


async def test_mutation_rollback_has_no_success_receipt_and_no_collection_change(aw):
    async with aw.service() as svc:
        result = await m.create_role(
            svc, s.AccessRoleCreate(code="rolled_back", rules=[]), intent(svc, "POST", "/admin/roles")
        )
        rid = result.id
        await svc.mysql.rollback()
    async with aw.world.mysql() as db:
        from app.models.governance import Role

        assert await db.get(Role, rid) is None
        assert await db.scalar(select(func.count()).select_from(AccessMutationReceipt)) == 0


async def test_live_source_choices_and_filtered_totals_are_not_constants(aw):
    async with aw.world.pg() as pg:
        (await pg.get(TalentArchive, 1)).full_name = "当前空间唯一名字"
        (await pg.get(TalentArchive, 2)).deleted_at = NOW
        await pg.commit()
    response = await aw.request("GET", "/admin/access-choices?kind=talent&q=唯一&page_size=1")
    assert response.status_code == 200
    assert response.json()["data"]["total"] == 1
    assert response.json()["data"]["items"] == [{"object_id": 1, "label": "当前空间唯一名字"}]
    assert (await aw.request("GET", "/admin/access-choices?kind=talent", uid=3)).status_code == 403


@pytest.mark.parametrize(
    "field,value,expected",
    [
        ("phone", "13812345678", "138****5678"),
        ("phone", "+86 13812345678", "***"),
        ("phone", "１３８１２３４５６７８", "***"),
        ("email", "alice@example.invalid", "a***@example.invalid"),
        ("email", "a b@example.invalid", "***"),
        ("email", "@invalid", "***"),
        ("phone", None, None),
    ],
)
def test_partial_is_exact_and_never_falls_back_to_plaintext(field, value, expected):
    assert mask_value(field, value, "partial") == expected


def test_narrative_cannot_reintroduce_withheld_contacts():
    source = {
        "phone": "13812345678",
        "work_experiences": [{"description": "联系13812345678"}],
        "ai_summary": "邮箱a@example.invalid",
        "resume_file_path": "private/file",
    }
    methods = {"phone": "partial", "work_experiences": "reveal", "ai_summary": "reveal"}
    projected = project_values("talent_archive", source, methods)
    assert projected["work_experiences"] == [] and projected["ai_summary"] is None
    assert "13812345678" not in str(projected) and "a@example.invalid" not in str(projected)
    assert projected["resume_file_path"] is None


async def test_project_uses_live_both_members_and_department_changes(aw):
    async with aw.world.pg() as pg:
        pg.add(Project(id=71, code="LIVE-71", name="当前项目"))
        await pg.flush()
        for tid in (1, 2):
            pg.add(
                ProjectMember(
                    project_id=71,
                    talent_id=tid,
                    responsibility="测试",
                    start_date=NOW.date() - timedelta(days=1),
                    end_date=None,
                )
            )
        await pg.commit()
    async with aw.world.mysql() as db:
        # Replace the employee self rule with a project rule; same existing binding.
        rules = (await db.scalars(select(RoleRule).where(RoleRule.role_id == aw.roles["employee"]))).all()
        for row in rules:
            row.deleted_at = NOW
        from app.models.governance import RuleTarget

        row = RoleRule(
            role_id=aw.roles["employee"],
            resource="talent_archive",
            action="read",
            effect="allow",
            scope_type="project",
        )
        db.add(row)
        await db.flush()
        db.add(RuleTarget(rule_id=row.id, object_type="project", object_id=71))
        await db.commit()
    async with aw.service(3) as svc:
        await svc.refresh()
        await svc.authorize("talent_archive", "read", svc.ref(await svc.talent(2)))
    async with aw.world.pg() as pg:
        member = await pg.scalar(select(ProjectMember).where(ProjectMember.talent_id == 2))
        member.end_date = NOW.date()
        await pg.commit()
    async with aw.service(3) as svc:
        await svc.refresh()
        with pytest.raises(AppException):
            await svc.authorize("talent_archive", "read", svc.ref(await svc.talent(2)))
    async with aw.world.mysql() as db:
        db.add(Department(id=9, dept_code="child9", dept_name="下级", parent_id=1))
        reader = await db.get(
            UserRoleBinding, await db.scalar(select(UserRoleBinding.id).where(UserRoleBinding.user_id == 3))
        )
        reader.scope_type = "dept_tree"
        await db.commit()
    async with aw.service(3) as svc:
        await svc.refresh()
        assert await svc._scope("dept_tree", ObjectRef(dept_id=9))
    async with aw.world.mysql() as db:
        (await db.get(User, 3)).dept_id = 2
        await db.commit()
    async with aw.service(3) as svc:
        await svc.refresh()
        assert not await svc._scope("dept_tree", ObjectRef(dept_id=9))


async def test_grant_read_resource_recheck_and_approver_removal(aw):
    gid = await approved(aw)
    payload = {"object_id": 1, "purpose": "核查履历"}
    async with aw.world.mysql() as db:
        readable = await db.scalar(
            select(RoleRule).where(
                RoleRule.role_id == aw.roles["admin"],
                RoleRule.resource == "access_grant",
                RoleRule.action == "read",
            )
        )
        readable.deleted_at = NOW
        readable_id = readable.id
        await db.commit()
    assert (await aw.request("POST", f"/access-grants/{gid}/read", json=payload)).status_code == 403
    async with aw.world.mysql() as db:
        readable = await db.scalar(
            select(RoleRule).where(RoleRule.id == readable_id).execution_options(include_revoked=True)
        )
        readable.deleted_at = None
        await db.commit()
    async with aw.world.mysql() as db:
        row = RoleRule(
            role_id=aw.roles["admin"],
            resource="access_grant",
            action="read",
            effect="deny",
            scope_type="self",
        )
        db.add(row)
        await db.commit()
        rid = row.id
    assert (await aw.request("POST", f"/access-grants/{gid}/read", json=payload)).status_code == 403
    async with aw.world.mysql() as db:
        (await db.get(RoleRule, rid)).deleted_at = NOW
        row = await db.scalar(select(UserRoleBinding).where(UserRoleBinding.user_id == 4))
        row.deleted_at = NOW
        await db.commit()
    assert (await aw.request("POST", f"/access-grants/{gid}/read", json=payload)).status_code == 403


async def test_masks_apply_only_from_matching_roles_and_export_reauthorizes(aw):
    async with aw.world.mysql() as db:
        db.add(UserRoleBinding(user_id=3, role_id=aw.roles["reader"], scope_type="dept"))
        db.add(
            MaskRule(
                role_id=aw.roles["employee"],
                entity="talent_archive",
                field_name="phone",
                scenario="page",
                method="partial",
            )
        )
        for scenario in ("model", "export", "approval", "log"):
            db.add(
                MaskRule(
                    role_id=aw.roles["reader"],
                    entity="talent_archive",
                    field_name="phone",
                    scenario=scenario,
                    method="hide",
                )
            )
        await db.commit()
    async with aw.service(3) as svc:
        same = ObjectRef(owner_id=3, dept_id=1, talent_id=1)
        result = await svc.mask_values("talent_archive", "page", same, {"phone": "13812345671"})
        assert result == {"phone": "138****5671"}
        unrelated = ObjectRef(owner_id=None, dept_id=1, talent_id=3)
        result = await svc.mask_values("talent_archive", "page", unrelated, {"phone": "13812345673"})
        assert result == {"phone": "13812345673"}
        for scenario in ("model", "approval", "log"):
            assert await svc.mask_values("talent_archive", scenario, same, {"phone": "13812345671"}) == {
                "phone": None
            }
        with pytest.raises(AppException):
            await svc.mask_values("talent_archive", "export", same, {"phone": "13812345671"})


async def test_http_maintenance_etags_revived_masks_and_atomic_audits(aw):
    body = {"code": "http_reader", "rules": [rule("talent_archive", "read").model_dump(mode="json")]}
    result = await aw.request("POST", "/admin/roles", key="http-create", json=body)
    assert result.status_code == 200 and result.headers["etag"] == '"1"'
    rid = result.json()["data"]["id"]
    update = {"status": "active", "rules": body["rules"]}
    result = await aw.request("PUT", f"/admin/roles/{rid}", key="http-update", version='"1"', json=update)
    assert result.status_code == 200 and result.headers["etag"] == '"2"'
    repeated = await aw.request("PUT", f"/admin/roles/{rid}", key="http-update", version='"1"', json=update)
    assert repeated.status_code == 200 and repeated.headers["etag"] == '"2"'
    assert (
        await aw.request("PUT", f"/admin/roles/{rid}", key="missing-version", json=update)
    ).status_code == 400
    path = f"/admin/mask-rules?role_id={rid}"
    masks = {
        "rules": [{"entity": "talent_archive", "field_name": "phone", "scenario": "page", "method": "hide"}]
    }
    for version, value in [(2, masks), (3, {"rules": []}), (4, masks)]:
        result = await aw.request("PUT", path, key=f"mask-{version}", version=f'"{version}"', json=value)
        assert result.status_code == 200 and result.headers["etag"] == f'"{version + 1}"'
    async with aw.world.mysql() as db:
        assert (
            await db.scalar(
                select(func.count())
                .select_from(MaskRule)
                .where(MaskRule.role_id == rid)
                .execution_options(include_revoked=True)
            )
            == 1
        )
        assert await db.scalar(select(func.count()).select_from(AccessMutationReceipt)) == 5
        logs = (await db.scalars(select(AuditLog))).all()
        assert all("13812345671" not in str(log.detail_json) for log in logs)
    bindings = await aw.request("GET", "/admin/users/role-bindings?page=1&page_size=2")
    assert bindings.status_code == 200 and bindings.json()["data"]["total"] == 5
    assert len(bindings.json()["data"]["items"]) == 2


async def test_success_receipt_is_reauthorized_after_authority_removed(aw):
    body = {"code": "once_allowed", "rules": []}
    result = await aw.request("POST", "/admin/roles", key="reauthorize", json=body)
    assert result.status_code == 200
    async with aw.world.mysql() as db:
        row = await db.scalar(
            select(RoleRule).where(
                RoleRule.role_id == aw.roles["admin"],
                RoleRule.resource == "access_governance",
                RoleRule.action == "manage",
            )
        )
        row.deleted_at = NOW
        await db.commit()
    # Even a current token cannot reuse the persisted successful result to bypass a lost action.
    result = await aw.request("POST", "/admin/roles", key="reauthorize", json=body)
    assert result.status_code == 403


async def test_export_fields_come_from_export_roles_not_read_roles(aw):
    async with aw.service() as svc:
        exporter = await m.initialize_role(
            svc, "scoped_exporter", [rule("talent_archive", "export", "dept")], [], is_preset=False
        )
        svc.mysql.add(UserRoleBinding(user_id=3, role_id=exporter.id, scope_type="all"))
        svc.mysql.add(UserRoleBinding(user_id=3, role_id=aw.roles["reader"], scope_type="all"))
        svc.mysql.add(
            MaskRule(
                role_id=aw.roles["reader"],
                entity="talent_archive",
                field_name="phone",
                scenario="export",
                method="reveal",
            )
        )
        await svc.mysql.commit()
        eid = exporter.id
    obj = ObjectRef(owner_id=3, dept_id=1, talent_id=1)
    async with aw.service(3) as svc:
        # The sole export role has no field permission; read-role reveal cannot fill it.
        assert await svc.mask_values("talent_archive", "export", obj, {"phone": "13812345671"}) == {
            "phone": None
        }
        with pytest.raises(AppException):
            await svc.mask_values("talent_archive", "export", obj, {"phone": "13812345671"}, action="read")
    async with aw.world.mysql() as db:
        db.add(
            MaskRule(
                role_id=eid, entity="talent_archive", field_name="phone", scenario="export", method="hide"
            )
        )
        await db.commit()
    async with aw.service(3) as svc:
        assert await svc.mask_values("talent_archive", "export", obj, {"phone": "13812345671"}) == {
            "phone": None
        }
        with pytest.raises(AppException):
            await svc.mask_values(
                "talent_archive", "export", ObjectRef(dept_id=2, talent_id=2), {"phone": "13912345678"}
            )


async def test_archive_routes_share_scope_before_count_and_pagination(aw):
    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        db.add(UserRoleBinding(user_id=3, role_id=aw.roles["reader"], scope_type="dept"))
        await db.commit()
    caps = await aw.request("GET", "/capabilities", uid=3)
    assert "nav:talents" in caps.json()["data"]["features"]
    listing = await aw.request("GET", "/talents?page=2&page_size=1", uid=3)
    assert listing.status_code == 200
    assert listing.json()["data"]["total"] == 2
    assert listing.json()["data"]["items"][0]["id"] == 3
    assert (await aw.request("GET", "/talents/2", uid=3)).status_code == 403
    summary = await aw.request("GET", "/talents/summary", uid=3)
    assert summary.json()["data"]["total"] == 2
    async with aw.world.mysql() as db:
        db.add(
            RoleRule(
                role_id=aw.roles["reader"],
                resource="talent_archive",
                action="read",
                scope_type="dept",
                effect="deny",
            )
        )
        await db.commit()
    assert (await aw.request("GET", "/talents/1", uid=3)).status_code == 403
    for url in ("/talents", "/talents/summary"):
        assert (await aw.request("GET", url, uid=3)).json()["data"]["total"] == 0
    assert "nav:talents" not in (await aw.request("GET", "/capabilities", uid=3)).json()["data"]["features"]


async def test_semantic_search_does_not_emit_raw_vector_digest(aw, monkeypatch):
    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        db.add(UserRoleBinding(user_id=3, role_id=aw.roles["reader"], scope_type="all"))
        await db.commit()

    async def search(*args, **kwargs):
        return [{"talent_id": 1, "score": 0.8, "resume_digest": "RAW_VECTOR_SECRET"}]

    monkeypatch.setattr(aw.world.vectors, "search", search)
    response = await aw.request(
        "POST", "/talents/semantic-search", uid=3, json={"query": "人才检索", "top_k": 5}
    )
    assert response.status_code == 200, response.text
    assert "RAW_VECTOR_SECRET" not in response.text
    assert response.json()["data"]["items"][0]["matched_highlights"] == ["人才1"]


async def test_live_ask_data_uses_rule_objects_instead_of_legacy_all_claim(aw):
    import json

    from app.models.governance import RuleTarget

    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        rule = RoleRule(
            role_id=aw.roles["hr"],
            resource="analytics",
            action="read",
            effect="allow",
            scope_type="selected_depts",
        )
        db.add(rule)
        await db.flush()
        db.add(RuleTarget(rule_id=rule.id, object_type="department", object_id=1))
        await db.commit()
    response = await aw.request("POST", "/ask-data/stream", uid=2, json={"question": "统计各部门人数"})
    assert response.status_code == 200
    frames = response.text.split("\n\n")
    charts = [json.loads(f.split("data: ", 1)[1]) for f in frames if f.startswith("event: chart_data")]
    assert len(charts) == 1, response.text
    assert sum(row["cnt"] for row in charts[0]["rows"]) == 2
    assert "event: done" in response.text


async def test_matching_limits_candidates_and_uses_model_not_page_masks(aw, monkeypatch):
    import json

    from app.ai.llm_gateway import LLMGateway
    from app.models.governance import RuleTarget

    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        rule = RoleRule(
            role_id=aw.roles["hr"],
            resource="position_matching",
            action="read",
            effect="allow",
            scope_type="selected_depts",
        )
        db.add(rule)
        db.add(
            RoleRule(
                role_id=aw.roles["hr"],
                resource="talent_archive",
                action="read_sensitive_detail",
                effect="allow",
                scope_type="all",
            )
        )
        db.add(
            MaskRule(
                role_id=aw.roles["hr"],
                entity="talent_archive",
                field_name="phone",
                scenario="page",
                method="reveal",
            )
        )
        db.add(
            MaskRule(
                role_id=aw.roles["hr"],
                entity="talent_archive",
                field_name="phone",
                scenario="model",
                method="hide",
            )
        )
        await db.flush()
        db.add(RuleTarget(rule_id=rule.id, object_type="department", object_id=1))
        await db.commit()
    async with aw.world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        talent.ai_summary = "RAW_MODEL_SECRET"
        await db.commit()
    page = await aw.request("GET", "/talents/1", uid=2)
    assert page.json()["data"]["phone"] == "13812345671"
    recorded = []
    original = LLMGateway.structured

    async def structured(self, *args, **kwargs):
        recorded.append(args[1])
        return await original(self, *args, **kwargs)

    monkeypatch.setattr(LLMGateway, "structured", structured)
    response = await aw.request("POST", "/matching/job-to-talents", uid=2, json={"job_id": 1})
    assert response.status_code == 200, response.text
    assert {item["talent_id"] for item in response.json()["data"]["items"]} <= {1, 3}
    assert recorded
    assert "RAW_MODEL_SECRET" not in json.dumps(recorded)
    assert "13812345671" not in json.dumps(recorded)


@pytest.mark.parametrize("when", ["before", "during"])
async def test_upload_rebuilds_current_authority_and_never_writes_after_revocation(aw, monkeypatch, when):
    from app.services import talent_service
    from app.services.context import Context

    calls = []

    async def revoke():
        async with aw.world.mysql() as db:
            row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
            row.epoch += 1
            await db.commit()

    async def extract(*args):
        calls.append("extract")
        return "private resume"

    async def parse(*args):
        calls.append("parse")
        await revoke()
        return {}

    monkeypatch.setattr(talent_service, "extract_text", extract)
    monkeypatch.setattr(talent_service, "parse_archive", parse)
    async with aw.world.mysql() as db:
        db.add(
            RoleRule(
                role_id=aw.roles["hr"],
                resource="talent_archive",
                action="edit",
                scope_type="all",
                effect="allow",
            )
        )
        await db.commit()
    async with aw.service(2) as access:
        parent = Context(access.mysql, access.pg, access.identity)
        parent.access = access
        if when == "before":
            await revoke()
        await talent_service.process_upload(
            parent, "revoked_upload", [("synthetic.txt", "unused")], {"dept_id": 1}, None
        )
        state = await parent.redis.hgetall("tc:task_prog:revoked_upload")
        assert state["failed"] == 1 and state["done"] == 0
        assert calls == ([] if when == "before" else ["extract", "parse"])
    async with aw.world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TalentArchive)) == 3


async def test_legacy_approvals_scope_count_mask_snapshots_and_prevent_self_approval(aw):
    from app.models.governance import RuleTarget
    from app.models.mysql_models import HITLApproval

    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        for role, dept, actions in [
            (aw.roles["hr"], 1, ["read", "approve"]),
            (aw.roles["reader"], 2, ["read"]),
        ]:
            for action in actions:
                rule = RoleRule(
                    role_id=role,
                    resource="approval",
                    action=action,
                    effect="allow",
                    scope_type="selected_depts",
                )
                db.add(rule)
                await db.flush()
                db.add(RuleTarget(rule_id=rule.id, object_type="department", object_id=dept))
        db.add(UserRoleBinding(user_id=3, role_id=aw.roles["reader"], scope_type="all"))
        records = []
        for tid in (1, 2):
            row = HITLApproval(
                approval_type="level_change",
                thread_id="masked_approval_" + str(tid),
                initiator_id=2,
                target_talent_id=tid,
                title="RAW_SECRET",
                ai_reason="RAW_SECRET",
                draft_payload={"talent_id": tid, "new_level": "L3"},
                status="pending",
            )
            db.add(row)
            records.append(row)
        await db.commit()
    for uid, expected in [(2, 1), (3, 2)]:
        response = await aw.request("GET", "/approvals?page_size=1", uid=uid)
        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data["total"] == 1
        assert data["items"][0]["target_talent_id"] == expected
        assert data["items"][0]["draft_payload"] == {}
        assert "RAW_SECRET" not in response.text
    caps = await aw.request("GET", "/capabilities", uid=3)
    assert "nav:approvals" in caps.json()["data"]["features"]
    own = await aw.request("POST", f"/approvals/{records[0].id}/approve", uid=2, json={})
    assert own.status_code == 403, own.text


async def test_query_distinguishes_page_fields_from_model_fields(aw, monkeypatch):
    import json

    from app.ai.agents import data_decision
    from app.ai.llm_gateway import LLMGateway

    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        db.add(
            RoleRule(
                role_id=aw.roles["hr"],
                resource="analytics",
                action="read",
                effect="allow",
                scope_type="all",
            )
        )
        await db.commit()

    async def sql(*args, **kwargs):
        return "SELECT birth_year FROM talent_archives"

    async def forbidden_model(*args, **kwargs):
        pytest.fail("hidden field reached model")
        yield ""

    monkeypatch.setattr(data_decision, "generate_sql", sql)
    monkeypatch.setattr(LLMGateway, "stream", forbidden_model)
    denied = await aw.request("POST", "/ask-data/stream", uid=2, json={"question": "年度统计"})
    assert "event: error" in denied.text and "event: chart_data" not in denied.text
    async with aw.world.mysql() as db:
        db.add(
            MaskRule(
                role_id=aw.roles["hr"],
                entity="talent_archive",
                field_name="birth_year",
                scenario="page",
                method="reveal",
            )
        )
        await db.commit()
    async with aw.world.pg() as db:
        (await db.get(TalentArchive, 1)).birth_year = 1994
        await db.commit()
    allowed = await aw.request("POST", "/ask-data/stream", uid=2, json={"question": "年度统计"})
    assert "event: done" in allowed.text, allowed.text
    assert "1994" in allowed.text
    assert "未生成 AI 研判" in allowed.text
    charts = [
        json.loads(f.split("data: ", 1)[1])
        for f in allowed.text.split("\n\n")
        if f.startswith("event: chart_data")
    ]
    assert charts[0]["rows"][0]["birth_year"] == 1994


async def test_export_recalculates_from_server_source_under_export_scope(aw, monkeypatch):
    import json
    from types import SimpleNamespace

    from app.ai.agents import data_decision
    from app.models.governance import RuleTarget
    from app.services import report_service

    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        db.add(
            RoleRule(
                role_id=aw.roles["hr"],
                resource="analytics",
                action="read",
                effect="allow",
                scope_type="all",
            )
        )
        export = RoleRule(
            role_id=aw.roles["hr"],
            resource="analytics",
            action="export",
            effect="allow",
            scope_type="selected_depts",
        )
        db.add(export)
        await db.flush()
        db.add(RuleTarget(rule_id=export.id, object_type="department", object_id=1))
        await db.commit()

    async def sql(*args, **kwargs):
        return "SELECT dept_name, COUNT(*) AS cnt FROM talent_archives GROUP BY dept_name"

    monkeypatch.setattr(data_decision, "generate_sql", sql)
    response = await aw.request("POST", "/ask-data/stream", uid=2, json={"question": "统计各部门人数"})
    frames = response.text.split("\n\n")

    def payload(kind):
        return next(
            json.loads(f.split("data: ", 1)[1]) for f in frames if f.startswith("event: " + kind + "\n")
        )

    meta, chart = payload("meta"), payload("chart_data")
    assert sum(row["cnt"] for row in chart["rows"]) == 3
    captured = []

    def build(title, kind, content, chart, image):
        captured.append((content, chart, image))
        return b"rebuilt"

    monkeypatch.setattr(report_service, "build_report", build)
    monkeypatch.setattr(
        report_service,
        "get_storage_provider",
        lambda: SimpleNamespace(save_bytes=lambda *args: "reports/rebuilt.docx"),
    )
    exported = await aw.request(
        "POST",
        "/ask-data/export",
        uid=2,
        json={
            "session_id": meta["session_id"],
            "message_id": meta["message_id"],
            "report_title": "范围统计",
            "export_format": "docx",
            "chart_image_base64": "untrusted-old-image",
        },
    )
    assert exported.status_code == 200, exported.text
    assert exported.content == b"rebuilt"
    assert sum(row["cnt"] for row in captured[0][1]["rows"]) == 2
    assert captured[0][2] is None
    assert captured[0][0] == "按当前导出权限重新核验的统计结果。"


async def test_assessment_fields_and_owner_actions_are_separate(aw, monkeypatch):
    from app.ai.agents.assessment_analyst import grade
    from app.ai.llm_gateway import LLMGateway
    from app.models.pgsql_models import AssessmentTask
    from app.services.context import Context

    aw.world.app.state.access_policy_ready = True
    async with aw.world.mysql() as db:
        for rid in (aw.roles["hr"], aw.roles["employee"]):
            db.add(
                RoleRule(
                    role_id=rid, resource="assessment", action="read", effect="allow", scope_type="all"
                )
            )
        db.add(
            MaskRule(
                role_id=aw.roles["hr"],
                entity="assessment",
                field_name="dimension_scores",
                scenario="page",
                method="reveal",
            )
        )
        await db.commit()
    async with aw.world.pg() as db:
        completed = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="completed",
            questions_snapshot=[],
            answers_json=[{"question_idx": 0, "answer": "PRIVATE_ANSWER"}],
            dimension_scores={"专业技术": 75},
            ai_evaluation_report="PRIVATE_REPORT",
            status="completed",
        )
        other = AssessmentTask(
            talent_id=2,
            job_id=1,
            paper_title="other",
            questions_snapshot=[],
            status="assigned",
            assigned_at=NOW,
        )
        db.add_all([completed, other])
        await db.commit()
        cid, oid = completed.id, other.id
    result = await aw.request("GET", f"/assessments/{cid}", uid=2)
    assert result.status_code == 200, result.text
    data = result.json()["data"]
    assert data["answers_json"] is None and data["ai_evaluation_report"] is None
    assert data["dimension_scores"] == {"专业技术": 75}
    assert "PRIVATE_" not in result.text
    detail = await aw.request("GET", f"/assessments/{oid}", uid=3)
    assert detail.status_code == 200, detail.text
    assert detail.json()["data"]["started_at"] is None
    submitted = await aw.request("POST", f"/assessments/{oid}/submit", uid=3, json={"answers_json": []})
    assert submitted.status_code == 403
    async with aw.service(3) as access:
        ctx = Context(access.mysql, access.pg, access.identity)
        ctx.access = access

        async def no_model(*args, **kwargs):
            pytest.fail("model hidden answers were sent")

        monkeypatch.setattr(LLMGateway, "structured", no_model)
        questions = [
            {
                "question_idx": 0,
                "question_type": "scenario",
                "stem": "s",
                "reference_answer": "r",
                "capability_dim": "专业技术",
                "score_weight": 10,
            }
        ]
        with pytest.raises(AppException) as denied:
            await grade(ctx, questions, [{"question_idx": 0, "answer": "private"}], model_fields={})
        assert denied.value.code == 40301


async def test_current_edit_deny_stops_legacy_staff_writes(aw, monkeypatch):
    from app.models.mysql_models import Position
    from app.schemas.modules import AssessmentGenerateRequest, PositionUpdateRequest
    from app.services.assessment_service import generate
    from app.services.match_service import update_job

    async with aw.world.mysql() as db:
        for resource in ("assessment", "position_matching"):
            for action, effect in (("read", "allow"), ("edit", "deny")):
                db.add(
                    RoleRule(
                        role_id=aw.roles["hr"],
                        resource=resource,
                        action=action,
                        effect=effect,
                        scope_type="all",
                    )
                )
        await db.commit()
    async with aw.service(2) as access:
        from app.services.context import Context

        ctx = Context(access.mysql, access.pg, access.identity)
        ctx.access = access
        job = await access.mysql.get(Position, 1)
        with pytest.raises(AppException) as denied:
            await update_job(ctx, job, PositionUpdateRequest(job_name="should-not-change"))
        assert denied.value.code == 40301
        body = AssessmentGenerateRequest(job_id=1, talent_ids=[1], question_count=5, difficulty_level="L3")
        with pytest.raises(AppException) as denied:
            await generate(ctx, body)
        assert denied.value.code == 40301


async def test_modern_department_creation_is_committed_without_scope_rollback(aw):
    aw.world.app.state.access_policy_ready = True
    response = await aw.request(
        "POST", "/departments", uid=1, json={"dept_code": "NEW_DEPT", "dept_name": "新部门", "parent_id": 1}
    )
    assert response.status_code == 200, response.text
    async with aw.world.mysql() as db:
        row = await db.get(Department, response.json()["data"]["id"])
        assert row.parent_id == 1 and row.dept_name == "新部门"

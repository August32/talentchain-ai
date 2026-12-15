"""Position access follows current grants instead of the primary role."""

import pytest

from app.models.governance import Role, RoleRule, RuleTarget, UserRoleBinding
from app.models.mysql_models import Position


async def policy(world, user_id=3, *, edit=False, deny_department=None):
    async with world.mysql() as db:
        role = Role(code="position_operator", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=user_id, role_id=role.id, scope_type="all"))
        for action in ("read", "edit") if edit else ("read",):
            db.add(
                RoleRule(
                    role_id=role.id,
                    resource="position_matching",
                    action=action,
                    effect="allow",
                    scope_type="all",
                )
            )
        if deny_department is not None:
            deny = RoleRule(
                role_id=role.id,
                resource="position_matching",
                action="read",
                effect="deny",
                scope_type="selected_depts",
            )
            db.add(deny)
            await db.flush()
            db.add(RuleTarget(rule_id=deny.id, object_type="department", object_id=deny_department))
        db.add(
            Position(
                id=2,
                dept_id=2,
                job_name="跨部门岗位",
                jd_raw_text="跨部门能力需求说明",
                target_headcount=2,
                min_education="本科",
                min_work_years=1,
                required_skills_json=[],
                standard_radar_json={"专业技术": 80},
            )
        )
        await db.commit()
    world.app.state.access_space_key = "position-test"
    world.app.state.access_policy_ready = True


async def test_custom_role_reads_across_legacy_self_scope(world):
    await policy(world)
    response = await world.request("GET", "/positions", role="employee")
    assert response.status_code == 200
    assert {row["id"] for row in response.json()["data"]["items"]} == {1, 2}


async def test_denied_department_is_excluded_from_list_alerts_and_matching(world):
    await policy(world, deny_department=2)
    for path, key in (("/positions", "id"), ("/positions/shortage-alerts", "job_id")):
        response = await world.request("GET", path, role="employee")
        assert response.status_code == 200
        assert {row[key] for row in response.json()["data"]["items"]} == {1}
    response = await world.request("POST", "/matching/job-to-talents", role="employee", json={"job_id": 2})
    assert response.status_code == 403


@pytest.mark.parametrize(
    "method,path,body",
    [
        (
            "POST",
            "/positions/parse-jd",
            {"dept_id": 1, "job_name": "测试岗位", "jd_raw_text": "Python岗位能力要求及说明材料"},
        ),
        ("PUT", "/positions/1", {"job_name": "不应修改"}),
        ("DELETE", "/positions/1", None),
    ],
)
async def test_legacy_hr_identity_does_not_supply_missing_edit_grant(world, method, path, body):
    await policy(world, user_id=2)
    response = await world.request(method, path, role="hr", **({"json": body} if body else {}))
    assert response.status_code == 403
    async with world.mysql() as db:
        row = await db.get(Position, 1)
        assert row.job_name == "AI工程师"
        assert row.deleted_at is None


async def test_custom_editor_can_delete_position(world):
    await policy(world, edit=True)
    response = await world.request("DELETE", "/positions/2", role="employee")
    assert response.status_code == 200
    async with world.mysql() as db:
        assert (await db.get(Position, 2)).deleted_at is not None


async def test_custom_editor_updates_authorized_other_department_without_legacy_scope(world):
    await policy(world, edit=True)
    response = await world.request(
        "PUT",
        "/positions/2",
        role="employee",
        json={"dept_id": 2, "job_name": "已授权岗位"},
    )
    assert response.status_code == 200
    assert response.json()["data"]["job_name"] == "已授权岗位"

"""Current action grants apply to legacy and alternate entry points."""

import pytest

from app.models.governance import Role, RoleRule, UserRoleBinding
from app.models.mysql_models import User


async def enable(world, uid, grants):
    async with world.mysql() as db:
        role = Role(code="entry_operator", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=uid, role_id=role.id, scope_type="all"))
        for resource, action in grants:
            db.add(
                RoleRule(
                    role_id=role.id, resource=resource, action=action, effect="allow", scope_type="all"
                )
            )
        await db.commit()
    world.app.state.access_space_key = "entry-test"
    world.app.state.access_policy_ready = True


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("GET", "/users", None),
        (
            "POST",
            "/users",
            {
                "username": "unauthorized",
                "password": "Passphrase@2026",
                "display_name": "未授权",
                "role_code": "admin",
                "data_scope": "all",
            },
        ),
        ("PUT", "/users/2", {"display_name": "不应修改"}),
    ],
)
async def test_primary_admin_cannot_manage_accounts_without_current_governance(world, method, path, body):
    await enable(world, 1, [("skills", "read")])
    response = await world.request(method, path, role="admin", **({"json": body} if body else {}))
    assert response.status_code == 403
    async with world.mysql() as db:
        assert (await db.get(User, 2)).display_name != "不应修改"


async def test_custom_governance_reader_can_list_accounts_but_cannot_edit(world):
    await enable(world, 3, [("access_governance", "read")])
    assert (await world.request("GET", "/users", role="employee")).status_code == 200
    response = await world.request("PUT", "/users/2", role="employee", json={"display_name": "不应修改"})
    assert response.status_code == 403


async def test_skill_reader_cannot_toggle_skill(world):
    await enable(world, 2, [("skills", "read")])
    assert (await world.request("GET", "/skills", role="hr")).status_code == 200
    response = await world.request("PUT", "/skills/skill_training_plan", role="hr", json={"is_enabled": 0})
    assert response.status_code == 403


async def test_skill_training_entry_does_not_bypass_training_edit(world):
    await enable(world, 2, [("skills", "read"), ("talent_archive", "read"), ("training", "read")])
    response = await world.request(
        "POST", "/skills/skill_training_plan/execute", role="hr", json={"inputs": {"talent_id": 1}}
    )
    assert response.status_code == 403


async def test_training_diagnosis_uses_training_resource(world):
    await enable(world, 3, [("training", "read")])
    response = await world.request("GET", "/training/diagnosis/1", role="employee")
    assert response.status_code == 200
    assert response.json()["data"]["talent_id"] == 1


async def test_archive_read_alone_does_not_grant_training_diagnosis(world):
    await enable(world, 2, [("talent_archive", "read")])
    assert (await world.request("GET", "/training/diagnosis/1", role="hr")).status_code == 403


async def test_course_maintenance_requires_current_edit(world):
    await enable(world, 2, [("training", "read")])
    assert (await world.request("DELETE", "/training/courses/1", role="hr")).status_code == 403


async def test_semantic_search_filters_current_ids_before_vector_recall(world, monkeypatch):
    await enable(world, 3, [("talent_archive", "read")])
    seen = []

    async def search(collection, vector, filter="", **kwargs):
        seen.append(filter)
        return []

    monkeypatch.setattr(world.vectors, "search", search)
    response = await world.request(
        "POST",
        "/talents/semantic-search",
        role="employee",
        json={"query": "跨部门人才能力检索", "dept_id": 2},
    )
    assert response.status_code == 200
    assert "talent_id in [1, 2, 3]" in seen[0]
    assert "dept_id in [2]" in seen[0]

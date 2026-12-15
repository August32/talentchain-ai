"""Training routes must honor current grants without granting participation."""

from app.models.governance import Role, RoleRule, UserRoleBinding
from app.models.pgsql_models import TrainingPlan


async def training_reader(world):
    async with world.mysql() as db:
        role = Role(code="training_reader", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=3, role_id=role.id, scope_type="all"))
        db.add(
            RoleRule(role_id=role.id, resource="training", action="read", effect="allow", scope_type="all")
        )
        await db.commit()
    async with world.pg() as db:
        for tid in (1, 2, 3):
            db.add(
                TrainingPlan(
                    talent_id=tid,
                    plan_title=f"计划{tid}",
                    status="active",
                    weakness_diagnosis=[],
                    course_items_json=[{"course_id": 1}],
                )
            )
        await db.commit()
    world.app.state.access_space_key = "training-test"
    world.app.state.access_policy_ready = True


async def test_custom_training_read_scope_is_used_before_pagination(world):
    await training_reader(world)
    response = await world.request("GET", "/training/plans?page_size=2", role="employee")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["total"] == 3
    assert {row["talent_id"] for row in data["items"]} == {2, 3}


async def test_wide_read_grant_does_not_allow_learning_on_another_talent(world):
    await training_reader(world)
    response = await world.request(
        "POST", "/training/plans/2/checkin", role="employee", json={"course_id": 1}
    )
    assert response.status_code == 403
    async with world.pg() as db:
        row = await db.get(TrainingPlan, 2)
        assert row.progress_pct == 0
        assert "checked_in" not in row.course_items_json[0]

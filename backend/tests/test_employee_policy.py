"""Provisioned employee can read public policy without another employee's data."""

from app.core.security import create_access_token, hash_password
from app.models.governance import Role, RoleRule
from app.models.mysql_models import KBDocument, User
from app.services.access.provision import insert_accounts


async def test_default_employee_policy_entitlement_and_business_scope(world):
    async with world.mysql() as db:
        role = Role(code="employee", is_preset=True, status="active")
        db.add(role)
        await db.flush()
        for resource, scope in (("policy_kb", "all"), ("training", "self"), ("assessment", "self")):
            db.add(
                RoleRule(
                    role_id=role.id, resource=resource, action="read", effect="allow", scope_type=scope
                )
            )
        account = User(
            username="new_employee",
            display_name="新员工",
            role_code="employee",
            data_scope="self",
            password_hash=hash_password("Synthetic@2026"),
        )
        await insert_accounts(db, [account])
        db.add_all(
            KBDocument(
                doc_title=level,
                file_path="/synthetic.txt",
                file_ext="txt",
                visibility_level=level,
                index_status="ready",
                uploaded_by=2,
            )
            for level in ("public", "hr", "executive")
        )
        await db.commit()
        uid = account.id
    world.app.state.access_space_key = "employee-policy"
    world.app.state.access_policy_ready = True
    token, _ = create_access_token(
        user_id=uid,
        username="new_employee",
        display_name="新员工",
        role_code="employee",
        data_scope="self",
        auth_epoch=1,
    )
    headers = {"Authorization": "Bearer " + token}
    response = await world.client.get("/api/v1/kb/documents", headers=headers)
    assert response.status_code == 200
    assert [row["visibility_level"] for row in response.json()["data"]["items"]] == ["public"]
    assert (await world.client.get("/api/v1/training/diagnosis/1", headers=headers)).status_code == 403
    assert (await world.client.get("/api/v1/talents/1", headers=headers)).status_code == 403

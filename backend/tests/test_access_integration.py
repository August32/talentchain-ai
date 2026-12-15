"""Exercise the actual registered API using isolated Standard migration targets."""

import os
import secrets

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.database import get_mysql_db, get_pg_db
from app.core.security import decode_access_token, hash_password
from app.models.governance import AuthEpoch, Role, RoleRule, UserRoleBinding
from app.models.mysql_models import User
from app.services.access.provision import insert_accounts


async def test_missing_preset_prevents_partial_account(world):
    response = await world.request(
        "POST",
        "/users",
        role="admin",
        json={"username": "pending", "password": secrets.token_hex(12), "display_name": "待初始化"},
    )
    assert response.status_code == 503
    async with world.mysql() as db:
        assert await db.scalar(select(User.id).where(User.username == "pending")) is None


async def test_account_change_invalidates_previous_login(world):
    assert (await world.request("GET", "/auth/me", "employee")).status_code == 200
    response = await world.request("PUT", "/users/3", "admin", json={"dept_id": 2})
    assert response.status_code == 200
    assert (await world.request("GET", "/auth/me", "employee")).status_code == 403
    assert (await world.request("GET", "/capabilities", "employee")).status_code == 403
    async with world.mysql() as db:
        assert await db.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == 3)) == 2


async def test_missing_epoch_rejected_at_legacy_entry(uninitialized_world):
    res = await uninitialized_world.request("GET", "/auth/me", "employee")
    assert res.status_code == 403


@pytest.mark.skipif(os.getenv("TC_MIGRATION_DRILL") != "1", reason="requires disposable Docker instances")
async def test_access_on_migrated_pair(world):
    from test_standard_migrations import disposable, migrate

    async with disposable("mysql") as my, disposable("pgsql") as pg:
        for conn, branch in ((my, "mysql"), (pg, "pgsql")):
            await conn.run_sync(migrate, branch, branch + "@head")
            await conn.commit()

        factory = async_sessionmaker(my.engine, expire_on_commit=False)
        analytics = async_sessionmaker(pg.engine, expire_on_commit=False)

        async def mysql_session():
            async with factory() as db:
                yield db

        async def pg_session():
            async with analytics() as db:
                yield db

        world.app.dependency_overrides.update({get_mysql_db: mysql_session, get_pg_db: pg_session})
        world.app.state.access_space_key = "drill"
        password = secrets.token_hex(16)
        async with factory() as db:
            admin = User(
                username="drill_admin",
                display_name="演练",
                role_code="admin",
                data_scope="all",
                password_hash=hash_password(password),
            )
            await insert_accounts(db, [admin])
            role_id = await db.scalar(select(Role.id).where(Role.code == "admin"))
            db.add(
                RoleRule(
                    role_id=role_id,
                    resource="access_governance",
                    action="read",
                    effect="allow",
                    scope_type="all",
                )
            )
            await db.commit()

        async def login(name):
            response = await world.client.post(
                "/api/v1/auth/login",
                json={
                    "username": name,
                    "password": password,
                },
            )
            assert response.status_code == 200, response.text
            token = response.json()["data"]["access_token"]
            assert decode_access_token(token).auth_epoch == 1
            return {"Authorization": "Bearer " + token}

        headers = await login("drill_admin")
        response = await world.client.get("/api/v1/admin/roles", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["data"]["total"] == 4
        body = {"username": "drill_employee", "display_name": "演练员工", "password": password}
        created = await world.client.post("/api/v1/users", headers=headers, json=body)
        assert created.status_code == 200, created.text
        user_id = created.json()["data"]["id"]
        employee = await login("drill_employee")
        async with factory() as db:
            binding = await db.scalar(select(UserRoleBinding).where(UserRoleBinding.user_id == user_id))
            assert binding.scope_type == "self"
            assert (await db.get(Role, binding.role_id)).code == "employee"
            assert await db.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == user_id)) == 1
        response = await world.client.get("/api/v1/admin/roles", headers=employee)
        assert response.status_code == 403
        changed = await world.client.put(
            f"/api/v1/users/{user_id}", headers=headers, json={"role_code": "hr", "data_scope": "dept"}
        )
        assert changed.status_code == 200
        assert (await world.client.get("/api/v1/auth/me", headers=employee)).status_code == 403
        async with factory() as db:
            link = await db.scalar(select(UserRoleBinding).where(UserRoleBinding.user_id == user_id))
            assert link.scope_type == "dept"
            assert (await db.get(Role, link.role_id)).code == "hr"
            assert await db.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == user_id)) == 2

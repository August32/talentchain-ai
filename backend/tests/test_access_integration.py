"""Exercise the actual registered API using isolated Standard migration targets."""

import os
import secrets
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.database import get_mysql_db, get_pg_db
from app.core.security import decode_access_token, hash_password
from app.models.governance import AuthEpoch, Role, RoleRule, UserRoleBinding
from app.models.mysql_models import User
from app.models.pgsql_models import TalentArchive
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

        async def login(name, expected_epoch=1):
            response = await world.client.post(
                "/api/v1/auth/login",
                json={
                    "username": name,
                    "password": password,
                },
            )
            assert response.status_code == 200, response.text
            token = response.json()["data"]["access_token"]
            assert decode_access_token(token).auth_epoch == expected_epoch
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
        if os.getenv("TC_ACCESS_BROWSER_DRILL") == "1":
            await browser_login(world.app, password)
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

        await grant_round_trip(world.client, factory, analytics, password, login, headers)


async def grant_round_trip(client, factory, analytics, password, login, headers):
    """E11 synthetic drill: no production role mutations and no external services."""
    async with analytics() as db:
        person = TalentArchive(
            full_name="演练人才",
            dept_id=1,
            dept_name="演练部",
            job_id=1,
            job_name="演练岗位",
            phone="13812345671",
            person_status="candidate_pool",
        )
        db.add(person)
        await db.commit()
    async with factory() as db:
        reviewer = User(
            username="drill_executive",
            display_name="演练复核人",
            role_code="executive",
            data_scope="all",
            password_hash=hash_password(password),
        )
        await insert_accounts(db, [reviewer])
        roles = dict((await db.execute(select(Role.code, Role.id))).all())
        for code, resource, actions in [
            ("admin", "talent_archive", ("read",)),
            ("admin", "access_grant", ("apply", "read")),
            ("executive", "access_grant", ("read", "approve", "revoke")),
        ]:
            for action in actions:
                db.add(
                    RoleRule(
                        role_id=roles[code],
                        resource=resource,
                        action=action,
                        effect="allow",
                        scope_type="all",
                    )
                )
        await db.commit()
    reviewer_headers = await login("drill_executive")
    options = await client.get("/api/v1/admin/access-choices?kind=talent", headers=headers)
    assert options.status_code == 200
    assert options.json()["data"]["items"] == [{"object_id": person.id, "label": person.full_name}]
    now = datetime.now(UTC)
    params = {
        "purpose": "演练核对",
        "starts_at": (now - timedelta(minutes=1)).isoformat(),
        "expires_at": (now + timedelta(minutes=5)).isoformat(),
        "scope_snapshot": {
            "resource": "talent_archive",
            "object_ids": [person.id],
            "actions": ["read"],
            "scenarios": ["page"],
            "fields": ["phone"],
        },
    }
    url = "/api/v1/access-grants"
    apply_headers = headers | {"Idempotency-Key": "drill-create"}
    created = await client.post(url, headers=apply_headers, json=params)
    assert created.status_code == 200, created.text
    first = created.json()["data"]
    replayed = await client.post(url, headers=apply_headers, json=params)
    assert replayed.json()["data"]["id"] == first["id"]
    url += "/" + str(first["id"])
    read = {"object_id": person.id, "purpose": params["purpose"]}
    assert (await client.post(url + "/read", headers=headers, json=read)).status_code == 403

    async def decide(action, version):
        result = await client.post(
            url + "/actions",
            json={"action": action},
            headers=reviewer_headers | {"Idempotency-Key": action, "If-Match": f'"{version}"'},
        )
        assert result.status_code == 200, result.text
        return result.json()["data"]

    approved = await decide("approve", first["row_version"])
    assert approved["is_currently_active"]
    assert (await client.get(url, headers=headers)).status_code == 403
    fresh = await login("drill_admin", 2)
    detail = await client.post(url + "/read", headers=fresh, json=read)
    assert detail.status_code == 200, detail.text
    assert detail.headers["cache-control"] == "no-store"
    assert detail.json()["data"]["values"] == {"phone": person.phone}
    revoked = await decide("revoke", approved["row_version"])
    assert not revoked["is_currently_active"]
    assert (await client.post(url + "/read", headers=fresh, json=read)).status_code == 403
    current = await login("drill_admin", 3)
    assert (await client.post(url + "/read", headers=current, json=read)).status_code == 403


async def browser_login(app, password):
    """Opt-in after pnpm build. Serve the real SPA and API together on loopback."""
    import asyncio
    import socket
    from pathlib import Path

    import uvicorn
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    root = Path(__file__).resolve().parents[2]
    dist = root / "frontend/dist"
    assert (dist / "index.html").is_file()
    app.mount("/assets", StaticFiles(directory=dist / "assets"))

    @app.get("/login")
    async def login_page():
        return FileResponse(dist / "index.html")

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, lifespan="off", log_level="error"))
        task = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            async with asyncio.timeout(90):
                while not server.started:
                    if task.done():
                        await task
                        raise RuntimeError("server not started")
                    await asyncio.sleep(0.05)
                runner = await asyncio.create_subprocess_exec(
                    "node", "tests/access-live.mjs", str(port),
                    cwd=root / "frontend", stdin=asyncio.subprocess.PIPE,
                )
                try:
                    await runner.communicate(input=password.encode())
                    assert runner.returncode == 0
                finally:
                    if runner.returncode is None:
                        runner.terminate()
                        await runner.wait()
        finally:
            server.should_exit = True
            await task

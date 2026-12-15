"""Exercise the actual registered API using isolated Standard migration targets."""

import os
import secrets
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.database import get_mysql_db, get_pg_db
from app.core.exceptions import AppException
from app.core.security import decode_access_token, hash_password
from app.models.governance import AuthEpoch, Role, UserRoleBinding
from app.models.mysql_models import User
from app.models.pgsql_models import TalentArchive
from app.services.access.presets import appoint_hr_lead, initialize_empty_space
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
async def test_access_on_migrated_pair(world, tmp_path):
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
        world.app.state.access_policy_ready = True
        password = secrets.token_hex(16)
        async with factory() as db:
            admin = User(
                username="drill_admin",
                display_name="演练",
                role_code="admin",
                data_scope="all",
                password_hash=hash_password(password),
            )
            await initialize_empty_space(db)
            hr, lead, reviewer = [
                User(
                    username=name,
                    display_name=name,
                    role_code=role,
                    data_scope="all",
                    password_hash=hash_password(password),
                )
                for name, role in (
                    ("drill_hr", "hr"),
                    ("drill_lead", "hr"),
                    ("drill_executive", "executive"),
                )
            ]
            accounts = [admin, hr, lead, reviewer]
            if os.getenv("TC_ACCESS_BROWSER_DRILL") == "1":
                accounts.append(
                    User(
                        username="drill_other",
                        display_name="演练申请人",
                        role_code="admin",
                        data_scope="all",
                        password_hash=hash_password(password),
                    )
                )
            await insert_accounts(db, accounts)
            await appoint_hr_lead(db, lead.id)
            await db.commit()
        async with factory() as db:
            with pytest.raises(AppException):
                await initialize_empty_space(db)
            with pytest.raises(AppException):
                await appoint_hr_lead(db, admin.id)
            with pytest.raises(AppException):
                await appoint_hr_lead(db, lead.id)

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
        assert response.json()["data"]["total"] == 5
        for name, expected_epoch, approve in [
            ("drill_hr", 1, False),
            ("drill_lead", 2, True),
            ("drill_executive", 1, True),
            ("drill_admin", 1, False),
        ]:
            auth = await login(name, expected_epoch)
            caps = (await world.client.get("/api/v1/capabilities", headers=auth)).json()["data"]
            assert "access:v1" in caps["features"]
            assert ("access_grants:approve" in caps["actions"]) == approve
            assert ("access:roles" in caps["features"]) == (name == "drill_admin")
            assert ("nav:admin" in caps["features"]) == (name != "drill_hr")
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
        await grant_round_trip(world, analytics, login, headers, password, tmp_path)
        headers = await login("drill_admin", 3)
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


async def grant_round_trip(world, analytics, login, headers, password, tmp_path):
    """E11 synthetic drill: no production role mutations and no external services."""
    client = world.client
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
    reviewer_headers = await login("drill_executive")
    hr = await login("drill_hr")
    archive = f"/api/v1/talents/{person.id}"
    for identity in (headers, reviewer_headers):
        assert (await client.get(archive, headers=identity)).status_code == 403
    listing = await client.get("/api/v1/talents", headers=hr)
    assert listing.status_code == 200, listing.text
    assert listing.json()["data"]["items"][0]["phone"] == "138****5671"
    detail = await client.get(archive, headers=hr)
    assert detail.status_code == 200, detail.text
    assert detail.json()["data"]["phone"] == "138****5671"
    summary = await client.get("/api/v1/talents/summary", headers=hr)
    assert summary.json()["data"]["total"] == 1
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
    if os.getenv("TC_ACCESS_BROWSER_DRILL") == "1":
        await browser_login(world.app, password, tmp_path)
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

    lead_headers = await login("drill_lead", 2)
    pending = await client.get(url, headers=lead_headers)
    assert "approve" in pending.json()["data"]["available_actions"]
    assert (await client.get(url, headers=hr)).status_code == 403
    approved = await decide("approve", first["row_version"])
    assert approved["is_currently_active"]
    assert (await client.get(url, headers=headers)).status_code == 403
    fresh = await login("drill_admin", 2)
    assert (await client.get(archive, headers=fresh)).status_code == 403
    detail = await client.post(url + "/read", headers=fresh, json=read)
    assert detail.status_code == 200, detail.text
    assert detail.headers["cache-control"] == "no-store"
    assert detail.json()["data"]["values"] == {"phone": person.phone}
    revoked = await decide("revoke", approved["row_version"])
    assert not revoked["is_currently_active"]
    assert (await client.post(url + "/read", headers=fresh, json=read)).status_code == 403
    current = await login("drill_admin", 3)
    assert (await client.post(url + "/read", headers=current, json=read)).status_code == 403


async def browser_login(app, password, tmp_path):
    """Opt-in after pnpm build. Serve the real SPA and API together on loopback."""
    import asyncio
    import shutil
    import socket
    from pathlib import Path

    import uvicorn
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    root = Path(__file__).resolve().parents[2]
    # A separate Playwright preview may rebuild dist while the drill is running.
    dist = shutil.copytree(root / "frontend/dist", tmp_path / "drill-spa")
    assert (dist / "index.html").is_file()
    app.mount("/assets", StaticFiles(directory=dist / "assets"))

    @app.get("/talents")
    @app.get("/admin")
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
            async with asyncio.timeout(150):
                while not server.started:
                    if task.done():
                        await task
                        raise RuntimeError("server not started")
                    await asyncio.sleep(0.05)
                runner = await asyncio.create_subprocess_exec(
                    "node",
                    "tests/access-live.mjs",
                    str(port),
                    cwd=root / "frontend",
                    stdin=asyncio.subprocess.PIPE,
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

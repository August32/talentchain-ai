import os
from datetime import timedelta
from uuid import uuid4

import pytest
import pytest_asyncio
from redis.asyncio import Redis
from sqlalchemy import func, select

from app.core import standard as st
from app.core.config import get_settings
from app.core.security import create_access_token
from app.models.governance import AuthEpoch, ControlEvent, Task
from app.models.records import utc_now
from app.models.talent_history import AnalyticsEvent, ExecutionReceipt
from app.services.tasks import ledger as l
from app.workers.tasks import GROUP, consume, publish, schedule


@pytest_asyncio.fixture
async def world(world, operations_policy):
    async with world.mysql() as db:
        await operations_policy(db, 1)
        await db.commit()
    return world


async def write(world, path, body, key="one", version=1, method="POST", *, epoch=1):
    token = create_access_token(
        auth_epoch=epoch,
        user_id=1,
        username="admin1",
        display_name="admin",
        role_code="admin",
        dept_id=1,
        data_scope="all",
    )[0]
    return await world.client.request(
        method,
        "/api/v1" + path,
        json=body,
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": key, "If-Match": f'"{version}"'},
    )


async def test_accept_and_cancel(world):
    assert (await world.request("GET", "/backups")).status_code == 403
    assert (await world.request("GET", "/tasks?scope=all", "employee")).status_code == 403
    a = await write(world, "/backups", {})
    assert a.status_code == 200, a.text
    assert a.json()["data"] == (await write(world, "/backups", {})).json()["data"]
    assert (await write(world, "/backups", {"retention_days": 4})).json()["code"] == 40902
    tid = a.json()["data"]["task_id"]
    path = f"/tasks/{tid}"
    assert (await world.request("GET", path, "employee")).status_code == 403
    assert (await world.request("GET", path, "admin")).headers["etag"] == '"1"'
    path += "/actions"
    assert (await write(world, path, {"action": "cancel"}, version=9)).json()["code"] == 40902
    for _ in range(2):
        assert (await write(world, path, {"action": "cancel"})).json()["data"]["status"] == "cancelled"
    assert (await write(world, path, {"action": "retry"})).json()["code"] == 40902
    async with world.mysql() as db:
        assert not await l.claim(db, tid, "late")
        assert await db.scalar(select(func.count(Task.id))) == 1


async def test_schedule_and_revoke(world):
    params = {"enabled": True, "interval_hours": 24}
    url = "/backup-schedules/1"
    assert (await write(world, url, params, method="PUT")).json()["data"]["row_version"] == 2
    assert (await write(world, url, params, method="PUT")).json()["code"] == 40902
    async with world.mysql() as db:
        await schedule(db)
        await schedule(db)
        (await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 1))).epoch = 2
        await db.commit()
        t = (await db.scalars(select(Task))).one()
        assert await db.scalar(select(func.count(ControlEvent.id))) == 2
    await l.execute(world.mysql, world.pg, t.id, "one", None)
    assert (await world.request("GET", f"/tasks/{t.id}", "admin")).status_code == 403
    renewed = create_access_token(
        user_id=1, username="admin1", display_name="admin", role_code="admin", auth_epoch=2
    )[0]
    fresh = await world.client.get(f"/api/v1/tasks/{t.id}", headers={"Authorization": "Bearer " + renewed})
    assert fresh.json()["data"]["error_code"] == 40301
    async with world.mysql() as db:
        task = await db.get(Task, t.id)
        assert (
            await write(
                world, f"/tasks/{t.id}/actions", {"action": "retry"}, version=task.row_version, epoch=2
            )
        ).status_code == 403


async def test_partial_retry(world):
    async with world.mysql() as db:
        task = await l.enqueue(db, 1, "batch", "verify", [1, 2, 3])
        await db.commit()
    calls = []

    async def work(pg, t, item, key):
        calls.append(item)
        if calls == [1, 2]:
            raise OSError
        return str(item)

    await l.execute(world.mysql, world.pg, task.id, "one", work)
    path = f"/tasks/{task.id}"
    data = (await world.request("GET", path, "admin")).json()["data"]
    assert [data[k] for k in ("succeeded", "failed", "unexecuted")] == [1, 1, 1]
    assert (
        await write(world, path + "/actions", {"action": "retry"}, version=data["row_version"])
    ).status_code == 200
    await l.execute(world.mysql, world.pg, task.id, "two", work)
    assert calls == [1, 2, 2, 3]
    assert (await world.request("GET", path, "admin")).json()["data"]["progress"] == 100


@pytest.mark.skipif(os.getenv("TC_BACKUP_DRILL") != "1", reason="real Standard stream")
async def test_disconnect_then_reclaim(world):
    cfg = get_settings()
    st.validate(cfg)
    cache = Redis.from_url(cfg.redis_url, decode_responses=True)
    stream = st.PREFIX + "queue:drill:" + uuid4().hex
    calls = []

    async def work(pg, t, item, key):
        calls.append(item)
        return "result"

    async def disconnect():
        raise ConnectionResetError

    try:
        assert await cache.get(st.PREFIX + "space") == st.secrets()["STD_MARK"]
        async with world.mysql() as db:
            task = await l.enqueue(db, 1, "batch", "verify", [1])
            await db.commit()
            await publish(db, cache, stream)
        assert await cache.xlen(stream) == 1
        with pytest.raises(ConnectionResetError):
            await consume(world.mysql, world.pg, cache, "one", work, stream, disconnect)
        assert (await cache.xpending(stream, GROUP))["pending"] == 1
        async with world.mysql() as db:
            assert not await l.claim(db, task.id, "other")
            current = await db.get(Task, task.id)
            current.expires_at = utc_now() - timedelta(seconds=1)
            await db.commit()
        await consume(world.mysql, world.pg, cache, "two", work, stream, stale_ms=0)
        await cache.xadd(stream, {"task_id": task.id})
        await consume(world.mysql, world.pg, cache, "three", work, stream)
        assert not await cache.xlen(stream) and calls == [1]
        async with world.pg() as db:
            for model in (ExecutionReceipt, AnalyticsEvent):
                assert await db.scalar(select(func.count(model.id))) == 1
        async with world.mysql() as db:
            assert (await db.get(Task, task.id)).status == "succeeded"
    finally:
        await cache.delete(stream)
        await cache.aclose()


async def test_cancel_after_target_commit(world):
    async with world.mysql() as db:
        t = await l.enqueue(db, 1, "interrupted", "verify", [1, 2])
        await db.commit()

    async def work(pg, task, item, key):
        return "first"

    async def disconnect():
        raise ConnectionResetError

    with pytest.raises(ConnectionResetError):
        await l.execute(world.mysql, world.pg, t.id, "lost", work, disconnect)
    path = f"/tasks/{t.id}"
    version = (await world.request("GET", path, "admin")).json()["data"]["row_version"]
    response = await write(world, path + "/actions", {"action": "cancel"}, version=version)
    assert response.json()["data"]["status"] == "cancelled"
    result = (await world.request("GET", path, "admin")).json()["data"]
    assert result["result_refs"] == ["first"] and result["progress"] == 50 and result["unexecuted"] == 1


@pytest.mark.skipif(os.getenv("TC_BACKUP_DRILL") != "1", reason="two disposable databases")
async def test_real_concurrent_replay(operations_policy):
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.models import MySQLBase, PgSQLBase
    from app.models.mysql_models import User
    from app.models.pgsql_models import ChatSession
    from app.services.tasks.backup import stats
    from app.services.tasks.drill import disposable

    async with disposable("mysql") as (_, my), disposable("pgsql") as (_, pg):
        for engine, base in [(my, MySQLBase), (pg, PgSQLBase)]:
            async with engine.begin() as conn:
                await conn.run_sync(base.metadata.create_all)
        mysql = async_sessionmaker(my, expire_on_commit=False)
        pgsql = async_sessionmaker(pg, expire_on_commit=False)
        async with mysql() as db:
            actor = User(
                username="synthetic",
                display_name="synthetic",
                password_hash="disabled",
                role_code="admin",
                data_scope="all",
            )
            db.add(actor)
            await db.flush()
            db.add(AuthEpoch(user_id=actor.id, epoch=1))
            await operations_policy(db, actor.id)
            await db.commit()

        async def submit():
            async with mysql() as db:
                t = await l.enqueue(db, actor.id, "concurrent", "verify", [1])
                await db.commit()
                return t.id

        a, b = await asyncio.gather(submit(), submit())
        assert a == b

        async def write_result(db, t, item, key):
            db.add(ChatSession(user_id=t.actor_id, session_type="ask_data", title="synthetic"))
            return "test"

        async def disconnect():
            raise ConnectionResetError

        with pytest.raises(ConnectionResetError):
            await l.execute(mysql, pgsql, a, "first", write_result, disconnect)
        async with mysql() as db:
            t = await db.get(Task, a)
            t.expires_at = utc_now() - timedelta(seconds=1)
            await db.commit()
        await asyncio.gather(*(l.execute(mysql, pgsql, a, h, write_result) for h in ["second", "third"]))
        async with pgsql() as db:
            for model in [ChatSession, ExecutionReceipt, AnalyticsEvent]:
                assert await db.scalar(select(func.count(model.id))) == 1
            await stats(db, PgSQLBase, True)
        async with mysql() as db:
            assert (await db.get(Task, a)).status == "succeeded"
            await stats(db, MySQLBase, True)


async def test_backup_operations_and_schedule_view(world, monkeypatch, tmp_path):
    from app.models.governance import BackupManifest
    from app.services.tasks import backup

    schedule_data = (await world.request("GET", "/backups", "admin")).json()["data"]["schedule"]
    assert schedule_data["enabled"] is False and schedule_data["row_version"] == 1
    assert (
        await write(world, "/backup-schedules/1", {"interval_hours": 12, "enabled": True}, method="PUT")
    ).status_code == 200
    config = (await world.request("GET", "/backups", "admin")).json()["data"]["schedule"]
    assert config["enabled"] and config["interval_hours"] == 12 and config["row_version"] == 2
    assert (await write(world, "/backups", {"target": "outside"})).status_code == 400
    async with world.mysql() as db:
        item = BackupManifest(
            backup_key="a" * 64,
            snapshots={},
            watermarks={},
            checkpoints={},
            pending_tasks={},
            model_versions={},
            template_versions={},
            workflow_versions={},
            files={},
            index_sources={},
            checksum="b" * 64,
            expires_at=utc_now() + timedelta(days=1),
        )
        db.add(item)
        await db.commit()
    path = f"/backups/{item.id}/actions"
    assert (await write(world, path, {"action": "expire"})).status_code == 400
    assert (await write(world, path, {"action": "restore"})).status_code == 400
    a = await write(world, path, {"action": "verify"})
    assert a.status_code == 200
    assert (await write(world, path, {"action": "restore_drill"})).json()["code"] == 40902
    tid = a.json()["data"]["task_id"]
    monkeypatch.setattr(backup, "ROOT", tmp_path)
    await l.execute(world.mysql, world.pg, tid, "worker", backup.handler(world.mysql))
    result = (await world.request("GET", f"/tasks/{tid}", "admin")).json()["data"]
    assert result["status"] == "failed" and result["error_code"] == 50302
    items = (await world.request("GET", "/tasks?scope=all&status=failed", "admin")).json()["data"]
    assert items["total"] == 1 and items["items"][0]["task_id"] == tid

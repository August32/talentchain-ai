"""TC-721. Set TC_SIMULATION_DRILL=1 to also run against disposable migrated DBs."""

import os
import secrets
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import replace
from datetime import date, timedelta

import pytest
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core import standard as st
from app.core.security import create_access_token
from app.models import (
    AssessmentTask,
    AuditLog,
    Department,
    GrowthEvent,
    HITLApproval,
    KBDocument,
    MySQLBase,
    PgSQLBase,
    Position,
    TalentArchive,
    TrainingPlan,
    User,
)
from app.models.governance import (
    ApprovalStep,
    AuthEpoch,
    PolicyChunk,
    PolicyVersion,
    Role,
    SimulationEvent,
    SimulationRun,
    Task,
)
from app.models.records import utc_now
from app.models.talent_history import (
    AnalyticsEvent,
    CareerEvent,
    Certificate,
    ExecutionReceipt,
    PerformanceRecord,
    Project,
    ProjectMember,
)
from app.services.seed_service import Scale, enterprise
from app.services.storage_service import LocalStorageAdapter
from app.services.tasks import ledger
from app.workers.simulation import pointer
from app.workers.simulation.space import Space
from app.workers.simulation.worker import execute

BASE = {"seed": 721, "base_date": "2026-12-14"}
SMALL = {
    **BASE,
    "scale": {"employees": 8, "candidates": 5, "departments": 2, "positions": 4, "policies": 7},
}


def test_default_keys_and_seed():
    first = enterprise(721, date(2026, 12, 14), Scale())
    assert first == enterprise(721, date(2026, 12, 14), Scale())
    assert first.fingerprint() != enterprise(722, date(2026, 12, 14), Scale()).fingerprint()
    assert len({p.name for p in first.people}) == len({p.key for p in first.people}) == 1500
    assert len({p.job for p in first.people if p.job is not None}) == 50
    assert len(first.departments) == 15 and len(first.policies) == 70


def fixture_schema(conn, branch, base):
    base.metadata.create_all(conn)
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    context = MigrationContext.configure(conn, opts={"version_table": "alembic_version_" + branch})
    context.stamp(script, branch + "@head")


@asynccontextmanager
async def target(root, name, *, real=False):
    marker = name + ":" + secrets.token_hex(20)
    storage = LocalStorageAdapter(root / name)
    (storage.root_dir / ".space").write_text(marker)
    async with AsyncExitStack() as stack:
        factories = []
        for branch, base in (("mysql", MySQLBase), ("pgsql", PgSQLBase)):
            if real:
                from test_standard_migrations import disposable, migrate

                conn = await stack.enter_async_context(disposable(branch))
                await conn.run_sync(migrate, branch, branch + "@head")
                engine = conn.engine
            else:
                engine = create_async_engine(f"sqlite+aiosqlite:///{root / name / branch}")
                stack.push_async_callback(engine.dispose)
                conn = await stack.enter_async_context(engine.connect())
                await conn.run_sync(fixture_schema, branch, base)
                if branch == "mysql":
                    await conn.execute(
                        Role.__table__.insert(),
                        [
                            dict(code=code, is_preset=True, status="active")
                            for code in ("admin", "executive", "employee", "hr")
                        ],
                    )
            await conn.run_sync(st.metadata.create_all)
            await conn.execute(st.marks.insert().values(key_id=marker))
            await conn.commit()
            factories.append(async_sessionmaker(engine, expire_on_commit=False))
        yield Space(*factories, storage, marker)


@pytest.fixture
async def api(world, monkeypatch, operations_policy):
    async with world.mysql() as db:
        await operations_policy(db, 1)
        await db.commit()
    monkeypatch.setenv("TC_STANDARD", "m0")
    token = create_access_token(
        auth_epoch=1,
        user_id=1,
        username="admin1",
        display_name="admin",
        role_code="admin",
        dept_id=1,
        data_scope="all",
    )[0]

    async def send(body=None, run=None, key="create", *, status=200, version=None, renewed=None):
        path = "/api/v1/simulations"
        headers = {"Authorization": "Bearer " + (renewed or token)}
        if run:
            path += f"/{run['id']}"
            if body:
                path += "/actions"
                headers["If-Match"] = version or f'"{run["row_version"]}"'
        if key:
            headers["Idempotency-Key"] = key
        res = await world.client.request("POST" if body else "GET", path, json=body, headers=headers)
        assert res.status_code == status, res.text
        if status != 200:
            return res.json()["code"]
        data = res.json()["data"]
        assert res.headers["ETag"] == f'"{data["row_version"]}"'
        return data

    return send


async def counts(db, *models):
    return [await db.scalar(select(func.count(m.id))) for m in models]


async def readback(space, scale):
    async with space.mysql() as db, space.pgsql() as pg:
        assert await counts(db, Department, Position, KBDocument) == [
            scale.departments,
            scale.positions,
            scale.policies,
        ]
        assert (
            await counts(db, PolicyVersion, PolicyChunk) == [scale.policies + (scale.policies + 4) // 5] * 2
        )
        assert await db.scalar(select(PolicyVersion.id).where(PolicyVersion.repealed_at.is_not(None)))
        for doc in await db.scalars(select(KBDocument)):
            assert doc.doc_title in space.storage.read_bytes(doc.file_path).decode()
            version = await db.get(PolicyVersion, doc.current_version_id)
            assert version.status == "active" and version.visibility == doc.visibility_level
        n = scale.employees + scale.candidates
        assert await counts(
            pg,
            TalentArchive,
            ProjectMember,
            Certificate,
            PerformanceRecord,
            AssessmentTask,
            TrainingPlan,
            ExecutionReceipt,
            AnalyticsEvent,
        ) == [n, n, n, scale.employees, scale.employees, scale.employees, 1, 1]
        assert await counts(pg, CareerEvent) == [scale.employees * 2]
        positions = dict((await db.execute(select(Position.id, Position.job_name))).all())
        users = dict((await db.execute(select(User.id, User.username))).all())
        rows = (
            await pg.execute(
                select(TalentArchive, Project.code, ProjectMember.end_date, Certificate.valid_from)
                .join(ProjectMember, ProjectMember.talent_id == TalentArchive.id)
                .join(Project, Project.id == ProjectMember.project_id)
                .join(Certificate, Certificate.talent_id == TalentArchive.id)
                .order_by(TalentArchive.email)
            )
        ).all()
        assert len(rows) == n
        relations = []
        for t, project, end, issued in rows:
            assert end < issued < date.fromisoformat(BASE["base_date"])
            if t.person_status == "in_service":
                assert positions[t.job_id] == t.job_name and users[t.user_id] == t.email.split("@")[0]
            else:
                assert t.person_status == "candidate_pool" and t.job_id is t.dept_id is t.user_id is None
            relations.append(
                (t.email, t.full_name, t.person_status, t.dept_name, t.job_name, project, end, issued)
            )
        assert sum(r[2] == "in_service" for r in relations) == scale.employees
        return relations


async def exercise(world, api, first, second, config):
    async def resolve(name):
        return {"demo-1": first, "demo-2": second}[name]

    async def finish(run):
        await execute(world.mysql, run["task"]["task_id"], resolve)
        result = await api(run=run)
        assert result["task"]["status"] == "succeeded", result
        return result

    initial = await api(config)
    assert initial["source"] == "synthetic" and initial["status"] == "queued"
    assert await api(config) == initial
    active = await finish(initial)
    assert active["status"] == "running" and active["cursor_no"] == 0
    scale = Scale(**config.get("scale", {}))
    original = await readback(first, scale)
    assert active["relationship_digest"] == enterprise(721, date(2026, 12, 14), scale).fingerprint()
    events = []
    for i in range(3):
        active = await finish(await api({"action": "advance"}, active, f"a{i}"))
        events.append(active["virtual_at"])
    assert active["cursor_no"] == 3 and active["approval_count"] == 2
    assert [event["status"] for event in active["events"]] == [
        "waiting_approval",
        "completed",
        "waiting_approval",
        "pending",
    ]
    assert active["task"]["succeeded"] == 1 and not active["task"]["actions"]
    assert all("approval_id" not in event for event in active["events"])
    assert events == [f"2026-12-{day}T00:00:00Z" for day in range(15, 18)]
    queued = await api({"action": "advance"}, active, "pause-me")
    paused = await api({"action": "pause"}, queued, "pause")
    assert paused["status"] == "paused"
    await execute(world.mysql, queued["task"]["task_id"], resolve)
    assert await api(run=paused) == paused
    old = await api({"action": "advance"}, paused, "stale")
    new = await api({"action": "reset"}, old, "reset")
    assert new["space"] != old["space"]
    fresh = await finish(new)
    replay = await api({"action": "reset"}, old, "reset")
    assert replay == fresh
    assert fresh["cursor_no"] == 0 and fresh["relationship_digest"] == active["relationship_digest"]
    assert await readback(second, scale) == original
    archived = await api(run=old)
    assert len(archived["events"]) == archived["cursor_no"]
    assert archived["status"] == "archived" and archived["approval_count"] == 2
    assert await api({"action": "advance"}, archived, "later", status=409) == 40902

    # Simulate redelivery even if a transport incorrectly re-queues the cancelled task.
    async with world.mysql() as db:
        task = await db.get(Task, old["task"]["task_id"])
        assert task.status == "cancelled"
        task.status = "queued"
        await db.commit()

    async def unexpected(name):
        pytest.fail(f"stale task opened {name}")

    await execute(world.mysql, task.id, unexpected)
    async with world.mysql() as db:
        assert (await db.get(Task, task.id)).status == "cancelled"
        assert (await pointer(db)).object_id == fresh["id"]
        assert await counts(db, SimulationRun, AuditLog) == [2, 8]
    async with first.mysql() as db, first.pgsql() as pg:
        assert await counts(db, HITLApproval, ApprovalStep) == [2, 2]
        assert await counts(pg, GrowthEvent, TrainingPlan) == [1, scale.employees]
        assert await counts(pg, ExecutionReceipt, AnalyticsEvent) == [2, 2]
        for approval in await db.scalars(select(HITLApproval)):
            assert approval.status == "pending" and approval.template_id
            talent = await pg.get(TalentArchive, approval.target_talent_id)
            assert talent.talent_level == approval.before_snapshot["level"]
        before = [
            (e.business_key, e.action, e.scheduled_at)
            for e in await db.scalars(
                select(SimulationEvent)
                .where(SimulationEvent.event_no > 0)
                .order_by(SimulationEvent.event_no)
            )
        ]
    async with second.mysql() as db, second.pgsql() as pg:
        assert await counts(db, HITLApproval) == [0] and await counts(pg, GrowthEvent) == [0]
    for i in range(3):
        fresh = await finish(await api({"action": "advance"}, fresh, f"a{i}"))
    async with second.mysql() as db:
        after = [
            (e.business_key, e.action, e.scheduled_at)
            for e in await db.scalars(
                select(SimulationEvent)
                .where(SimulationEvent.event_no > 0)
                .order_by(SimulationEvent.event_no)
            )
        ]
        assert before == after


async def test_replay_and_reset(world, api, tmp_path):
    async with target(tmp_path, "demo-1") as first, target(tmp_path, "demo-2") as second:
        await exercise(world, api, first, second, SMALL)


@pytest.mark.skipif(
    os.getenv("TC_SIMULATION_DRILL") != "1", reason="requires disposable MySQL/PostgreSQL pairs"
)
async def test_real_default_scale(world, api, tmp_path):
    async with (
        target(tmp_path, "demo-1", real=True) as first,
        target(tmp_path, "demo-2", real=True) as second,
    ):
        # Move sequences in the second pair so equality cannot depend on generated IDs.
        async with second.mysql() as db, second.pgsql() as pg:
            for session, row in (
                (db, Department(dept_code="offset", dept_name="offset")),
                (pg, TalentArchive(full_name="offset")),
            ):
                session.add(row)
                await session.flush()
                await session.delete(row)
                await session.commit()
        await exercise(world, api, first, second, BASE)
        async with first.pgsql() as a, second.pgsql() as b:
            minimum = select(func.min(TalentArchive.id))
            assert await a.scalar(minimum) != await b.scalar(minimum)


async def test_authority_preconditions_and_replay(world, api):
    for role in ("employee", "executive", "hr"):
        assert (await world.request("GET", "/simulations/1", role)).status_code == 403
    for invalid in (
        {"seed": True},
        {"seed": 2**53},
        {"scale": {"employees": -1}},
        {"space": "exceptions"},
        {"scale": {"positions": 1, "departments": 5}},
    ):
        assert await api({**BASE, **invalid}, status=400) == 40001
    assert await api(BASE, key=None, status=400) == 40001
    queued = await api(BASE)
    assert await api(SMALL, status=409) == 40902
    assert await api({"action": "reset"}, queued, "busy", status=409) == 40902
    async with world.mysql() as db:
        (await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 1))).epoch = 2
        await db.commit()

    async def unexpected(name):
        pytest.fail("revoked worker accessed " + name)

    await execute(world.mysql, queued["task"]["task_id"], unexpected)
    assert await api(run=queued, status=403) == 40301
    fresh = create_access_token(
        user_id=1, username="admin1", display_name="admin", role_code="admin", auth_epoch=2
    )[0]
    assert (await api(run=queued, renewed=fresh))["status"] == "failed"
    async with world.mysql() as db:
        task = await db.get(Task, queued["task"]["task_id"])
        assert task.error_code == "40301"
        (await db.get(User, 1)).data_scope = "self"
        await db.commit()
    assert await api(BASE, status=403, renewed=fresh) == 40301


async def test_wrong_space_is_not_a_reset(world, api, tmp_path):
    async with target(tmp_path, "demo-1") as first, target(tmp_path, "demo-2") as second:

        async def resolve(name):
            if name == "demo-1":
                return first
            return replace(second, pgsql=first.pgsql)

        old = await api(SMALL)
        await execute(world.mysql, old["task"]["task_id"], resolve)
        old = await api(run=old)
        assert await api({"action": "advance"}, old, "stale", status=409, version='"1"') == 40902
        assert await api({"action": "advance", "seed": 5}, old, "invalid", status=400) == 40001
        new = await api({"action": "reset", "seed": 0}, old, "reset")
        assert new["seed"] == 0
        await execute(world.mysql, new["task"]["task_id"], resolve)
        assert (await api(run=new))["status"] == "failed"
        async with world.mysql() as db, second.mysql() as my:
            assert (await pointer(db)).object_id == old["id"]
            assert await counts(my, Department, SimulationRun) == [0, 0]


async def test_recover_analytics_commit(world, api, tmp_path, monkeypatch):
    async with target(tmp_path, "demo-1") as first:

        async def resolve(name):
            return first

        original = ledger.effect

        async def disconnect(*args):
            await original(*args)
            raise ConnectionResetError

        queued = await api(SMALL)
        tid = queued["task"]["task_id"]
        with monkeypatch.context() as patch:
            patch.setattr(ledger, "effect", disconnect)
            await execute(world.mysql, tid, resolve)
        async with world.mysql() as db:
            task = await db.get(Task, tid)
            assert task.status == "retrying"
            task.expires_at = utc_now() - timedelta(seconds=1)
            assert (await pointer(db)).object_id == 0
            await db.commit()
        await execute(world.mysql, tid, resolve)
        assert (await api(run=queued))["status"] == "running"
        await readback(first, Scale(**SMALL["scale"]))


@pytest.mark.skipif(os.getenv("TC_SIMULATION_DRILL") != "1", reason="requires Standard Redis")
async def test_stream_delivery(world, api, tmp_path, monkeypatch):
    from redis.asyncio import Redis

    from app.core.config import get_settings
    from app.workers.simulation import worker

    settings = get_settings()
    st.validate(settings)
    stream = worker.STREAM + ":drill:" + secrets.token_hex(15)
    monkeypatch.setattr(worker, "STREAM", stream)
    async with (
        target(tmp_path, "demo-1") as space,
        Redis.from_url(settings.redis_url, decode_responses=True, socket_timeout=5) as cache,
    ):
        assert await cache.get(st.PREFIX + "space") == st.secrets()["STD_MARK"]

        async def resolve(name):
            assert name == "demo-1"
            return space

        run = await api(SMALL)
        await cache.xgroup_create(stream, worker.GROUP, id="0", mkstream=True)
        try:
            await cache.expire(stream, 300)
            await worker.tick(world.mysql, cache, resolve, "first")
            assert (await api(run=run))["status"] == "running"
            await cache.xadd(stream, {"task_id": run["task"]["task_id"]})
            await worker.tick(world.mysql, cache, resolve, "second")
            assert await cache.xlen(stream) == 0
            assert (await cache.xpending(stream, worker.GROUP))["pending"] == 0
            await readback(space, Scale(**SMALL["scale"]))
        finally:
            await cache.delete(stream)


@pytest.mark.skipif(os.getenv("TC_SIMULATION_DRILL") != "1", reason="requires disposable control database")
async def test_concurrent_submission(world, api, tmp_path, operations_policy):
    import asyncio

    from test_standard_migrations import disposable, migrate

    from app.core.database import get_mysql_db

    async with disposable("mysql") as conn, target(tmp_path, "demo-1") as space:
        await conn.run_sync(migrate, "mysql", "mysql@head")
        await conn.commit()
        control = async_sessionmaker(conn.engine, expire_on_commit=False)
        async with control() as db:
            db.add(
                User(
                    username="admin1",
                    display_name="admin",
                    role_code="admin",
                    data_scope="all",
                    password_hash="!",
                )
            )
            await db.flush()
            db.add(AuthEpoch(user_id=1, epoch=1))
            await operations_policy(db, 1)
            await db.commit()

        async def session():
            async with control() as db:
                yield db

        async def resolve(name):
            assert name == "demo-1"
            return space

        world.app.dependency_overrides[get_mysql_db] = session
        one, two = await asyncio.gather(api(SMALL), api(SMALL))
        assert one == two
        tid = one["task"]["task_id"]
        await asyncio.gather(execute(control, tid, resolve), execute(control, tid, resolve))
        active = await api(run=one)
        assert active["status"] == "running"

        async def advance():
            return await api({"action": "advance"}, active, "step")

        a, b = await asyncio.gather(advance(), advance())
        assert a == b
        await execute(control, a["task"]["task_id"], resolve)
        assert (await api(run=one))["cursor_no"] == 1
        async with control() as db:
            assert await counts(db, SimulationRun, Task, AuditLog) == [1, 2, 2]

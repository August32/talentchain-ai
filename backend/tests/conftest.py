import json
import re
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy import BigInteger
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles

from app.core.config import Settings
from app.core.database import get_mysql_db, get_pg_db, get_pg_readonly_db
from app.core.security import create_access_token, hash_password
from app.models.base import MySQLBase, PgSQLBase
from app.models.mysql_models import Department, Position, SkillComponent, TrainingCourse, User
from app.models.pgsql_models import TalentArchive


@compiles(BigInteger, "sqlite")
def sqlite_bigint(type, compiler, **kw):
    return "INTEGER"


class RedisMemory:
    def __init__(self):
        self.data = {}

    async def get(self, key):
        return self.data.get(key)

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.data:
            return False
        self.data[key] = value
        return True

    async def eval(self, script, numkeys, key, token):
        if self.data.get(key) == token:
            self.data.pop(key, None)
            return 1
        return 0

    async def setex(self, key, ttl, value):
        self.data[key] = value

    async def hset(self, key, mapping=None, **kwargs):
        self.data.setdefault(key, {}).update(mapping or {})

    async def hgetall(self, key):
        return self.data.get(key, {})

    async def delete(self, *keys):
        for key in keys:
            self.data.pop(key, None)

    async def expire(self, *args):
        pass

    async def incr(self, key):
        self.data[key] = self.data.get(key, 0) + 1
        return self.data[key]


class MemoryVectors:
    def __init__(self):
        self.rows = {}

    async def upsert(self, collection, rows, auto_id=False):
        target = self.rows.setdefault(collection, {})
        pk = {
            "col_talent_resumes": "talent_id",
            "col_job_models": "job_id",
            "col_policy_chunks": "chunk_id",
            "col_vanna_training": "sample_id",
            "col_exam_questions": "question_id",
        }[collection]
        for row in rows:
            row = dict(row)
            if auto_id:
                row[pk] = max(target, default=0) + 1
            target[row[pk]] = row

    async def query(self, collection, filter="", fields=None):
        rows = list(self.rows.get(collection, {}).values())
        for field, value in re.findall(r"(\w+)\s*==\s*(\d+)", filter):
            rows = [r for r in rows if r.get(field) == int(value)]
        for field, values in re.findall(r"(\w+)\s+in\s+(\[[^]]*\])", filter):
            rows = [r for r in rows if r.get(field) in json.loads(values)]
        return rows

    async def search(self, collection, vector, filter="", limit=15, fields=None):
        rows = await self.query(collection, filter)
        return sorted(
            [{**r, "score": sum(a * b for a, b in zip(vector, r["embedding"], strict=True))} for r in rows],
            key=lambda r: -r["score"],
        )[:limit]

    async def delete(self, collection, filter):
        removed = await self.query(collection, filter)
        for pk, row in list(self.rows.get(collection, {}).items()):
            if row in removed:
                del self.rows[collection][pk]


@pytest_asyncio.fixture
async def uninitialized_world(tmp_path, monkeypatch):
    from app.ai import llm_gateway
    from app.ai.rag import vectors
    from app.main import create_app
    from app.services import context, workflow_service

    engines = [create_async_engine(f"sqlite+aiosqlite:///{tmp_path / (n + '.db')}") for n in ("m", "p")]
    for engine, base in zip(engines, (MySQLBase, PgSQLBase), strict=True):
        async with engine.begin() as conn:
            await conn.run_sync(base.metadata.create_all)
    mf, pf = [async_sessionmaker(e, expire_on_commit=False) for e in engines]

    async def mysql():
        async with mf() as db:
            yield db

    async def pg():
        async with pf() as db:
            yield db

    settings = Settings(ai_mock_mode="true", storage_root=str(tmp_path / "storage"))
    redis, store, saver = RedisMemory(), MemoryVectors(), InMemorySaver()

    @asynccontextmanager
    async def checkpointer():
        yield saver

    monkeypatch.setattr(workflow_service, "checkpointer", checkpointer)
    monkeypatch.setattr(context, "get_redis", lambda: redis)
    monkeypatch.setattr(context, "get_vectors", lambda: store)
    monkeypatch.setattr(context, "get_settings", lambda: settings)
    monkeypatch.setattr(vectors, "get_vectors", lambda: store)
    monkeypatch.setattr(llm_gateway, "get_settings", lambda: settings)
    monkeypatch.setattr(llm_gateway, "get_mysql_db", mysql)
    import app.core.security as security
    import app.services.storage_service as storage

    monkeypatch.setattr(security, "get_redis", lambda: redis)
    monkeypatch.setattr(storage, "get_settings", lambda: settings)
    password = hash_password("Talent@2026")
    async with mf() as db:
        db.add_all(
            [
                Department(id=1, dept_code="rd", dept_name="研发部"),
                Department(id=2, dept_code="hr", dept_name="人事部"),
            ]
        )
        await db.flush()
        for id, role, scope in [
            (1, "admin", "all"),
            (2, "hr", "all"),
            (3, "employee", "self"),
            (4, "executive", "all"),
            (5, "hr", "dept"),
        ]:
            db.add(
                User(
                    id=id,
                    username=f"{role}{id}",
                    password_hash=password,
                    display_name=role,
                    role_code=role,
                    dept_id=1,
                    data_scope=scope,
                )
            )
        db.add(
            Position(
                id=1,
                dept_id=1,
                job_name="AI工程师",
                jd_raw_text="AI系统建设与Python工程实践",
                target_headcount=3,
                min_education="本科",
                min_work_years=3,
                required_skills_json=["Python"],
                standard_radar_json={"专业技术": 80, "业务理解": 80},
            )
        )
        for id, dim in [(1, "专业技术"), (2, "业务理解")]:
            db.add(
                TrainingCourse(
                    id=id,
                    course_title=dim + "进阶",
                    target_dimension=dim,
                    resource_url="https://example.com/course",
                    course_summary=dim + "实践方法与岗位案例",
                )
            )
        for code in [
            "skill_resume_parse",
            "skill_semantic_search",
            "skill_adaptive_exam",
            "skill_job_match",
            "skill_training_plan",
            "skill_vanna_ask",
            "skill_policy_rag",
            "dify_workflow_runner",
        ]:
            db.add(SkillComponent(skill_code=code, skill_name=code))
        await db.commit()
    async with pf() as db:
        for id, dept, uid, years in [(1, 1, 3, 5), (2, 2, None, 8), (3, 1, None, 1)]:
            db.add(
                TalentArchive(
                    id=id,
                    full_name=f"人才{id}",
                    dept_id=dept,
                    dept_name="研发部" if dept == 1 else "人事部",
                    job_id=1,
                    job_name="AI工程师",
                    phone=f"1381234567{id}",
                    user_id=uid,
                    person_status="in_service" if uid else "candidate_pool",
                    work_years=years,
                    profile_tags={"skills": ["Python"]},
                    radar_scores={"专业技术": 70, "业务理解": 50},
                )
            )
        await db.commit()
    app = create_app()
    app.dependency_overrides.update({get_mysql_db: mysql, get_pg_db: pg, get_pg_readonly_db: pg})
    tokens = {
        role: create_access_token(
            auth_epoch=1,
            user_id=id,
            username=f"{role}{id}",
            display_name=role,
            role_code=role,
            dept_id=1,
            data_scope="dept" if id == 5 else "self" if id == 3 else "all",
        )[0]
        for id, role in [(1, "admin"), (2, "hr"), (3, "employee"), (4, "executive")]
    }
    tokens["dept_hr"] = create_access_token(
        auth_epoch=1,
        user_id=5,
        username="hr5",
        display_name="hr",
        role_code="hr",
        dept_id=1,
        data_scope="dept",
    )[0]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:

        async def request(method, path, role="hr", **kwargs):
            return await client.request(
                method, "/api/v1" + path, headers={"Authorization": "Bearer " + tokens[role]}, **kwargs
            )

        yield SimpleNamespace(
            request=request,
            client=client,
            mysql=mf,
            pg=pf,
            redis=redis,
            vectors=store,
            saver=saver,
            settings=settings,
            app=app,
        )
    for engine in engines:
        await engine.dispose()


@pytest_asyncio.fixture
async def world(uninitialized_world):
    from app.models.governance import AuthEpoch

    async with uninitialized_world.mysql() as db:
        db.add_all(AuthEpoch(user_id=i, epoch=1) for i in range(1, 6))
        await db.commit()
    return uninitialized_world


@pytest_asyncio.fixture
async def operations_policy():
    async def provision(db, actor_id):
        from app.models.governance import Role, RoleRule, UserRoleBinding

        role = Role(code="test_operations_" + str(actor_id), is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=actor_id, role_id=role.id, scope_type="all"))
        for action in ("read", "manage"):
            db.add(
                RoleRule(
                    role_id=role.id, resource="operations", action=action, effect="allow", scope_type="all"
                )
            )
        await db.flush()

    return provision

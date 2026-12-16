"""Actual Standard databases, Redis stream, independent Worker process and Neo4j."""

import asyncio
import hashlib
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine


@pytest.mark.skipif(os.getenv("TC_GRAPH_WORKER") != "1", reason="requires coordinator-started Graph")
async def test_real_graph_worker_process_synthetic_job():
    from neo4j import AsyncGraphDatabase
    from redis.asyncio import Redis

    from app.ai.graph import entity_key
    from app.ai.graph.adapter import GraphAdapter
    from app.ai.milvus_init import STANDARD_SPACE
    from app.core import standard as st
    from app.core.config import get_settings
    from app.core.security import CurrentUser
    from app.models.governance import (
        AuthEpoch,
        ControlEvent,
        Role,
        RoleRule,
        SyncState,
        Task,
        UserRoleBinding,
    )
    from app.models.mysql_models import Department, User
    from app.models.talent_history import RelationEvidence, SkillTag
    from app.schemas.knowledge import GraphSyncRequest
    from app.services.access.engine import AccessService
    from app.services.context import Context
    from app.workers.graph import KIND, STREAM, enqueue

    settings = get_settings()
    await st.check(settings)
    my_engine, pg_engine = [create_async_engine(dsn) for dsn in (settings.mysql_dsn, settings.pg_dsn)]
    # This test owns its event loop; never borrow an app singleton from another test.
    cache = Redis.from_url(settings.redis_url, encoding="utf-8", decode_responses=True)
    label = "graph_test_" + uuid4().hex[:16]
    key = hashlib.sha256(label.encode()).hexdigest()
    ids, task_id, process = {}, None, None
    root = Path(__file__).resolve().parents[2]
    log_path = root / ".standard-local/graph-worker-live.log"
    created_stream = not await cache.exists(STREAM)
    assert await cache.xlen(STREAM) == 0, "Refuse to consume a pre-existing business graph queue"
    async with AsyncSession(my_engine) as db:
        assert (
            await db.scalar(
                select(ControlEvent.id)
                .where(ControlEvent.action == KIND, ControlEvent.status == "pending")
                .limit(1)
            )
            is None
        )
    try:
        async with AsyncSession(my_engine, expire_on_commit=False) as db:
            dept = Department(dept_code=label, dept_name="合成图谱验收部门")
            role = Role(code=label, is_preset=False, status="active")
            user = User(
                username=label,
                password_hash="synthetic-disabled-login",
                display_name="合成图验收",
                role_code="hr",
                data_scope="all",
            )
            db.add_all([dept, role, user])
            await db.flush()
            ids.update(dept=dept.id, role=role.id, user=user.id)
            db.add(AuthEpoch(user_id=user.id, epoch=1))
            db.add(UserRoleBinding(user_id=user.id, role_id=role.id, scope_type="all"))
            for resource, action in (
                ("operations", "manage"),
                ("position_matching", "read"),
                ("skills", "read"),
            ):
                db.add(
                    RoleRule(
                        role_id=role.id, resource=resource, action=action, effect="allow", scope_type="all"
                    )
                )
            await db.commit()
        async with AsyncSession(pg_engine, expire_on_commit=False) as db:
            skill = SkillTag(category=label, canonical_name="合成图谱验收技能")
            db.add(skill)
            await db.flush()
            ids["skill"] = skill.id
            relation = RelationEvidence(
                relation_key=key,
                version_no=1,
                start_type="department",
                start_id=ids["dept"],
                end_type="skill",
                end_id=skill.id,
                relation_type="has_skill",
                source_type="skill",
                source_id=skill.id,
                source_version=1,
                nature="verified",
                confidence=1,
                valid_from=datetime(2020, 1, 1, tzinfo=UTC),
                review_status="approved",
                review_record={},
            )
            db.add(relation)
            await db.flush()
            ids["relation"] = relation.id
            await db.commit()
        async with AsyncSession(my_engine) as my, AsyncSession(pg_engine) as pg:
            identity = CurrentUser(
                user_id=ids["user"],
                username=label,
                display_name="合成图验收",
                role_code="hr",
                data_scope="all",
                jti="internal-test",
                exp=0,
                auth_epoch=1,
            )
            ctx = Context(my, pg, identity)
            ctx.access = AccessService(my, pg, identity, "m0")
            ctx.policy_projection_namespace = STANDARD_SPACE
            receipt = await enqueue(ctx, GraphSyncRequest(relation_ids=[ids["relation"]]), label)
            task_id = receipt.task_id
        with log_path.open("wb") as log:
            process = await asyncio.create_subprocess_exec(
                sys.executable,
                "-m",
                "app.workers.graph",
                cwd=root / "backend",
                env={**os.environ, "TC_STANDARD": "m0"},
                stdout=log,
                stderr=asyncio.subprocess.STDOUT,
            )
            for _ in range(120):
                assert process.returncode is None, log_path.read_text(errors="replace")[-2000:]
                async with AsyncSession(my_engine) as db:
                    live = await db.get(Task, task_id)
                    if live.status == "succeeded":
                        break
                    assert live.status != "failed", log_path.read_text(errors="replace")[-2000:]
                await asyncio.sleep(0.5)
            else:
                pytest.fail(
                    "Worker did not complete the synthetic job: "
                    + log_path.read_text(errors="replace")[-2000:]
                )
        paths = await GraphAdapter().paths(entity_key("department", ids["dept"]), 1, [])
        assert any(any(e["key"] == key for e in p["edges"]) for p in paths)
    finally:
        if process and process.returncode is None:
            process.terminate()
            await process.wait()
        if "relation" in ids:
            await GraphAdapter().delete(key)
        if "dept" in ids and "skill" in ids:
            keys = [entity_key("department", ids["dept"]), entity_key("skill", ids["skill"])]
            async with (
                AsyncGraphDatabase.driver(
                    "bolt://127.0.0.1:27687", auth=("neo4j", st.secrets()["STD_GRAPH"])
                ) as driver,
                driver.session(database="neo4j") as session,
            ):
                await (
                    await session.run(
                        "MATCH (n:Entity) WHERE n.entity_key IN $keys AND NOT (n)--() DELETE n", keys=keys
                    )
                ).consume()
        async with AsyncSession(my_engine) as db:
            if task_id:
                await db.execute(
                    delete(ControlEvent).where(
                        ControlEvent.action == KIND, ControlEvent.object_id == task_id
                    )
                )
                await db.execute(delete(Task).where(Task.id == task_id))
            if "relation" in ids:
                await db.execute(
                    delete(SyncState).where(
                        SyncState.target == "graph", SyncState.object_id == ids["relation"]
                    )
                )
            if "user" in ids:
                await db.execute(delete(UserRoleBinding).where(UserRoleBinding.user_id == ids["user"]))
                await db.execute(delete(AuthEpoch).where(AuthEpoch.user_id == ids["user"]))
                await db.execute(delete(User).where(User.id == ids["user"]))
            if "role" in ids:
                await db.execute(delete(RoleRule).where(RoleRule.role_id == ids["role"]))
                await db.execute(delete(Role).where(Role.id == ids["role"]))
            if "dept" in ids:
                await db.execute(delete(Department).where(Department.id == ids["dept"]))
            await db.commit()
        async with AsyncSession(pg_engine) as db:
            if "relation" in ids:
                await db.execute(delete(RelationEvidence).where(RelationEvidence.id == ids["relation"]))
            if "skill" in ids:
                await db.execute(delete(SkillTag).where(SkillTag.id == ids["skill"]))
            await db.commit()
        for mid, fields in await cache.xrange(STREAM):
            if fields.get("task_id") == str(task_id):
                await cache.xdel(STREAM, mid)
        if created_stream and await cache.xlen(STREAM) == 0:
            await cache.delete(STREAM)
        await cache.aclose()
        await my_engine.dispose()
        await pg_engine.dispose()

"""Synthetic material through actual Standard databases, Redis, Milvus and a child worker."""

import asyncio
import os
import sys
import time
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine


@pytest.mark.skipif(os.getenv("TC_TALENT_WORKER") != "1", reason="requires coordinator-started Core")
async def test_real_talent_import_worker_process(monkeypatch):
    from redis.asyncio import Redis

    from app.core import standard as st
    from app.core.config import get_settings
    from app.core.security import CurrentUser
    from app.models.governance import AuthEpoch, ControlEvent, Task
    from app.models.mysql_models import AICallLog, Department, SkillComponent, User
    from app.models.pgsql_models import GrowthEvent, TalentArchive
    from app.models.talent_history import AnalyticsEvent, ArchiveVersion, ExecutionReceipt, ProfileVersion
    from app.services import context
    from app.services.context import Context
    from app.services.storage_service import get_storage_provider
    from app.services.talents.imports import create_import

    settings = get_settings()
    assert settings.ai_mock_mode == "true"
    await st.check(settings)
    my_engine, pg_engine = [create_async_engine(dsn) for dsn in (settings.mysql_dsn, settings.pg_dsn)]
    cache = Redis.from_url(settings.redis_url, decode_responses=True)
    monkeypatch.setattr(context, "get_redis", lambda: cache)
    stream = st.PREFIX + "talent:jobs"
    created_stream = not await cache.exists(stream)
    assert await cache.xlen(stream) == 0, "Refuse to consume an existing business queue"
    async with AsyncSession(my_engine) as db:
        assert (
            await db.scalar(
                select(ControlEvent.id)
                .where(
                    ControlEvent.action == "talent_import",
                    ControlEvent.status == "pending",
                )
                .limit(1)
            )
            is None
        )
    async with AsyncSession(pg_engine) as db:
        assert (
            await db.scalar(
                select(AnalyticsEvent.id)
                .where(
                    AnalyticsEvent.action == "talent_index",
                    AnalyticsEvent.status == "pending",
                )
                .limit(1)
            )
            is None
        )
    label = "m6_worker_" + uuid4().hex[:12]
    ids, process, path, vectors = {}, None, None, None
    root = Path(__file__).resolve().parents[2]
    log_path = root / ".standard-local/m6-worker-live.log"
    try:
        async with AsyncSession(my_engine, expire_on_commit=False) as db:
            dept = Department(dept_code=label, dept_name="合成导入验收部门")
            db.add(dept)
            await db.flush()
            user = User(
                username=label,
                display_name="合成导入验收",
                password_hash="synthetic-disabled-login",
                role_code="hr",
                data_scope="dept",
                dept_id=dept.id,
            )
            db.add(user)
            await db.flush()
            ids.update(dept=dept.id, user=user.id)
            db.add(AuthEpoch(user_id=user.id, epoch=1))
            skill = await db.scalar(
                select(SkillComponent).where(SkillComponent.skill_code == "skill_resume_parse")
            )
            if skill is None:
                skill = SkillComponent(
                    skill_code="skill_resume_parse", skill_name="合成解析验收", is_enabled=1
                )
                db.add(skill)
                await db.flush()
                ids["skill"] = skill.id
            assert skill.is_enabled
            await db.commit()
        path = get_storage_provider().save_bytes(
            "resumes",
            label + ".txt",
            f"姓名：合成{label}\n本科 Python 7年经验".encode(),
        )
        async with (
            AsyncSession(my_engine, expire_on_commit=False) as db,
            AsyncSession(pg_engine, expire_on_commit=False) as pg,
        ):
            user = CurrentUser(
                user_id=ids["user"],
                username=label,
                display_name="合成导入验收",
                role_code="hr",
                data_scope="dept",
                dept_id=ids["dept"],
                auth_epoch=1,
                jti="synthetic-worker-test",
                exp=int(time.time()) + 300,
            )
            ctx = Context(db, pg, user)
            vectors = ctx.vectors
            task = await create_import(ctx, label, [(label + ".txt", path)], {"dept_id": ids["dept"]}, None)
            ids["task"] = task.id
        with log_path.open("wb") as log:
            process = await asyncio.create_subprocess_exec(
                sys.executable,
                "-m",
                "app.workers.talents",
                cwd=root / "backend",
                env={**os.environ, "TC_STANDARD": "m0"},
                stdout=log,
                stderr=asyncio.subprocess.STDOUT,
            )
            for _ in range(120):
                assert process.returncode is None, log_path.read_text(errors="replace")[-2500:]
                async with AsyncSession(my_engine) as db, AsyncSession(pg_engine) as pg:
                    task = await db.get(Task, ids["task"])
                    event = await db.scalar(
                        select(ControlEvent).where(ControlEvent.object_id == ids["task"])
                    )
                    receipt = await pg.scalar(
                        select(ExecutionReceipt).where(ExecutionReceipt.task_id == ids["task"])
                    )
                    if receipt:
                        import json

                        ids["talent"] = json.loads(receipt.result_ref)["talent_id"]
                        index = await pg.scalar(
                            select(AnalyticsEvent).where(
                                AnalyticsEvent.object_id == ids["talent"],
                                AnalyticsEvent.action == "talent_index",
                            )
                        )
                        if (
                            task.status == "succeeded"
                            and event.status == "applied"
                            and index.status == "applied"
                        ):
                            break
                await asyncio.sleep(0.5)
            else:
                pytest.fail(log_path.read_text(errors="replace")[-2500:])
        hits = await vectors.query("col_talent_resumes", f"talent_id == {ids['talent']}")
        assert len(hits) == 1
        assert await cache.xlen(stream) == 0
    finally:
        if process and process.returncode is None:
            process.terminate()
            await process.wait()
        if "user" in ids and "task" not in ids:
            async with AsyncSession(my_engine) as db:
                own = await db.scalar(
                    select(Task).where(Task.task_key == label, Task.actor_id == ids["user"])
                )
                if own:
                    ids["task"] = own.id
        async with AsyncSession(pg_engine) as db:
            if "task" in ids and "talent" not in ids:
                receipt = await db.scalar(
                    select(ExecutionReceipt).where(ExecutionReceipt.task_id == ids["task"])
                )
                if receipt:
                    import json

                    ids["talent"] = json.loads(receipt.result_ref)["talent_id"]
            if "talent" in ids:
                if vectors:
                    await vectors.delete("col_talent_resumes", f"talent_id == {ids['talent']}")
                talent = await db.get(TalentArchive, ids["talent"])
                talent.current_profile_id = talent.current_archive_id = None
                await db.flush()
                for model in (GrowthEvent, ArchiveVersion, ProfileVersion):
                    await db.execute(delete(model).where(model.talent_id == ids["talent"]))
                await db.execute(
                    delete(AnalyticsEvent).where(
                        AnalyticsEvent.object_id == ids["talent"],
                        AnalyticsEvent.action == "talent_index",
                    )
                )
                await db.delete(talent)
            if "task" in ids:
                await db.execute(delete(ExecutionReceipt).where(ExecutionReceipt.task_id == ids["task"]))
            await db.commit()
        async with AsyncSession(my_engine) as db:
            if "task" in ids:
                await db.execute(
                    delete(ControlEvent).where(
                        ControlEvent.object_id == ids["task"],
                        ControlEvent.action == "talent_import",
                    )
                )
                await db.execute(delete(Task).where(Task.id == ids["task"]))
            if "user" in ids:
                await db.execute(delete(AICallLog).where(AICallLog.user_id == ids["user"]))
                await db.execute(delete(AuthEpoch).where(AuthEpoch.user_id == ids["user"]))
                await db.execute(delete(User).where(User.id == ids["user"]))
            if "dept" in ids:
                await db.execute(delete(Department).where(Department.id == ids["dept"]))
            if "skill" in ids:
                await db.execute(delete(SkillComponent).where(SkillComponent.id == ids["skill"]))
            await db.commit()
        if path:
            get_storage_provider().resolve_safe_path(path).unlink(missing_ok=True)
        if created_stream and await cache.xlen(stream) == 0:
            await cache.delete(stream)
        await cache.aclose()
        for engine in (my_engine, pg_engine):
            await engine.dispose()

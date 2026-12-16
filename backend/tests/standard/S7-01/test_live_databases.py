"""Coordinator opt-in: actual MySQL/PG timeout versus manual submission locks.

Uses disposable namespaces on already-running Standard servers. CREATE SCHEMA
privileges are required; permission failures are failures, never a fallback to
business tables. Assessment/service/ORM code is real; optional vector transport
is suppressed and every model transport entry point is forbidden.
"""

import asyncio
import os
import re
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, inspect, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema


@pytest.mark.skipif(
    os.getenv("TC_ASSESSMENT_LIVE") != "1",
    reason="requires coordinator-started Core and namespace privileges",
)
async def test_real_timeout_manual_submission_race_in_isolated_namespaces(monkeypatch):
    from app.ai.llm_gateway import LLMGateway
    from app.core import standard as st
    from app.core.config import get_settings
    from app.core.exceptions import AppException, ErrorCode
    from app.core.security import CurrentUser
    from app.models.base import MySQLBase, PgSQLBase
    from app.models.governance import AuthEpoch
    from app.models.mysql_models import Department, Position, SkillComponent, User
    from app.models.pgsql_models import AssessmentTask, GrowthEvent, TalentArchive
    from app.models.talent_history import AssessmentReport, Paper, PaperVersion
    from app.schemas.modules import AssessmentSubmitRequest
    from app.services import assessment_service, context, talent_service
    from app.services.assessments.bank import digest
    from app.services.assessments.timeout import process_due
    from app.services.context import Context

    settings = get_settings()
    # Verifies configured Standard hosts, retained volume markers and mock mode.
    # Coordinator must have started Core; this test never manages services.
    await st.check(settings)
    assert settings.ai_mock_mode == "true"
    label = "tc_m7_race_" + uuid4().hex
    assert re.fullmatch(r"tc_m7_race_[0-9a-f]{32}", label)
    assert label not in {make_url(settings.mysql_dsn).database, make_url(settings.pg_dsn).database}
    namespace_dsns = [
        os.getenv("TC_ASSESSMENT_MYSQL_ADMIN_DSN", settings.mysql_dsn),
        os.getenv("TC_ASSESSMENT_PG_ADMIN_DSN", settings.pg_dsn),
    ]
    for privileged, standard in zip(namespace_dsns, (settings.mysql_dsn, settings.pg_dsn), strict=True):
        scoped, configured = make_url(privileged), make_url(standard)
        assert scoped.host == configured.host and scoped.port == configured.port
        assert scoped.database == configured.database
    admin = [create_async_engine(dsn) for dsn in namespace_dsns]
    isolated, created = [], [False, False]
    calls = {"model": 0, "optional_index": 0}

    class ForbiddenTransport:
        def __getattr__(self, name):
            raise AssertionError(f"unexpected Redis/vector transport: {name}")

    async def forbid_model(*args, **kwargs):
        calls["model"] += 1
        raise AssertionError("objective scoring must never call a model transport")

    async def forbid_stream(*args, **kwargs):
        calls["model"] += 1
        raise AssertionError("objective scoring must never stream a model response")
        yield  # makes this an async generator without executing a model request

    async def optional_index(*args, **kwargs):
        calls["optional_index"] += 1

    # Database locking, CAS, grading, report/profile/event writes are not replaced.
    monkeypatch.setattr(context, "get_redis", lambda: ForbiddenTransport())
    monkeypatch.setattr(context, "get_vectors", lambda: ForbiddenTransport())
    monkeypatch.setattr(LLMGateway, "structured", forbid_model)
    monkeypatch.setattr(LLMGateway, "embed", forbid_model)
    monkeypatch.setattr(LLMGateway, "stream", forbid_stream)
    monkeypatch.setattr(talent_service, "index_talent", optional_index)
    # Exercise the same legacy self scope on both contenders in these empty schemas.
    # Production policy defaults/settings objects are never mutated.
    monkeypatch.setattr(
        "app.services.assessments.timeout.get_settings",
        lambda: settings.model_copy(update={"access_policy_enabled": False}),
    )
    try:
        for index, engine in enumerate(admin):
            async with engine.begin() as conn:
                # No IF NOT EXISTS: successful creation proves exclusive ownership.
                await conn.execute(CreateSchema(label))
                created[index] = True
        isolated = [
            create_async_engine(
                make_url(namespace_dsns[0]).set(database=label),
                execution_options={"schema_translate_map": {None: label}},
            ),
            create_async_engine(
                namespace_dsns[1],
                execution_options={"schema_translate_map": {None: label}},
            ),
        ]
        for engine, metadata in zip(isolated, (MySQLBase.metadata, PgSQLBase.metadata), strict=True):
            async with engine.begin() as conn:
                await conn.run_sync(metadata.create_all)
        mysql, pgsql = (async_sessionmaker(engine, expire_on_commit=False) for engine in isolated)
        async with mysql() as db:
            dept = Department(dept_code=label, dept_name=label)
            db.add(dept)
            await db.flush()
            actor = User(
                username=label,
                display_name=label,
                password_hash="disabled-synthetic",
                role_code="employee",
                dept_id=dept.id,
                data_scope="self",
            )
            job = Position(
                dept_id=dept.id,
                job_name=label,
                jd_raw_text="synthetic race only",
                standard_radar_json={},
            )
            skill = SkillComponent(skill_code="skill_adaptive_exam", skill_name=label, call_count=0)
            db.add_all([actor, job, skill])
            await db.flush()
            db.add(AuthEpoch(user_id=actor.id, epoch=1))
            await db.commit()
            actor_id, dept_id, job_id = actor.id, dept.id, job.id
        async with pgsql() as pg:
            talent = TalentArchive(
                user_id=actor_id,
                full_name=label,
                dept_id=dept_id,
                dept_name=label,
                job_id=job_id,
                job_name=label,
                person_status="in_service",
                talent_level="L2",
                radar_scores={},
            )
            paper = Paper(code=label, title=label)
            pg.add_all([talent, paper])
            await pg.flush()
            questions = [
                {
                    "question_idx": 0,
                    "stem": "Synthetic objective question",
                    "question_type": "single",
                    "capability_dim": "technical",
                    "options_json": ["A", "B"],
                    "reference_answer": "A",
                    "score_weight": 10,
                    "rubric": {"correctness": "A scores 100; any other choice scores zero"},
                }
            ]
            snapshot = {"questions": questions, "question_version_ids": []}
            version = PaperVersion(
                paper_id=paper.id,
                version_no=1,
                operator_id=actor_id,
                reason=label,
                source="synthetic-live-race",
                changes={},
                snapshot=snapshot,
                content_hash=digest(snapshot),
                valid_from=datetime.now(UTC),
            )
            pg.add(version)
            await pg.flush()
            paper.current_version_id = version.id
            deadline = datetime.now(UTC) - timedelta(seconds=1)
            assessment = AssessmentTask(
                talent_id=talent.id,
                job_id=job_id,
                paper_title=label,
                paper_version_id=version.id,
                questions_snapshot=questions,
                status="assigned",
                assigned_at=deadline - timedelta(minutes=10),
                started_at=deadline - timedelta(minutes=5),
                deadline_at=deadline,
                answers_json=[{"question_idx": 0, "answer": "B"}],
            )
            pg.add(assessment)
            await pg.commit()
            task_id, talent_id = assessment.id, talent.id
        identity = CurrentUser(
            user_id=actor_id,
            username=label,
            display_name=label,
            role_code="employee",
            dept_id=dept_id,
            data_scope="self",
            auth_epoch=1,
            jti=label,
            exp=int(time.time()) + 300,
        )
        arrived, both_arrived = 0, asyncio.Event()
        real_task = assessment_service.task

        async def contend(ctx, id, **kwargs):
            nonlocal arrived
            assert ctx.pg.bind is isolated[1]
            assert ctx.mysql.bind is isolated[0]
            if id == task_id and arrived < 2:
                arrived += 1
                if arrived == 2:
                    both_arrived.set()
                await asyncio.wait_for(both_arrived.wait(), 10)
            return await real_task(ctx, id, **kwargs)

        # Synchronization only: both independent sessions enter the real locking
        # function together. Subsequent claim recovery reads are not held back.
        monkeypatch.setattr(assessment_service, "task", contend)

        async def manual():
            async with mysql() as my, pgsql() as pg:
                ctx = Context(my, pg, identity)
                try:
                    return await assessment_service.submit(
                        ctx,
                        await assessment_service.task(ctx, task_id),
                        AssessmentSubmitRequest(answers_json=[{"question_idx": 0, "answer": "A"}]),
                    )
                except AppException as error:
                    assert error.code == ErrorCode.VERSION_CONFLICT
                    return error.code

        contenders = [asyncio.create_task(manual()), asyncio.create_task(process_due(mysql, pgsql))]
        try:
            manual_result, timeout_result = await asyncio.wait_for(asyncio.gather(*contenders), 45)
        finally:
            for contender in contenders:
                if not contender.done():
                    contender.cancel()
            await asyncio.gather(*contenders, return_exceptions=True)
        assert arrived >= 2
        assert isinstance(manual_result, dict) or manual_result == ErrorCode.VERSION_CONFLICT
        assert set(timeout_result["completed"] + timeout_result["blocked"]) <= {task_id}
        async with mysql() as my, pgsql() as pg:
            current = await pg.get(AssessmentTask, task_id)
            submitted_at = current.submitted_at
            assert current.status == "completed" and float(current.total_score) == 0
            assert current.answers_json == [{"question_idx": 0, "answer": "B"}]
            assert (await pg.get(TalentArchive, talent_id)).talent_level == "L2"
            assert await pg.scalar(select(func.count()).select_from(AssessmentReport)) == 1
            assert (
                await pg.scalar(
                    select(func.count())
                    .select_from(GrowthEvent)
                    .where(
                        GrowthEvent.talent_id == talent_id,
                        GrowthEvent.event_type == "assessment_completed",
                    )
                )
                == 1
            )
            report = await pg.scalar(select(AssessmentReport))
            assert report.payload["items"][0]["answer"] == "B"
            assert report.payload["items"][0]["grading_method"] == "program"
            assert (
                await my.scalar(
                    select(SkillComponent.call_count).where(
                        SkillComponent.skill_code == "skill_adaptive_exam",
                    )
                )
                == 1
            )
        assert await process_due(mysql, pgsql) == {"completed": [], "blocked": []}
        async with mysql() as my, pgsql() as pg:
            ctx = Context(my, pg, identity)
            replay = await assessment_service.submit(
                ctx,
                await assessment_service.task(ctx, task_id),
                AssessmentSubmitRequest(answers_json=[{"question_idx": 0, "answer": "A"}]),
            )
            assert replay["status"] == "completed"
            assert (await pg.get(AssessmentTask, task_id)).submitted_at == submitted_at
            assert await pg.scalar(select(func.count()).select_from(AssessmentReport)) == 1
        assert calls == {"model": 0, "optional_index": 1}
    finally:
        cleanup_errors = []
        for engine in isolated:
            try:
                await engine.dispose()
            except Exception as error:
                cleanup_errors.append(error)
        for index in (1, 0):
            if created[index]:
                try:
                    # Drop only the exact random namespace this invocation created.
                    assert re.fullmatch(r"tc_m7_race_[0-9a-f]{32}", label)
                    async with admin[index].begin() as conn:
                        await conn.execute(DropSchema(label, cascade=index == 1))
                        assert not await conn.run_sync(lambda sync: inspect(sync).has_schema(label))
                except Exception as error:
                    cleanup_errors.append(error)
        for engine in admin:
            try:
                await engine.dispose()
            except Exception as error:
                cleanup_errors.append(error)
        if cleanup_errors:
            raise ExceptionGroup(f"cleanup failed for owned temporary namespace {label}", cleanup_errors)

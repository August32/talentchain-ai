"""Coordinator opt-in: real Standard MySQL + PG verification for RoutedExecution + M7 training.

Uses disposable namespaces tc_m7_routed_<uuid32> on already-running Standard MySQL/PG servers.
Never falls back to business tables, never logs credentials, never calls external networks.
Model responses are synthesized strictly inside local httpx.MockTransport; Redis and vector
adapters are explicitly stubbed in-memory.
"""

import asyncio
import json
import os
import re
import time
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import func, inspect, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

FORBIDDEN_NAMESPACES = {"std_core", "std_analytics", "talentchain", "mysql", "public"}


class _MemoryRedis:
    """Explicit in-memory Redis stub (not Standard Core Redis)."""

    def __init__(self):
        self.data: dict[str, int | str] = {}

    async def get(self, key: str):
        return self.data.get(key)

    async def set(self, key: str, value, ex=None):
        self.data[key] = value
        return True

    async def incr(self, key: str) -> int:
        val = int(self.data.get(key, 0)) + 1
        self.data[key] = val
        return val

    async def expire(self, key: str, seconds: int):
        return True

    async def delete(self, key: str):
        self.data.pop(key, None)
        return 1


class _EmptyVectors:
    """Explicit in-memory vector stub (not Milvus)."""

    async def search(self, *args, **kwargs):
        return []

    async def upsert(self, *args, **kwargs):
        return None


@pytest.mark.skipif(
    os.getenv("TC_TRAINING_ROUTED_LIVE") != "1",
    reason="requires coordinator-started Standard Core MySQL/PG and namespace privileges",
)
async def test_routed_execution_real_mysql_pg_outer_writes_and_guards(monkeypatch):
    from langgraph.checkpoint.memory import MemorySaver

    from app.ai import llm_gateway
    from app.ai.agents.training_coach import CourseSelection
    from app.ai.prompts import render_prompt
    from app.core import standard as st
    from app.core.config import get_settings
    from app.core.exceptions import AppException, ErrorCode
    from app.core.security import CurrentUser
    from app.models.base import MySQLBase, PgSQLBase
    from app.models.governance import AuthEpoch, BudgetBatch, ModelRoute
    from app.models.model_execution import ModelDispatch, ModelExecutionApproval
    from app.models.mysql_models import (
        AuditLog,
        Department,
        HITLApproval,
        Position,
        SkillComponent,
        TrainingCourse,
        User,
    )
    from app.models.pgsql_models import AssessmentTask, GrowthEvent, TalentArchive, TrainingPlan
    from app.models.talent_history import AssessmentReport, Paper, PaperVersion
    from app.schemas.matching_m6 import SuccessionDraftRequest
    from app.schemas.modules import HITLApproveRequest
    from app.services import approval_service, workflow_service
    from app.services import context as ctx_mod
    from app.services.access.engine import AccessService
    from app.services.assessments.bank import digest as bank_digest
    from app.services.context import Context
    from app.services.matching import explanations as match_explanations
    from app.services.matching import service as matching_service
    from app.services.model_routes.execution import RoutedExecution, digest
    from app.services.model_routes.routing import AuthorizedInputs, Registry
    from app.services.training import evidence
    from app.services.training.gaps import capability_gaps
    from app.services.training_service import draft_plan
    from app.services.versions import capture

    settings = get_settings()
    await st.check(settings)

    label = "tc_m7_routed_" + uuid4().hex
    print(f"owned_namespace={label}")
    assert re.fullmatch(r"tc_m7_routed_[0-9a-f]{32}", label)
    configured_dbs = {make_url(settings.mysql_dsn).database, make_url(settings.pg_dsn).database}
    assert label not in (configured_dbs | FORBIDDEN_NAMESPACES)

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
    redis_stub = _MemoryRedis()
    vector_stub = _EmptyVectors()
    saver_stub = MemorySaver()

    @asynccontextmanager
    async def _memory_checkpointer():
        yield saver_stub

    monkeypatch.setattr(ctx_mod, "get_redis", lambda: redis_stub)
    monkeypatch.setattr(ctx_mod, "get_vectors", lambda: vector_stub)
    monkeypatch.setattr(workflow_service, "checkpointer", _memory_checkpointer)

    try:
        for index, engine in enumerate(admin):
            async with engine.begin() as conn:
                await conn.execute(CreateSchema(label))
                created[index] = True

        isolated = [
            create_async_engine(
                make_url(namespace_dsns[0]).set(database=label),
                execution_options={"schema_translate_map": {None: label}},
                connect_args={"init_command": "SET SESSION innodb_lock_wait_timeout = 10"},
            ),
            create_async_engine(
                namespace_dsns[1],
                execution_options={"schema_translate_map": {None: label}},
                connect_args={"server_settings": {"lock_timeout": "10000", "statement_timeout": "20000"}},
            ),
        ]
        for engine, metadata in zip(isolated, (MySQLBase.metadata, PgSQLBase.metadata), strict=True):
            async with engine.begin() as conn:
                await conn.run_sync(metadata.create_all)

        mysql_factory, pg_factory = (
            async_sessionmaker(engine, expire_on_commit=False) for engine in isolated
        )

        # 1. 在临时隔离库写入合成业务基线：部门、HR1/HR2/员工、冻结岗位、冻结课程、技能、有效报告、继任草稿
        async with mysql_factory() as db:
            dept = Department(dept_code=label[:16], dept_name="合成研发部")
            db.add(dept)
            await db.flush()
            hr1 = User(
                username=f"hr1_{label[-8:]}",
                display_name="合成HR一",
                password_hash="synthetic-disabled",
                role_code="hr",
                dept_id=dept.id,
                data_scope="all",
            )
            hr2 = User(
                username=f"hr2_{label[-8:]}",
                display_name="合成HR二",
                password_hash="synthetic-disabled",
                role_code="hr",
                dept_id=dept.id,
                data_scope="all",
            )
            emp = User(
                username=f"emp_{label[-8:]}",
                display_name="合成员工",
                password_hash="synthetic-disabled",
                role_code="employee",
                dept_id=dept.id,
                data_scope="self",
            )
            db.add_all([hr1, hr2, emp])
            await db.flush()
            db.add_all(
                [
                    AuthEpoch(user_id=hr1.id, epoch=1),
                    AuthEpoch(user_id=hr2.id, epoch=1),
                    AuthEpoch(user_id=emp.id, epoch=1),
                ]
            )
            job = Position(
                dept_id=dept.id,
                job_name="AI架构师",
                job_category="tech",
                target_headcount=2,
                min_education="本科",
                min_work_years=Decimal("2.0"),
                jd_raw_text="负责政企AI工程架构与治理",
                standard_radar_json={"专业技术": 80, "业务理解": 80},
                required_skills_json=[],
                required_qualifications_json=[],
            )
            c1 = TrainingCourse(
                course_title="专业技术进阶",
                target_dimension="专业技术",
                target_level="L2",
                content_type="doc",
                resource_url="https://synthetic.local/c1",
                duration_hours=Decimal("2.0"),
                course_summary="实库受控测试课程一",
            )
            c2 = TrainingCourse(
                course_title="业务理解实务",
                target_dimension="业务理解",
                target_level="L2",
                content_type="doc",
                resource_url="https://synthetic.local/c2",
                duration_hours=Decimal("2.0"),
                course_summary="实库受控测试课程二",
            )
            db.add_all([job, c1, c2])
            db.add_all(
                [
                    SkillComponent(skill_code="skill_job_match", skill_name="岗位匹配", call_count=0),
                    SkillComponent(skill_code="skill_training_plan", skill_name="培养规划", call_count=0),
                ]
            )
            await db.flush()
            await capture(db, "position", job, hr1.id, "初始化实库岗位版本")
            await capture(db, "course", c1, hr1.id, "初始化实库课程一")
            await capture(db, "course", c2, hr1.id, "初始化实库课程二")
            await db.commit()
            dept_id, hr1_id, hr2_id, emp_id = dept.id, hr1.id, hr2.id, emp.id
            job_id, c1_id, c2_id = job.id, c1.id, c2.id

        async with pg_factory() as pg:
            talent = TalentArchive(
                user_id=emp_id,
                full_name="合成候选人",
                dept_id=dept_id,
                dept_name="合成研发部",
                job_id=job_id,
                job_name="AI架构师",
                person_status="in_service",
                highest_education="硕士",
                work_years=5,
                talent_level="L2",
                radar_scores={"专业技术": 0.0, "业务理解": 60.0},
            )
            paper = Paper(code=label, title="实库基线卷")
            pg.add_all([talent, paper])
            await pg.flush()
            questions = [
                {
                    "question_idx": 0,
                    "capability_dim": "专业技术",
                    "question_type": "single",
                    "stem": "幂等控制应采用什么方案？",
                    "options_json": ["A.业务幂等键", "B.忽略冲突"],
                    "reference_answer": "A",
                    "score_weight": 50,
                    "rubric": {"正确": "选A满分", "错误": "0分"},
                },
                {
                    "question_idx": 1,
                    "capability_dim": "业务理解",
                    "question_type": "single",
                    "stem": "审批治理核心原则？",
                    "options_json": ["A.独立审批", "B.跳过审批"],
                    "reference_answer": "A",
                    "score_weight": 50,
                    "rubric": {"正确": "选A满分", "错误": "0分"},
                },
            ]
            snapshot = {"questions": questions, "question_version_ids": []}
            pv = PaperVersion(
                paper_id=paper.id,
                version_no=1,
                operator_id=hr1_id,
                reason="实库基线冻结",
                source="synthetic",
                changes={},
                snapshot=snapshot,
                content_hash=bank_digest(snapshot),
                valid_from=datetime.now(UTC),
            )
            pg.add(pv)
            await pg.flush()
            paper.current_version_id = pv.id
            now = datetime.now(UTC)
            task = AssessmentTask(
                talent_id=talent.id,
                job_id=job_id,
                paper_title="实库基线卷",
                paper_version_id=pv.id,
                questions_snapshot=questions,
                answers_json=[
                    {"question_idx": 0, "answer": "B"},
                    {"question_idx": 1, "answer": "A"},
                ],
                status="completed",
                assigned_at=now - timedelta(minutes=20),
                started_at=now - timedelta(minutes=15),
                submitted_at=now - timedelta(minutes=5),
                total_score=50.0,
                dimension_scores={"专业技术": 0.0, "业务理解": 60.0},
            )
            pg.add(task)
            await pg.flush()
            report = AssessmentReport(
                assessment_id=task.id,
                report_version=1,
                paper_version_id=pv.id,
                total_score=50.0,
                dimension_scores={"专业技术": 0.0, "业务理解": 60.0},
                reviewer_id=hr2_id,
                basis="实库合成基线报告",
                payload={
                    "items": [
                        {
                            "question_idx": 0,
                            "capability_dim": "专业技术",
                            "score": 0.0,
                            "max_score": 50.0,
                            "rubric": questions[0]["rubric"],
                            "review_required": False,
                        },
                        {
                            "question_idx": 1,
                            "capability_dim": "业务理解",
                            "score": 30.0,
                            "max_score": 50.0,
                            "rubric": questions[1]["rubric"],
                            "review_required": False,
                        },
                    ]
                },
            )
            pg.add(report)
            await pg.commit()
            talent_id, baseline_id = talent.id, task.id

        def _identity(uid: int, username: str, name: str) -> CurrentUser:
            return CurrentUser(
                user_id=uid,
                username=username,
                display_name=name,
                role_code="hr",
                dept_id=dept_id,
                data_scope="all",
                auth_epoch=1,
                jti=f"jti-{uid}-{label[-6:]}",
                exp=int(time.time()) + 600,
            )

        hr1_user = _identity(hr1_id, f"hr1_{label[-8:]}", "合成HR一")
        hr2_user = _identity(hr2_id, f"hr2_{label[-8:]}", "合成HR二")

        # 先在模拟网关下生成并保存真实继任草稿（获取确切 snapshot_hash 与 factors 以预批准真实载荷）
        async with mysql_factory() as db, pg_factory() as pg:
            ctx_init = Context(db, pg, hr1_user)
            succ = await matching_service.succession(ctx_init, job_id, top_k=10)
            saved_draft = await matching_service.save_draft(
                ctx_init,
                job_id,
                SuccessionDraftRequest(
                    talent_id=talent_id,
                    reason="实库受控执行继任草稿",
                    snapshot_hash=succ["snapshot_hash"],
                ),
                f'"{succ["job_version"]}"',
                f"succ-live-{label[-8:]}",
            )
            await db.commit()
            await pg.commit()
            draft_id = saved_draft["id"]
            cand_factors = [
                {"key": f["key"], "score": f["score"]}
                for f in saved_draft["candidate"]["candidate"]["factors"]
                if f["score"] is not None and f["evidence"]
            ]

        # 2. 预置真实 BudgetBatch、ModelRoute 与精确 payload_digest 的 ModelExecutionApproval
        reg = Registry(
            [
                dict(
                    endpoint_ref="local",
                    label="Synthetic Local MockTransport",
                    domain="local",
                    capabilities=["chat", "embedding"],
                    models=["m-chat", "m-embed"],
                    available=True,
                    price=dict(currency="CNY", input_per_million="1", output_per_million="1"),
                )
            ]
        )

        async with mysql_factory() as db:
            job_row = await db.get(Position, job_id)
            courses = (await db.scalars(select(TrainingCourse).order_by(TrainingCourse.id))).all()
            batch = BudgetBatch(
                approver_id=hr1_id,
                unit_price=1,
                currency="CNY",
                budget=Decimal("100"),
                reserved=Decimal("0"),
                spent=Decimal("0"),
                status="approved",
            )
            pending_batch = BudgetBatch(
                approver_id=hr1_id,
                unit_price=1,
                currency="CNY",
                budget=Decimal("100"),
                reserved=Decimal("0"),
                spent=Decimal("0"),
                status="pending",
            )
            db.add_all([batch, pending_batch])
            await db.flush()
            db.add_all(
                [
                    ModelRoute(
                        scenario="embedding",
                        data_class="sensitive",
                        capability="embedding",
                        endpoint_ref="local",
                        model_name="m-embed",
                        priority=0,
                        status="active",
                    ),
                    ModelRoute(
                        scenario="matching_m6_explain",
                        data_class="sensitive",
                        capability="chat",
                        endpoint_ref="local",
                        model_name="m-chat",
                        priority=0,
                        status="active",
                    ),
                    ModelRoute(
                        scenario="training_m7_plan",
                        data_class="sensitive",
                        capability="chat",
                        endpoint_ref="local",
                        model_name="m-chat",
                        priority=0,
                        status="active",
                    ),
                ]
            )
            embed_payload = {
                "texts": [
                    json.dumps(
                        {
                            "job_id": job_row.id,
                            "skills": job_row.required_skills_json,
                            "requirements": job_row.required_qualifications_json,
                        },
                        ensure_ascii=False,
                    )
                ]
            }
            explain_data = {"subjects": [{"talent_id": talent_id, "factors": cand_factors}]}
            explain_payload = {
                "data": explain_data,
                "images": None,
                "preference": None,
                "prompt": render_prompt(
                    "matching_m6_explain",
                    {**explain_data, "output_schema": match_explanations.MatchFocus.model_json_schema()},
                    None,
                ),
                "max_tokens": 4096,
                "temperature": 0.1,
            }
            weaknesses, _ = capability_gaps(
                {"专业技术": 0.0, "业务理解": 60.0}, job_row.standard_radar_json
            )
            plan_data = {
                "scene": "training_plan",
                "talent_level": "L2",
                "weaknesses": weaknesses,
                "courses": [
                    {
                        "course_id": c.id,
                        "course_title": c.course_title,
                        "target_level": c.target_level,
                        "summary": c.course_summary,
                    }
                    for c in courses
                ],
            }
            plan_payload = {
                "data": plan_data,
                "images": None,
                "preference": None,
                "prompt": render_prompt(
                    "training_m7_plan",
                    {**plan_data, "output_schema": CourseSelection.model_json_schema()},
                    None,
                ),
                "max_tokens": 4096,
                "temperature": 0.1,
            }

            async def _add_approval(b_id, actor_id, scene, cap, model, payload, out_limit):
                ap = ModelExecutionApproval(
                    batch_id=b_id,
                    actor_id=actor_id,
                    payload_digest=digest(payload),
                    expires_at=datetime.now(UTC) + timedelta(hours=1),
                    scope=dict(
                        scene=scene,
                        capability=cap,
                        data_class="sensitive",
                        attempts=1,
                        input_limit=100000,
                        output_limit=out_limit,
                        cost_limit="10",
                        endpoints=["local"],
                        models=[model],
                    ),
                )
                db.add(ap)
                await db.flush()
                return ap.id

            hr1_embed_ap = await _add_approval(
                batch.id, hr1_id, "embedding", "embedding", "m-embed", embed_payload, 0
            )
            hr1_explain_ap = await _add_approval(
                batch.id, hr1_id, "matching_m6_explain", "chat", "m-chat", explain_payload, 4096
            )
            hr1_plan_ap = await _add_approval(
                batch.id, hr1_id, "training_m7_plan", "chat", "m-chat", plan_payload, 4096
            )
            hr2_embed_ap = await _add_approval(
                batch.id, hr2_id, "embedding", "embedding", "m-embed", embed_payload, 0
            )
            hr2_explain_ap = await _add_approval(
                batch.id, hr2_id, "matching_m6_explain", "chat", "m-chat", explain_payload, 4096
            )
            pending_plan_ap = await _add_approval(
                pending_batch.id, hr1_id, "training_m7_plan", "chat", "m-chat", plan_payload, 4096
            )
            batch_id = batch.id
            await db.commit()

        # 3. 本地 httpx.MockTransport（阻断全部真实外网，仅合成响应）
        transport_calls: list[dict] = []
        first_factor_key = cand_factors[0]["key"]

        def _http_handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf-8"))
            transport_calls.append(
                {"url": str(request.url), "capability": body["capability"], "model": body["model"]}
            )
            if body["capability"] == "embedding":
                vecs = [[0.03125] * 1024 for _ in body["payload"]["texts"]]
                return httpx.Response(200, json={"data": vecs, "input_tokens": 16, "output_tokens": 0})
            if "subjects" in (body["payload"].get("data") or {}):
                return httpx.Response(
                    200,
                    json={
                        "data": {"items": [{"talent_id": talent_id, "factor": first_factor_key}]},
                        "input_tokens": 64,
                        "output_tokens": 24,
                    },
                )
            return httpx.Response(
                200,
                json={
                    "data": {
                        "plan_title": "实库受控执行合成培养计划",
                        "recommended_course_ids": [c1_id, c2_id],
                    },
                    "input_tokens": 120,
                    "output_tokens": 48,
                },
            )

        mock_transport = httpx.MockTransport(_http_handler)

        async def local_transport(model: str, capability: str, payload: dict, repair: bool) -> dict:
            async with httpx.AsyncClient(
                transport=mock_transport, base_url="https://synthetic.local"
            ) as client:
                resp = await client.post(
                    f"/v1/{capability}",
                    json={"model": model, "capability": capability, "payload": payload, "repair": repair},
                )
                return resp.json()

        async def authority(payload):
            return AuthorizedInputs(("sensitive",), True)

        def make_factory(actor_id: int, queues: dict[str, list[int]]):
            def factory(ctx_obj, skill_code: str, agent: str):
                aid = queues[skill_code].pop(0)
                return RoutedExecution(
                    mysql_factory,
                    reg,
                    {"local": local_transport},
                    authority,
                    actor_id,
                    aid,
                    f"live-routed-{actor_id}-{skill_code}-{uuid4().hex}",
                )

            return factory

        live_settings = settings.model_copy(update={"ai_mock_mode": "false"})
        monkeypatch.setattr(llm_gateway, "get_settings", lambda: live_settings)

        # 4. 路径一：HR1 外层 MySQL（skill 计数 flush）+ PG（GrowthEvent flush）未提交时执行 draft_plan
        async with mysql_factory() as my, pg_factory() as pg:
            ctx1 = Context(my, pg, hr1_user)
            # prepare() 触发 freeze(embed+explain)，coach() 触发 plan，
            # create_plan_approval->validate() 再触发 freeze(embed+explain)
            ctx1.model_execution_factory = make_factory(
                hr1_id,
                {
                    "skill_job_match": [hr1_embed_ap, hr1_explain_ap, hr1_embed_ap, hr1_explain_ap],
                    "skill_training_plan": [hr1_plan_ap],
                },
            )
            await ctx1.skill("skill_training_plan", rate=True)
            await my.flush()
            outer_pg1 = GrowthEvent(
                talent_id=talent_id,
                event_type="live_routed_outer_pg1",
                event_title="实库外层PG写入-HR1",
                summary="验证真实MySQL+PG下外层未提交写入不被RoutedExecution破坏",
                snapshot_json={"phase": "draft_plan"},
            )
            pg.add(outer_pg1)
            await pg.flush()
            outer_pg1_id = outer_pg1.id

            generated_plan = await asyncio.wait_for(
                draft_plan(
                    ctx1,
                    await pg.get(TalentArchive, talent_id),
                    await my.get(Position, job_id),
                    baseline_id=baseline_id,
                    succession_id=draft_id,
                ),
                45,
            )
            plan_id = generated_plan["plan"]["id"]
            approval_id = generated_plan["approval_id"]
            assert generated_plan["plan"]["status"] == "draft"
            assert await pg.get(GrowthEvent, outer_pg1_id) is not None
            await my.commit()
            await pg.commit()

        assert len(transport_calls) == 5
        async with pg_factory() as pg:
            assert await pg.get(GrowthEvent, outer_pg1_id) is not None
            assert (await pg.get(TrainingPlan, plan_id)).status == "draft"
        async with mysql_factory() as my:
            b1 = await my.get(BudgetBatch, batch_id)
            assert b1.reserved == 0 and b1.spent > 0
            dispatches1 = (await my.scalars(select(ModelDispatch))).all()
            assert len(dispatches1) == 5 and all(d.status == "completed" for d in dispatches1)
            assert (
                await my.scalar(
                    select(SkillComponent.call_count).where(
                        SkillComponent.skill_code == "skill_training_plan"
                    )
                )
                == 1
            )

        # 5. 路径二：独立 HR2 外层 MySQL(AuditLog) + PG(GrowthEvent) flush 后执行 validate 与审批生效
        async with mysql_factory() as my, pg_factory() as pg:
            ctx2 = Context(my, pg, hr2_user)
            # validate() + process()->validate_effect() + process()->dispatch() 共 3 次 freeze
            ctx2.model_execution_factory = make_factory(
                hr2_id,
                {
                    "skill_job_match": [
                        hr2_embed_ap,
                        hr2_explain_ap,
                        hr2_embed_ap,
                        hr2_explain_ap,
                        hr2_embed_ap,
                        hr2_explain_ap,
                    ]
                },
            )
            outer_my2 = AuditLog(
                user_id=hr2_id,
                username=hr2_user.username,
                role_code="hr",
                action="live_routed_outer_mysql2",
                resource_type="training_plan",
                resource_id=str(plan_id),
                detail_json={"phase": "approve"},
            )
            my.add(outer_my2)
            await my.flush()
            outer_my2_id = outer_my2.id

            outer_pg2 = GrowthEvent(
                talent_id=talent_id,
                event_type="live_routed_outer_pg2",
                event_title="实库外层PG写入-HR2",
                summary="验证独立HR2重验与审批保留外层未提交写入",
                snapshot_json={"phase": "approve"},
            )
            pg.add(outer_pg2)
            await pg.flush()
            outer_pg2_id = outer_pg2.id

            validated = await asyncio.wait_for(
                evidence.validate(ctx2, await pg.get(TrainingPlan, plan_id)),
                45,
            )
            assert validated["succession_id"] == draft_id
            decided = await asyncio.wait_for(
                approval_service.process(
                    ctx2,
                    await my.get(HITLApproval, approval_id),
                    HITLApproveRequest(review_comment="独立HR2实库核准"),
                    approved=True,
                ),
                45,
            )
            assert decided["status"] == "approved"
            assert await my.get(AuditLog, outer_my2_id) is not None
            assert await pg.get(GrowthEvent, outer_pg2_id) is not None
            await my.commit()
            await pg.commit()

        assert len(transport_calls) == 11
        async with mysql_factory() as my:
            assert await my.get(AuditLog, outer_my2_id) is not None
            assert (await my.get(HITLApproval, approval_id)).status == "approved"
            b2 = await my.get(BudgetBatch, batch_id)
            assert b2.reserved == 0 and b2.spent > b1.spent
            assert await my.scalar(select(func.count()).select_from(ModelDispatch)) == 11
        async with pg_factory() as pg:
            assert await pg.get(GrowthEvent, outer_pg2_id) is not None
            assert (await pg.get(TrainingPlan, plan_id)).status == "active"

        # 6. 守卫：未批准预算零传输、撤权/漂移拒绝、并发重复键单发、未知结果保预留禁重发
        calls_before_guards = len(transport_calls)
        async with mysql_factory() as my, pg_factory() as pg:
            ctx_unapp = Context(my, pg, hr1_user)
            ctx_unapp.model_execution_factory = make_factory(
                hr1_id, {"skill_training_plan": [pending_plan_ap]}
            )
            with pytest.raises(AppException):
                await draft_plan(
                    ctx_unapp,
                    await pg.get(TalentArchive, talent_id),
                    await my.get(Position, job_id),
                    baseline_id=baseline_id,
                )
        assert len(transport_calls) == calls_before_guards

        # 并发重复执行键：仅 1 次进入传输端，重放直接回读
        dup_key = f"live-dup-{uuid4().hex}"
        entered, release = asyncio.Event(), asyncio.Event()
        dup_calls = 0

        async def slow_transport(model, capability, payload, repair):
            nonlocal dup_calls
            dup_calls += 1
            entered.set()
            await release.wait()
            return await local_transport(model, capability, payload, repair)

        def make_dup_exec():
            return RoutedExecution(
                mysql_factory, reg, {"local": slow_transport}, authority, hr1_id, hr1_plan_ap, dup_key
            )

        t_first = asyncio.create_task(
            make_dup_exec().execute(
                "training_m7_plan", "chat", plan_payload, CourseSelection.model_validate
            )
        )
        await asyncio.wait_for(entered.wait(), 10)
        try:
            with pytest.raises(AppException):
                await make_dup_exec().execute(
                    "training_m7_plan", "chat", plan_payload, CourseSelection.model_validate
                )
        finally:
            release.set()
            res_first = await asyncio.wait_for(t_first, 20)
        assert dup_calls == 1
        res_replay = await make_dup_exec().execute(
            "training_m7_plan", "chat", plan_payload, CourseSelection.model_validate
        )
        assert res_replay == res_first and dup_calls == 1

        # 未知结果（TimeoutError）：保留预算预留、不自动重发、同键重放拒绝
        uncertain_key = f"live-uncertain-{uuid4().hex}"
        timeout_calls = 0

        async def timeout_transport(*args):
            nonlocal timeout_calls
            timeout_calls += 1
            raise TimeoutError("synthetic transport timeout")

        uncertain_exec = RoutedExecution(
            mysql_factory, reg, {"local": timeout_transport}, authority, hr1_id, hr1_plan_ap, uncertain_key
        )
        with pytest.raises(AppException) as err_timeout:
            await uncertain_exec.execute(
                "training_m7_plan", "chat", plan_payload, CourseSelection.model_validate
            )
        assert err_timeout.value.code == ErrorCode.AI_UPSTREAM_ERROR
        assert timeout_calls == 1
        async with mysql_factory() as my:
            assert (await my.get(BudgetBatch, batch_id)).reserved > 0
            disp = await my.scalar(
                select(ModelDispatch).where(ModelDispatch.call_key == uncertain_key)
            )
            assert disp is not None and disp.status == "uncertain"
        with pytest.raises(AppException):
            await uncertain_exec.execute(
                "training_m7_plan", "chat", plan_payload, CourseSelection.model_validate
            )
        assert timeout_calls == 1

        # 撤权与来源漂移拒绝（基于新建 draft 状态计划验证）
        async with pg_factory() as pg:
            plan_for_drift = await pg.get(TrainingPlan, plan_id)
            plan_for_drift.status = "draft"
            await pg.commit()
        async with mysql_factory() as my:
            ep = await my.scalar(select(AuthEpoch).where(AuthEpoch.user_id == hr2_id))
            ep.epoch += 1
            await my.commit()
        async with mysql_factory() as my, pg_factory() as pg:
            ctx_rev = Context(my, pg, hr2_user)
            ctx_rev.access = AccessService(my, pg, hr2_user, "m0")
            ctx_rev.model_execution_factory = make_factory(
                hr2_id, {"skill_job_match": [hr2_embed_ap, hr2_explain_ap]}
            )
            with pytest.raises(AppException) as rev_err:
                # Production access-enabled entrypoints refresh the identity first.
                # A legacy Context without AccessService cannot enforce AuthEpoch.
                await ctx_rev.access.refresh()
                await evidence.validate(ctx_rev, await pg.get(TrainingPlan, plan_id))
            assert rev_err.value.code in (ErrorCode.UNAUTHORIZED, ErrorCode.FORBIDDEN)

        async with mysql_factory() as my:
            ep = await my.scalar(select(AuthEpoch).where(AuthEpoch.user_id == hr2_id))
            ep.epoch = 1
            await my.commit()
        async with pg_factory() as pg:
            t_drift = await pg.get(TalentArchive, talent_id)
            t_drift.work_years = (t_drift.work_years or 1) + 5
            await pg.commit()
        async with mysql_factory() as my, pg_factory() as pg:
            ctx_drift = Context(my, pg, hr2_user)
            ctx_drift.model_execution_factory = make_factory(
                hr2_id, {"skill_job_match": [hr2_embed_ap, hr2_explain_ap]}
            )
            with pytest.raises(AppException) as drift_err:
                await evidence.validate(ctx_drift, await pg.get(TrainingPlan, plan_id))
            assert drift_err.value.code == ErrorCode.VERSION_CONFLICT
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
                    assert re.fullmatch(r"tc_m7_routed_[0-9a-f]{32}", label)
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

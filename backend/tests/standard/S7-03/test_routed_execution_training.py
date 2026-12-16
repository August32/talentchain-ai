"""Real RoutedExecution + httpx.MockTransport tests for M7 training & succession validation."""

import importlib.util
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import func, select

from app.ai import llm_gateway
from app.ai.prompts import render_prompt
from app.core.config import Settings
from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import AuthEpoch, BudgetBatch, ModelRoute
from app.models.model_execution import ModelDispatch, ModelExecutionApproval
from app.models.mysql_models import AuditLog, Position, TrainingCourse
from app.models.pgsql_models import GrowthEvent, TalentArchive, TrainingPlan
from app.services.context import Context
from app.services.model_routes.execution import RoutedExecution, digest
from app.services.model_routes.routing import AuthorizedInputs, Registry
from app.services.training import evidence
from app.services.training_service import draft_plan

_CHAIN_PATH = Path(__file__).resolve().parent / "test_training_chain.py"
_SPEC = importlib.util.spec_from_file_location("m7_routed_chain_helpers", _CHAIN_PATH)
_CHAIN = importlib.util.module_from_spec(_SPEC)
assert _SPEC and _SPEC.loader
_SPEC.loader.exec_module(_CHAIN)


def _auth_user(user_id: int, username: str, display_name: str, epoch: int = 1) -> CurrentUser:
    return CurrentUser(
        user_id=user_id,
        username=username,
        display_name=display_name,
        role_code="hr",
        dept_id=1,
        data_scope="all",
        jti=f"jti-routed-{username}-{epoch}",
        exp=int((datetime.now(UTC) + timedelta(hours=1)).timestamp()),
        auth_epoch=epoch,
    )


def _registry() -> Registry:
    return Registry(
        [
            dict(
                endpoint_ref="local",
                label="Synthetic Local Endpoint",
                domain="local",
                capabilities=["chat", "embedding"],
                models=["m-chat", "m-embed"],
                available=True,
                price=dict(currency="CNY", input_per_million="1", output_per_million="1"),
            )
        ]
    )


async def _seed_routes_and_budget(db, *, batch_status: str = "approved") -> int:
    batch = BudgetBatch(
        approver_id=1,
        unit_price=1,
        currency="CNY",
        budget=Decimal("100"),
        reserved=Decimal("0"),
        spent=Decimal("0"),
        status=batch_status,
    )
    db.add(batch)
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
    await db.commit()
    return batch.id


async def _approve_payload(
    db,
    *,
    batch_id: int,
    actor_id: int,
    scene: str,
    capability: str,
    model_name: str,
    payload: dict,
    output_limit: int = 4096,
) -> int:
    approval = ModelExecutionApproval(
        batch_id=batch_id,
        actor_id=actor_id,
        payload_digest=digest(payload),
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        scope=dict(
            scene=scene,
            capability=capability,
            data_class="sensitive",
            attempts=1,
            input_limit=100000,
            output_limit=output_limit,
            cost_limit="10",
            endpoints=["local"],
            models=[model_name],
        ),
    )
    db.add(approval)
    await db.commit()
    return approval.id


def _build_local_http_transport(transport_calls: list[dict], *, course_ids: list[int]):
    """Synthetic httpx.MockTransport; zero real sockets, zero real keys/providers."""

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        transport_calls.append(
            {"url": str(request.url), "capability": body["capability"], "model": body["model"]}
        )
        if body["capability"] == "embedding":
            texts = body["payload"]["texts"]
            vectors = [[0.03125] * 1024 for _ in texts]
            return httpx.Response(
                200,
                json={"data": vectors, "input_tokens": 16, "output_tokens": 0},
            )
        plan_data = {
            "plan_title": "受控执行链合成培养计划",
            "recommended_course_ids": course_ids,
        }
        return httpx.Response(
            200,
            json={"data": plan_data, "input_tokens": 120, "output_tokens": 48},
        )

    mock_transport = httpx.MockTransport(handler)

    async def local_transport(model: str, capability: str, payload: dict, repair: bool) -> dict:
        async with httpx.AsyncClient(
            transport=mock_transport, base_url="https://synthetic.local"
        ) as client:
            resp = await client.post(
                f"/v1/{capability}",
                json={
                    "model": model,
                    "capability": capability,
                    "payload": payload,
                    "repair": repair,
                },
            )
            return resp.json()

    return local_transport


def _embedding_payload_for_job(job: Position) -> dict:
    query = json.dumps(
        {
            "job_id": job.id,
            "skills": job.required_skills_json,
            "requirements": job.required_qualifications_json,
        },
        ensure_ascii=False,
    )
    return {"texts": [query]}


async def _training_plan_payload(
    world, talent: TalentArchive, job: Position, courses: list[dict], preference: str | None = None
) -> dict:
    from app.ai.agents.training_coach import CourseSelection
    from app.services.training.gaps import capability_gaps

    weaknesses, _ = capability_gaps(talent.radar_scores, job.standard_radar_json)
    data = {
        "scene": "training_plan",
        "talent_level": talent.talent_level,
        "weaknesses": weaknesses,
        "courses": courses,
    }
    return {
        "data": data,
        "images": None,
        "preference": preference,
        "prompt": render_prompt(
            "training_m7_plan",
            {**data, "output_schema": CourseSelection.model_json_schema()},
            preference,
        ),
        "max_tokens": 4096,
        "temperature": 0.1,
    }


async def test_routed_execution_local_transport_training_and_succession_with_outer_writes(
    world, monkeypatch
):
    """Run real RoutedExecution + httpx.MockTransport through prepare, coach, and validate."""
    c1_id, c2_id = await _CHAIN._prepare_courses_and_job(world, freeze_position=True)
    hr1_headers = await _CHAIN._hr1_headers(world)
    hr2_id, hr2_headers = await _CHAIN._add_hr_user(world, "hr2_routed", "合成HR二受控")
    _, hr3_headers = await _CHAIN._add_hr_user(world, "hr3_routed", "合成HR三受控")
    emp_headers = await _CHAIN._emp_headers(world)

    paper_v1 = await _CHAIN._create_frozen_paper(world, hr1_headers, "routed-v1")
    baseline_id, _ = await _CHAIN._run_approved_assessment(
        world,
        hr1_headers,
        hr2_headers,
        hr3_headers,
        emp_headers,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-routed-base",
    )
    draft_id = await _CHAIN._ensure_succession_draft(world, hr1_headers, idempotency_key="succ-routed-1")

    async with world.mysql() as db:
        batch_id = await _seed_routes_and_budget(db, batch_status="approved")
        job = await db.get(Position, 1)
        all_courses = (
            await db.scalars(select(TrainingCourse).where(TrainingCourse.deleted_at.is_(None)))
        ).all()
        course_dicts = [
            {
                "course_id": c.id,
                "course_title": c.course_title,
                "target_level": c.target_level,
                "summary": c.course_summary,
            }
            for c in all_courses
        ]
    async with world.pg() as pg:
        talent_snap = await pg.get(TalentArchive, 1)
        talent_snap.radar_scores = {"专业技术": 0.0, "业务理解": 60.0}

    embed_payload = _embedding_payload_for_job(job)
    plan_payload = await _training_plan_payload(world, talent_snap, job, course_dicts)

    async with world.mysql() as db:
        hr1_embed_approval = await _approve_payload(
            db,
            batch_id=batch_id,
            actor_id=2,
            scene="embedding",
            capability="embedding",
            model_name="m-embed",
            payload=embed_payload,
            output_limit=0,
        )
        hr1_plan_approval = await _approve_payload(
            db,
            batch_id=batch_id,
            actor_id=2,
            scene="training_m7_plan",
            capability="chat",
            model_name="m-chat",
            payload=plan_payload,
            output_limit=4096,
        )
        hr2_embed_approval = await _approve_payload(
            db,
            batch_id=batch_id,
            actor_id=hr2_id,
            scene="embedding",
            capability="embedding",
            model_name="m-embed",
            payload=embed_payload,
            output_limit=0,
        )

    transport_calls: list[dict] = []
    local_transport = _build_local_http_transport(transport_calls, course_ids=[c1_id, c2_id])
    reg = _registry()

    async def authority(payload):
        return AuthorizedInputs(("sensitive",), True)

    def make_factory(actor_id: int, embed_aid: int, plan_aid: int | None):
        def factory(ctx_obj, skill_code: str, agent: str):
            aid = embed_aid if skill_code == "skill_job_match" else plan_aid
            return RoutedExecution(
                world.mysql,
                reg,
                {"local": local_transport},
                authority,
                actor_id,
                aid,
                f"routed-{actor_id}-{skill_code}-{uuid4().hex}",
            )

        return factory

    live_settings = Settings(ai_mock_mode="false")
    monkeypatch.setattr(llm_gateway, "get_settings", lambda: live_settings)
    # 1. HR1 外层 MySQL + PG 均已写入并 flush，运行完整 draft_plan（prepare + coach + validate）
    hr1_user = _auth_user(2, "hr1", "合成HR一", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        ctx.model_execution_factory = make_factory(2, hr1_embed_approval, hr1_plan_approval)

        await ctx.skill("skill_training_plan", rate=True)
        await mysql.flush()

        outer_pg = GrowthEvent(
            talent_id=1,
            event_type="routed_outer_pg_prepare",
            event_title="受控执行外层PG写入",
            summary="验证真实RoutedExecution不丢失外层PG与MySQL写入",
            snapshot_json={"phase": "draft_plan"},
        )
        pg.add(outer_pg)
        await pg.flush()
        outer_pg_id = outer_pg.id

        talent = await pg.get(TalentArchive, 1)
        job_row = await mysql.get(Position, 1)
        created = await draft_plan(
            ctx,
            talent,
            job_row,
            baseline_id=baseline_id,
            succession_id=draft_id,
        )
        plan_id = created["plan"]["id"]
        assert created["plan"]["status"] == "draft"
        assert await pg.get(GrowthEvent, outer_pg_id) is not None
        await mysql.commit()
        await pg.commit()

    # 核验外层写入与预算/调用持久记录
    async with world.pg() as pg:
        assert await pg.get(GrowthEvent, outer_pg_id) is not None
        assert await pg.get(TrainingPlan, plan_id) is not None
    async with world.mysql() as db:
        batch = await db.get(BudgetBatch, batch_id)
        assert batch.reserved == 0
        assert batch.spent > 0
        dispatches = (await db.scalars(select(ModelDispatch))).all()
        assert len(dispatches) >= 1
        assert all(d.status == "completed" for d in dispatches)
    assert any(c["capability"] == "chat" for c in transport_calls)

    # 2. 独立审批人 HR2 外层 MySQL + PG 写入 flush 后执行 evidence.validate
    hr2_user = _auth_user(hr2_id, "hr2_routed", "合成HR二受控", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx2 = Context(mysql, pg, hr2_user)
        ctx2.model_execution_factory = make_factory(hr2_id, hr2_embed_approval, None)

        outer_mysql = AuditLog(
            user_id=hr2_id,
            username="hr2_routed",
            role_code="hr",
            action="routed_outer_mysql_validate",
            resource_type="training_plan",
            resource_id=str(plan_id),
            detail_json={"phase": "validate"},
        )
        mysql.add(outer_mysql)
        await mysql.flush()
        outer_mysql_id = outer_mysql.id

        outer_pg2 = GrowthEvent(
            talent_id=1,
            event_type="routed_outer_pg_validate",
            event_title="受控执行外层PG-validate",
            summary="验证独立HR2重验不丢失外层写入",
            snapshot_json={"phase": "validate"},
        )
        pg.add(outer_pg2)
        await pg.flush()
        outer_pg2_id = outer_pg2.id

        draft_row = await pg.get(TrainingPlan, plan_id)
        manifest = await evidence.validate(ctx2, draft_row)
        assert manifest["succession_id"] == draft_id
        assert await mysql.get(AuditLog, outer_mysql_id) is not None
        assert await pg.get(GrowthEvent, outer_pg2_id) is not None
        await mysql.commit()
        await pg.commit()

    # 3. 撤权与来源漂移后必须停止
    async with world.mysql() as db:
        epoch_row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == hr2_id))
        epoch_row.epoch += 1
        await db.commit()
    async with world.mysql() as mysql, world.pg() as pg:
        ctx_rev = Context(mysql, pg, hr2_user)
        ctx_rev.model_execution_factory = make_factory(hr2_id, hr2_embed_approval, None)
        with pytest.raises(AppException) as rev_err:
            await evidence.validate(ctx_rev, await pg.get(TrainingPlan, plan_id))
        assert rev_err.value.code in (ErrorCode.UNAUTHORIZED, ErrorCode.FORBIDDEN)

    async with world.mysql() as db:
        epoch_row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == hr2_id))
        epoch_row.epoch = 1
        await db.commit()
    async with world.pg() as pg:
        t_row = await pg.get(TalentArchive, 1)
        t_row.work_years = (t_row.work_years or 1) + 5
        await pg.commit()
    async with world.mysql() as mysql, world.pg() as pg:
        ctx_drift = Context(mysql, pg, hr2_user)
        ctx_drift.model_execution_factory = make_factory(hr2_id, hr2_embed_approval, None)
        with pytest.raises(AppException) as drift_err:
            await evidence.validate(ctx_drift, await pg.get(TrainingPlan, plan_id))
        assert drift_err.value.code == ErrorCode.VERSION_CONFLICT


async def test_routed_execution_blocks_unapproved_budget_or_scope_before_transport(
    world, monkeypatch
):
    """Unapproved budget batch or missing/mismatched approval must never invoke local transport."""
    c1_id, c2_id = await _CHAIN._prepare_courses_and_job(world, freeze_position=True)
    hr1_headers = await _CHAIN._hr1_headers(world)
    _, hr2_headers = await _CHAIN._add_hr_user(world, "hr2_unapp", "合成HR二未批")
    _, hr3_headers = await _CHAIN._add_hr_user(world, "hr3_unapp", "合成HR三未批")
    emp_headers = await _CHAIN._emp_headers(world)

    paper_v1 = await _CHAIN._create_frozen_paper(world, hr1_headers, "unapp-v1")
    baseline_id, _ = await _CHAIN._run_approved_assessment(
        world,
        hr1_headers,
        hr2_headers,
        hr3_headers,
        emp_headers,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-unapp-base",
    )

    # 1. 预算批次为 pending（未批准）时，本地传输端严禁被调用
    async with world.mysql() as db:
        pending_batch_id = await _seed_routes_and_budget(db, batch_status="pending")
        job = await db.get(Position, 1)
        all_courses = (
            await db.scalars(select(TrainingCourse).where(TrainingCourse.deleted_at.is_(None)))
        ).all()
        course_dicts = [
            {
                "course_id": c.id,
                "course_title": c.course_title,
                "target_level": c.target_level,
                "summary": c.course_summary,
            }
            for c in all_courses
        ]
    async with world.pg() as pg:
        t_snap = await pg.get(TalentArchive, 1)
        t_snap.radar_scores = {"专业技术": 0.0, "业务理解": 60.0}
    plan_payload = await _training_plan_payload(world, t_snap, job, course_dicts)
    async with world.mysql() as db:
        pending_approval_id = await _approve_payload(
            db,
            batch_id=pending_batch_id,
            actor_id=2,
            scene="training_m7_plan",
            capability="chat",
            model_name="m-chat",
            payload=plan_payload,
        )

    transport_calls: list[dict] = []
    local_transport = _build_local_http_transport(transport_calls, course_ids=[c1_id, c2_id])
    reg = _registry()

    async def authority(payload):
        return AuthorizedInputs(("sensitive",), True)

    live_settings = Settings(ai_mock_mode="false")
    monkeypatch.setattr(llm_gateway, "get_settings", lambda: live_settings)
    hr1_user = _auth_user(2, "hr1", "合成HR一", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        ctx.model_execution_factory = lambda c, code, agent: RoutedExecution(
            world.mysql,
            reg,
            {"local": local_transport},
            authority,
            2,
            pending_approval_id,
            f"unapproved-budget-{uuid4().hex}",
        )
        with pytest.raises(AppException):
            await draft_plan(
                ctx,
                await pg.get(TalentArchive, 1),
                await mysql.get(Position, 1),
                baseline_id=baseline_id,
            )
    assert transport_calls == []

    # 2. 不存在的审批单（未批准来源）同样禁止调用传输端
    async with world.mysql() as mysql, world.pg() as pg:
        ctx2 = Context(mysql, pg, hr1_user)
        ctx2.model_execution_factory = lambda c, code, agent: RoutedExecution(
            world.mysql,
            reg,
            {"local": local_transport},
            authority,
            2,
            999999,
            f"missing-approval-{uuid4().hex}",
        )
        with pytest.raises(AppException):
            await draft_plan(
                ctx2,
                await pg.get(TalentArchive, 1),
                await mysql.get(Position, 1),
                baseline_id=baseline_id,
            )
    assert transport_calls == []
    async with world.pg() as pg:
        assert await pg.scalar(select(func.count()).select_from(TrainingPlan)) == 0

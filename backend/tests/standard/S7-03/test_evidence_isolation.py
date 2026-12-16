"""Regression tests for isolated succession-source validation and skill record/rate guards."""

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import AuthEpoch
from app.models.mysql_models import AuditLog, Position, SkillComponent
from app.models.pgsql_models import GrowthEvent, TalentArchive, TrainingPlan
from app.services.access.engine import AccessService
from app.services.context import Context
from app.services.training import evidence

_CHAIN_PATH = Path(__file__).resolve().parent / "test_training_chain.py"
_SPEC = importlib.util.spec_from_file_location("m7_training_chain_helpers", _CHAIN_PATH)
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
        jti=f"jti-{username}-{epoch}",
        exp=int((datetime.now(UTC) + timedelta(hours=1)).timestamp()),
        auth_epoch=epoch,
    )


async def _attach_access(world, ctx: Context, mysql, pg, user: CurrentUser) -> None:
    if getattr(world.app.state, "access_policy_ready", False):
        ctx.access = AccessService(
            mysql, pg, user, getattr(world.app.state, "access_space_key", None)
        )
        await ctx.access.refresh()


async def _skill_count(world, code: str) -> int:
    async with world.mysql() as db:
        row = await db.scalar(select(SkillComponent).where(SkillComponent.skill_code == code))
        assert row is not None
        return row.call_count


async def test_evidence_prepare_and_validate_preserve_outer_mysql_and_pg_writes(world):
    """Outer flushed MySQL & PG writes survive isolated matching.freeze rollback."""
    c1_id, _ = await _CHAIN._prepare_courses_and_job(world, freeze_position=True)
    hr1_headers = await _CHAIN._hr1_headers(world)
    hr2_id, hr2_headers = await _CHAIN._add_hr_user(world, "hr2_iso", "合成HR二隔离")
    _, hr3_headers = await _CHAIN._add_hr_user(world, "hr3_iso", "合成HR三隔离")
    emp_headers = await _CHAIN._emp_headers(world)

    paper_v1 = await _CHAIN._create_frozen_paper(world, hr1_headers, "iso-v1")
    baseline_id, _ = await _CHAIN._run_approved_assessment(
        world,
        hr1_headers,
        hr2_headers,
        hr3_headers,
        emp_headers,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-iso-base",
    )
    draft_id = await _CHAIN._ensure_succession_draft(world, hr1_headers)
    match_count_before = await _skill_count(world, "skill_job_match")
    plan_count_before = await _skill_count(world, "skill_training_plan")

    # 1. prepare() 分支：外层 MySQL（技能计数 + flush）与 PG（业务行 + flush）均已持写，
    # 隔离会话内 matching.freeze 真实 rollback 且 record=False 不改 skill_job_match.call_count
    hr1_user = _auth_user(2, "hr1", "合成HR一", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        await _attach_access(world, ctx, mysql, pg, hr1_user)

        await ctx.skill("skill_training_plan", rate=True)
        await mysql.flush()

        marker_prepare = GrowthEvent(
            talent_id=1,
            event_type="isolation_prepare_probe",
            event_title="外层未提交PG行-prepare",
            summary="验证 matching.freeze 的真实 rollback 不得回滚外层 PG/MySQL 事务",
            snapshot_json={"probe": "prepare"},
        )
        pg.add(marker_prepare)
        await pg.flush()
        marker_prepare_id = marker_prepare.id

        talent = await pg.get(TalentArchive, 1)
        job = await mysql.get(Position, 1)
        _, _, manifest = await evidence.prepare(
            ctx,
            talent,
            job,
            assessment_id=baseline_id,
            succession_id=draft_id,
        )
        assert manifest["succession_id"] == draft_id
        assert manifest["baseline_id"] == baseline_id

        # 显式回读外层未提交 PG 对象，且准备计划并一并提交
        reloaded_marker = await pg.get(GrowthEvent, marker_prepare_id)
        assert reloaded_marker is not None
        assert reloaded_marker.event_title == "外层未提交PG行-prepare"

        frozen_courses = await evidence.freeze_courses(
            ctx,
            [{"course_id": c1_id, "course_title": "技术进阶", "is_completed": False}],
        )
        plan_row = TrainingPlan(
            talent_id=1,
            source_assessment_id=baseline_id,
            baseline_id=baseline_id,
            comparable_dimensions={"schema": "training_m7:1", **manifest},
            plan_title="隔离事务回归培养计划",
            weakness_diagnosis=manifest["weaknesses"],
            course_items_json=frozen_courses,
            status="draft",
        )
        pg.add(plan_row)
        await pg.flush()
        plan_id = plan_row.id

        await mysql.commit()
        await pg.commit()

    # 核验外层 MySQL（skill_training_plan +1）与 PG 写入均落库，且 skill_job_match 未被递增
    assert await _skill_count(world, "skill_training_plan") == plan_count_before + 1
    assert await _skill_count(world, "skill_job_match") == match_count_before
    async with world.pg() as pg:
        persisted_marker = await pg.get(GrowthEvent, marker_prepare_id)
        assert persisted_marker is not None
        assert persisted_marker.event_type == "isolation_prepare_probe"
        assert await pg.get(TrainingPlan, plan_id) is not None

    # 2. validate() 继任分支（独立审批人 HR2）：
    # 外层 MySQL（AuditLog + flush）与 PG（GrowthEvent + flush）均持写
    hr2_user = _auth_user(hr2_id, "hr2_iso", "合成HR二隔离", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx2 = Context(mysql, pg, hr2_user)
        await _attach_access(world, ctx2, mysql, pg, hr2_user)

        mysql_probe = AuditLog(
            user_id=hr2_id,
            username="hr2_iso",
            role_code="hr",
            action="isolation_validate_mysql_probe",
            resource_type="training_plan",
            resource_id=str(plan_id),
            detail_json={"probe": "validate"},
        )
        mysql.add(mysql_probe)
        await mysql.flush()
        mysql_probe_id = mysql_probe.id

        marker_validate = GrowthEvent(
            talent_id=1,
            event_type="isolation_validate_probe",
            event_title="外层未提交PG行-validate",
            summary="验证 validate 继任重验的真实 rollback 不得回滚外层事务",
            snapshot_json={"probe": "validate"},
        )
        pg.add(marker_validate)
        await pg.flush()
        marker_validate_id = marker_validate.id

        draft_plan = await pg.get(TrainingPlan, plan_id)
        validated_manifest = await evidence.validate(ctx2, draft_plan)
        assert validated_manifest["succession_id"] == draft_id

        assert await mysql.get(AuditLog, mysql_probe_id) is not None
        reloaded_validate = await pg.get(GrowthEvent, marker_validate_id)
        assert reloaded_validate is not None
        assert reloaded_validate.event_title == "外层未提交PG行-validate"

        await mysql.commit()
        await pg.commit()

    assert await _skill_count(world, "skill_job_match") == match_count_before
    async with world.mysql() as mysql:
        assert await mysql.get(AuditLog, mysql_probe_id) is not None
    async with world.pg() as pg:
        assert await pg.get(GrowthEvent, marker_validate_id) is not None

    # 3. 撤权后（AuthEpoch 递增）validate 必须拒绝
    async with world.mysql() as mysql:
        epoch_row = await mysql.scalar(select(AuthEpoch).where(AuthEpoch.user_id == hr2_id))
        epoch_row.epoch += 1
        await mysql.commit()

    async with world.mysql() as mysql, world.pg() as pg:
        ctx_revoked = Context(mysql, pg, hr2_user)
        await _attach_access(world, ctx_revoked, mysql, pg, hr2_user)
        draft_plan = await pg.get(TrainingPlan, plan_id)
        with pytest.raises(AppException) as revoked_err:
            await evidence.validate(ctx_revoked, draft_plan)
        assert revoked_err.value.code in (ErrorCode.UNAUTHORIZED, ErrorCode.FORBIDDEN)

    # 4. 恢复 HR2 授权后，若继任来源投影变化，validate 必须 409 拒绝
    async with world.mysql() as mysql:
        epoch_row = await mysql.scalar(select(AuthEpoch).where(AuthEpoch.user_id == hr2_id))
        epoch_row.epoch = 1
        await mysql.commit()
    async with world.pg() as pg:
        talent = await pg.get(TalentArchive, 1)
        talent.work_years = (talent.work_years or 1) + 5
        await pg.commit()

    async with world.mysql() as mysql, world.pg() as pg:
        ctx_drifted = Context(mysql, pg, hr2_user)
        await _attach_access(world, ctx_drifted, mysql, pg, hr2_user)
        draft_plan = await pg.get(TrainingPlan, plan_id)
        with pytest.raises(AppException) as drifted_err:
            await evidence.validate(ctx_drifted, draft_plan)
        assert drifted_err.value.code == ErrorCode.VERSION_CONFLICT


async def test_skill_record_false_enforces_disabled_and_default_records_and_rate_limits(world):
    """Verify record=False enforces SKILL_DISABLED without counting, while default still counts/limits."""
    hr1_user = _auth_user(2, "hr1", "合成HR一", epoch=1)
    before = await _skill_count(world, "skill_job_match")

    # 1. record=False 不自增 call_count，也不登记 skills_seen
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        await ctx.skill("skill_job_match", rate=False, record=False)
        assert "skill_job_match" not in ctx.skills_seen
        await mysql.commit()
    assert await _skill_count(world, "skill_job_match") == before

    # 2. 默认 record=True 仍正常计数并登记 skills_seen
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        await ctx.skill("skill_job_match")
        assert "skill_job_match" in ctx.skills_seen
        await mysql.commit()
    assert await _skill_count(world, "skill_job_match") == before + 1

    # 3. 禁用 skill_job_match 后，record=False 仍必须抛 SKILL_DISABLED
    async with world.mysql() as mysql:
        row = await mysql.scalar(
            select(SkillComponent).where(SkillComponent.skill_code == "skill_job_match")
        )
        row.is_enabled = 0
        await mysql.commit()

    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        with pytest.raises(AppException) as disabled_err:
            await ctx.skill("skill_job_match", rate=False, record=False)
        assert disabled_err.value.code == ErrorCode.SKILL_DISABLED

    # 4. 恢复启用并预置超限计数，确认 rate=True 仍执行限流
    async with world.mysql() as mysql:
        row = await mysql.scalar(
            select(SkillComponent).where(SkillComponent.skill_code == "skill_job_match")
        )
        row.is_enabled = 1
        await mysql.commit()

    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        key = f"tc:ratelimit:ai:{hr1_user.user_id}:{datetime.now(UTC):%Y%m%d%H%M}"
        for _ in range(get_settings().ai_rate_limit_per_minute):
            await ctx.redis.incr(key)
        with pytest.raises(AppException) as rate_err:
            await ctx.skill("skill_job_match", rate=True)
        assert rate_err.value.code == ErrorCode.RATE_LIMITED

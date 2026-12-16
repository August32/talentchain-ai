"""Regression tests for isolated succession-source validation in evidence.py."""

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import AuthEpoch
from app.models.mysql_models import Position
from app.models.pgsql_models import GrowthEvent, TalentArchive, TrainingPlan
from app.services.access.engine import AccessService
from app.services.context import Context
from app.services.training import evidence
from app.services.versions import capture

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


async def test_evidence_prepare_and_validate_preserve_outer_pg_writes_and_reject_revoked_or_drifted(
    world,
):
    """Prove matching.freeze rollback stays in isolated session and never rolls back outer PG writes."""
    c1_id, _ = await _CHAIN._prepare_courses_and_job(world)
    async with world.mysql() as mysql:
        job0 = await mysql.get(Position, 1)
        await capture(mysql, "position", job0, 2, "初始化岗位基线版本")
        await mysql.commit()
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

    # 1. prepare() 分支：调用前在外层 PG 事务写入并 flush 未提交业务行，重验后仍可回读并正常提交
    hr1_user = _auth_user(2, "hr1", "合成HR一", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, hr1_user)
        await _attach_access(world, ctx, mysql, pg, hr1_user)

        marker_prepare = GrowthEvent(
            talent_id=1,
            event_type="isolation_prepare_probe",
            event_title="外层未提交PG行-prepare",
            summary="验证 matching.freeze 的真实 rollback 不得回滚外层 PG 事务",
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

        # 显式回读外层未提交对象：若被 rollback，此处将为 None
        reloaded_marker = await pg.get(GrowthEvent, marker_prepare_id)
        assert reloaded_marker is not None
        assert reloaded_marker.event_title == "外层未提交PG行-prepare"

        # 在同一外层事务中创建 draft TrainingPlan 并冻结课程，一并提交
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

    # 新会话核验外层写入与计划均已持久落库
    async with world.pg() as pg:
        persisted_marker = await pg.get(GrowthEvent, marker_prepare_id)
        assert persisted_marker is not None
        assert persisted_marker.event_type == "isolation_prepare_probe"
        assert await pg.get(TrainingPlan, plan_id) is not None

    # 2. validate() 继任分支（使用不同 HR 审批人 HR2）：同样创建未提交 PG 业务行并 flush，验证不被回滚
    hr2_user = _auth_user(hr2_id, "hr2_iso", "合成HR二隔离", epoch=1)
    async with world.mysql() as mysql, world.pg() as pg:
        ctx2 = Context(mysql, pg, hr2_user)
        await _attach_access(world, ctx2, mysql, pg, hr2_user)

        marker_validate = GrowthEvent(
            talent_id=1,
            event_type="isolation_validate_probe",
            event_title="外层未提交PG行-validate",
            summary="验证 validate 继任重验的真实 rollback 不得回滚外层 PG 事务",
            snapshot_json={"probe": "validate"},
        )
        pg.add(marker_validate)
        await pg.flush()
        marker_validate_id = marker_validate.id

        draft_plan = await pg.get(TrainingPlan, plan_id)
        validated_manifest = await evidence.validate(ctx2, draft_plan)
        assert validated_manifest["succession_id"] == draft_id

        reloaded_validate = await pg.get(GrowthEvent, marker_validate_id)
        assert reloaded_validate is not None
        assert reloaded_validate.event_title == "外层未提交PG行-validate"

        await pg.commit()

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

    # 4. 恢复 HR2 授权后，若继任来源投影变化（岗位/人才快照变化），validate 必须 409 拒绝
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

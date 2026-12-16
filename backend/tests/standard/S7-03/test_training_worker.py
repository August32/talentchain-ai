"""Isolated SQLite/MySQL+PG tests for app/workers/training.py tick() and run(once=True)."""

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select

from app.core.config import Settings
from app.core.security import create_access_token, decode_access_token
from app.models.governance import AuthEpoch, UserRoleBinding
from app.models.mysql_models import Notification, TrainingCourse, User
from app.models.pgsql_models import TalentArchive, TrainingPlan
from app.schemas import access as access_schemas
from app.services.access import management as access_mgmt
from app.services.access.engine import AccessService
from app.workers import training as training_worker

_CHAIN_PATH = Path(__file__).resolve().parent / "test_training_chain.py"
_SPEC = importlib.util.spec_from_file_location("m7_worker_chain_helpers", _CHAIN_PATH)
_CHAIN = importlib.util.module_from_spec(_SPEC)
assert _SPEC and _SPEC.loader
_SPEC.loader.exec_module(_CHAIN)


async def _add_employee_with_talent(
    world, username: str, full_name: str
) -> tuple[int, int, dict[str, str]]:
    async with world.mysql() as db:
        user = User(
            username=username,
            password_hash="synthetic-hash",
            display_name=full_name,
            role_code="employee",
            dept_id=1,
            data_scope="self",
            is_active=1,
        )
        db.add(user)
        await db.flush()
        db.add(AuthEpoch(user_id=user.id, epoch=1))
        await db.commit()
        user_id = user.id
    async with world.pg() as pg:
        talent = TalentArchive(
            user_id=user_id,
            full_name=full_name,
            dept_id=1,
            job_id=1,
            job_name="AI工程师",
            talent_level="L2",
            person_status="in_service",
            radar_scores={"专业技术": 50, "业务理解": 50},
        )
        pg.add(talent)
        await pg.commit()
        talent_id = talent.id
    token = create_access_token(
        user_id=user_id,
        username=username,
        display_name=full_name,
        role_code="employee",
        dept_id=1,
        data_scope="self",
        auth_epoch=1,
    )[0]
    return user_id, talent_id, {"Authorization": f"Bearer {token}"}


async def _create_approved_active_plan_for_talent(
    world,
    *,
    talent_id: int,
    hr1_headers: dict[str, str],
    hr2_headers: dict[str, str],
    hr3_headers: dict[str, str],
    emp_headers: dict[str, str],
    paper_version_id: int,
    suffix: str,
) -> int:
    gen_exam = await world.client.post(
        "/api/v1/assessments/generate",
        headers=hr1_headers,
        json={
            "talent_ids": [talent_id],
            "job_id": 1,
            "difficulty_level": "L2",
            "question_count": 3,
            "time_limit_minutes": 30,
            "paper_version_id": paper_version_id,
        },
    )
    assert gen_exam.status_code == 200, gen_exam.text
    exam_data = gen_exam.json()["data"]
    assessment_id = exam_data["preview_papers"][0]["id"]
    exam_approval_id = exam_data["approval_ids"][0]

    assert (
        await world.client.post(
            f"/api/v1/approvals/{exam_approval_id}/approve",
            headers=hr2_headers,
            json={"comment": f"批准派发测评-{suffix}"},
        )
    ).status_code == 200
    assert (
        await world.client.get(f"/api/v1/assessments/{assessment_id}/session", headers=emp_headers)
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{assessment_id}/submit",
            headers=emp_headers,
            json={
                "answers_json": [
                    {"question_idx": 0, "answer": "B"},
                    {"question_idx": 1, "answer": "完整作答留痕要点"},
                ]
            },
        )
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{assessment_id}/reviews",
            headers={**hr3_headers, "Idempotency-Key": f"rev-w-{suffix}"},
            json={
                "expected_report_version": 1,
                "question_idx": 1,
                "new_score": 60.0,
                "basis": "按量规复核",
                "evidence_quote": "完整作答留痕要点",
            },
        )
    ).status_code == 200

    gen_plan = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1_headers, "Idempotency-Key": f"gen-w-{suffix}"},
        json={"talent_id": talent_id, "baseline_assessment_id": assessment_id},
    )
    assert gen_plan.status_code == 200, gen_plan.text
    plan_id = gen_plan.json()["data"]["plan"]["id"]
    plan_approval_id = gen_plan.json()["data"]["approval_id"]
    assert (
        await world.client.post(
            f"/api/v1/approvals/{plan_approval_id}/approve",
            headers=hr2_headers,
            json={"comment": f"独立HR批准培养-{suffix}"},
        )
    ).status_code == 200
    return plan_id


async def _seed_m0_access_policies(
    world,
    *,
    allowed_user_ids: list[int],
    revoked_user_ids: list[int],
    role_ids: tuple[int, int] | None = None,
) -> tuple[int, int]:
    def rule(resource: str, action: str, scope: str = "self"):
        return access_schemas.AccessRuleInput(
            resource=resource, action=action, scope_type=scope, effect="allow"
        )

    reveal_masks = [
        access_schemas.MaskRuleInput(
            entity="assessment", field_name=field, scenario="page", method="reveal"
        )
        for field in ("answers_json", "dimension_scores", "ai_evaluation_report")
    ]
    async with world.mysql() as db, world.pg() as pg:
        admin_token = create_access_token(
            user_id=1, username="admin1", display_name="admin", role_code="admin", auth_epoch=1
        )[0]
        boot = AccessService(db, pg, decode_access_token(admin_token), "m0")
        if role_ids is None:
            emp_role = await access_mgmt.initialize_role(
                boot,
                "employee",
                [rule("training", "read", "self"), rule("assessment", "read", "self")],
                reveal_masks,
                is_preset=True,
            )
            revoked_role = await access_mgmt.initialize_role(
                boot,
                "employee_no_training",
                [rule("assessment", "read", "self")],
                reveal_masks,
                is_preset=False,
            )
            emp_role_id, revoked_role_id = emp_role.id, revoked_role.id
        else:
            emp_role_id, revoked_role_id = role_ids
        for uid in allowed_user_ids:
            db.add(UserRoleBinding(user_id=uid, role_id=emp_role_id, scope_type="self"))
        for uid in revoked_user_ids:
            db.add(UserRoleBinding(user_id=uid, role_id=revoked_role_id, scope_type="self"))
        await db.commit()
        return emp_role_id, revoked_role_id


async def test_training_worker_tick_dedup_non_overdue_and_state_invariants(world):
    """Overdue active plan gets 1 notification across 2 ticks; others 0; scores/level unchanged."""
    await _CHAIN._prepare_courses_and_job(world, freeze_position=True)
    hr1 = await _CHAIN._hr1_headers(world)
    _, hr2 = await _CHAIN._add_hr_user(world, "hr2_wk1", "合成HR二")
    _, hr3 = await _CHAIN._add_hr_user(world, "hr3_wk1", "合成HR三")
    emp1 = await _CHAIN._emp_headers(world)
    paper_v1 = await _CHAIN._create_frozen_paper(world, hr1, "wk1-v1")

    # 1. 合法到期 active 计划（员工 3 / 人才 1）
    overdue_plan_id = await _create_approved_active_plan_for_talent(
        world,
        talent_id=1,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=emp1,
        paper_version_id=paper_v1,
        suffix="overdue",
    )

    # 2. 未到期 active 计划（员工 B）
    u2_id, t2_id, emp2 = await _add_employee_with_talent(world, "emp_not_due", "未到期员工")
    not_due_plan_id = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t2_id,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=emp2,
        paper_version_id=paper_v1,
        suffix="notdue",
    )

    # 3. 已完成计划（员工 C）与未生效草稿计划（员工 D）
    u3_id, t3_id, emp3 = await _add_employee_with_talent(world, "emp_done", "已完成员工")
    done_plan_id = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t3_id,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=emp3,
        paper_version_id=paper_v1,
        suffix="done",
    )
    u4_id, t4_id, emp4 = await _add_employee_with_talent(world, "emp_draft", "草稿员工")
    # 为员工 D 仅生成未审批 draft 计划
    draft_plan_id = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t4_id,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=emp4,
        paper_version_id=paper_v1,
        suffix="draft",
    )

    async with world.pg() as pg:
        p1 = await pg.get(TrainingPlan, overdue_plan_id)
        p1.due_date = datetime.now(UTC) - timedelta(days=2)
        p2 = await pg.get(TrainingPlan, not_due_plan_id)
        p2.due_date = datetime.now(UTC) + timedelta(days=7)
        p3 = await pg.get(TrainingPlan, done_plan_id)
        p3.status = "completed"
        p3.due_date = datetime.now(UTC) - timedelta(days=3)
        p4 = await pg.get(TrainingPlan, draft_plan_id)
        p4.status = "draft"
        p4.due_date = datetime.now(UTC) - timedelta(days=3)
        t1 = await pg.get(TalentArchive, 1)
        radar_before = dict(t1.radar_scores)
        level_before = t1.talent_level
        await pg.commit()

    # 连续两次 tick：到期计划仅 1 条本人 Notification、event_key 稳定、状态变 overdue
    await training_worker.tick(world.mysql, world.pg)
    await training_worker.tick(world.mysql, world.pg)

    async with world.mysql() as db:
        notifs = (
            await db.scalars(
                select(Notification).where(Notification.event_key.like("training-overdue:%"))
            )
        ).all()
        assert len(notifs) == 1
        assert notifs[0].receiver_user_id == 3
        assert notifs[0].event_key == f"training-overdue:{overdue_plan_id}"
        for uid in (u2_id, u3_id, u4_id):
            cnt = await db.scalar(
                select(func.count())
                .select_from(Notification)
                .where(
                    Notification.receiver_user_id == uid,
                    Notification.event_key.like("training-overdue:%"),
                )
            )
            assert cnt == 0

    async with world.pg() as pg:
        assert (await pg.get(TrainingPlan, overdue_plan_id)).status == "overdue"
        assert (await pg.get(TrainingPlan, not_due_plan_id)).status == "active"
        assert (await pg.get(TrainingPlan, done_plan_id)).status == "completed"
        assert (await pg.get(TrainingPlan, draft_plan_id)).status == "draft"
        t1_after = await pg.get(TalentArchive, 1)
        assert dict(t1_after.radar_scores) == radar_before
        assert t1_after.talent_level == level_before


async def test_training_worker_isolates_disabled_blocked_revoked_and_drifted_plans(
    world, monkeypatch
):
    """Disabled/blocked/revoked/drifted plans get 0 notifications without blocking valid plans."""
    await _CHAIN._prepare_courses_and_job(world, freeze_position=True)
    hr1 = await _CHAIN._hr1_headers(world)
    _, hr2 = await _CHAIN._add_hr_user(world, "hr2_wk2", "合成HR二")
    _, hr3 = await _CHAIN._add_hr_user(world, "hr3_wk2", "合成HR三")
    paper_v1 = await _CHAIN._create_frozen_paper(world, hr1, "wk2-v1")

    # 创建 5 名员工：禁用账号、AuthEpoch.blocked_by、撤销 training 授权、来源课程漂移、合法员工（排在最后）
    u_dis, t_dis, h_dis = await _add_employee_with_talent(world, "emp_disabled", "禁用员工")
    u_blk, t_blk, h_blk = await _add_employee_with_talent(world, "emp_blocked", "封锁员工")
    u_rev, t_rev, h_rev = await _add_employee_with_talent(world, "emp_revoked", "撤权员工")
    u_ok, t_ok, h_ok = await _add_employee_with_talent(world, "emp_valid_last", "合法末尾员工")

    p_dis = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t_dis,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=h_dis,
        paper_version_id=paper_v1,
        suffix="dis",
    )
    p_blk = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t_blk,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=h_blk,
        paper_version_id=paper_v1,
        suffix="blk",
    )
    p_rev = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t_rev,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=h_rev,
        paper_version_id=paper_v1,
        suffix="rev",
    )
    p_ok = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t_ok,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=h_ok,
        paper_version_id=paper_v1,
        suffix="ok",
    )

    # 全部置为到期
    past = datetime.now(UTC) - timedelta(days=2)
    async with world.pg() as pg:
        for pid in (p_dis, p_blk, p_rev, p_ok):
            row = await pg.get(TrainingPlan, pid)
            row.due_date = past
        await pg.commit()

    # 设置禁用账号、AuthEpoch.blocked_by，并启用 ACCESS_POLICY_ENABLED 撤销 emp_revoked 权限
    async with world.mysql() as db:
        (await db.get(User, u_dis)).is_active = 0
        blk_epoch = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == u_blk))
        blk_epoch.blocked_by = "security-review"
        await db.commit()

    role_ids = await _seed_m0_access_policies(
        world,
        allowed_user_ids=[u_dis, u_blk, u_ok],
        revoked_user_ids=[u_rev],
    )

    policy_settings = Settings(access_policy_enabled=True)
    monkeypatch.setattr(training_worker, "get_settings", lambda: policy_settings)
    await training_worker.tick(world.mysql, world.pg)

    async with world.mysql() as db:
        for uid in (u_dis, u_blk, u_rev):
            cnt = await db.scalar(
                select(func.count())
                .select_from(Notification)
                .where(
                    Notification.receiver_user_id == uid,
                    Notification.event_key.like("training-overdue:%"),
                )
            )
            assert cnt == 0
        ok_notifs = (
            await db.scalars(
                select(Notification).where(
                    Notification.receiver_user_id == u_ok,
                    Notification.event_key == f"training-overdue:{p_ok}",
                )
            )
        ).all()
        assert len(ok_notifs) == 1

    # 再验证来源课程内容漂移：新建一名合法员工计划并篡改其冻结课程，不得新增提醒
    u_drf, t_drf, h_drf = await _add_employee_with_talent(world, "emp_drift", "漂移员工")
    p_drf = await _create_approved_active_plan_for_talent(
        world,
        talent_id=t_drf,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=h_drf,
        paper_version_id=paper_v1,
        suffix="drf",
    )
    await _seed_m0_access_policies(
        world, allowed_user_ids=[u_drf], revoked_user_ids=[], role_ids=role_ids
    )
    async with world.pg() as pg:
        (await pg.get(TrainingPlan, p_drf)).due_date = past
        await pg.commit()
    async with world.mysql() as db:
        c1 = await db.get(TrainingCourse, 1)
        c1.course_summary = "未经重新审批篡改的课程简介"
        await db.commit()

    await training_worker.tick(world.mysql, world.pg)
    async with world.mysql() as db:
        drf_cnt = await db.scalar(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.receiver_user_id == u_drf,
                Notification.event_key == f"training-overdue:{p_drf}",
            )
        )
        assert drf_cnt == 0


async def test_training_worker_run_once_isolated_entry_and_engine_cleanup(world, monkeypatch):
    """Isolated entry test for run(once=True): readiness stub, 1 tick execution, and engine dispose."""
    await _CHAIN._prepare_courses_and_job(world, freeze_position=True)
    hr1 = await _CHAIN._hr1_headers(world)
    _, hr2 = await _CHAIN._add_hr_user(world, "hr2_wk3", "合成HR二")
    _, hr3 = await _CHAIN._add_hr_user(world, "hr3_wk3", "合成HR三")
    emp1 = await _CHAIN._emp_headers(world)
    paper_v1 = await _CHAIN._create_frozen_paper(world, hr1, "wk3-v1")

    plan_id = await _create_approved_active_plan_for_talent(
        world,
        talent_id=1,
        hr1_headers=hr1,
        hr2_headers=hr2,
        hr3_headers=hr3,
        emp_headers=emp1,
        paper_version_id=paper_v1,
        suffix="runonce",
    )
    async with world.pg() as pg:
        (await pg.get(TrainingPlan, plan_id)).due_date = datetime.now(UTC) - timedelta(days=1)
        await pg.commit()

    disposed: list[str] = []

    class DummyEngine:
        def __init__(self, label: str):
            self.label = label

        async def dispose(self):
            disposed.append(self.label)

    async def fake_check(cfg):
        return None

    async def fake_migration_status(cfg):
        return {"mysql": {"ready": True}, "pgsql": {"ready": True}}

    created_engines = [DummyEngine("mysql"), DummyEngine("pgsql")]
    factories = [world.mysql, world.pg]

    monkeypatch.setattr(training_worker, "check", fake_check)
    monkeypatch.setattr(training_worker, "migration_status", fake_migration_status)
    monkeypatch.setattr(
        training_worker,
        "create_async_engine",
        lambda dsn, **kwargs: created_engines.pop(0),
    )
    monkeypatch.setattr(
        training_worker,
        "async_sessionmaker",
        lambda engine, **kwargs: factories.pop(0),
    )

    await training_worker.run(once=True)

    assert disposed == ["mysql", "pgsql"]
    async with world.mysql() as db:
        cnt = await db.scalar(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.receiver_user_id == 3,
                Notification.event_key == f"training-overdue:{plan_id}",
            )
        )
        assert cnt == 1

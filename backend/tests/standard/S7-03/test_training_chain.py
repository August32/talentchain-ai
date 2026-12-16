"""M7 S7-03 complete E06 -> E04 API, fault-recovery, immutability, and comparability tests."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select

from app.core.security import create_access_token
from app.models.governance import AccessMutationReceipt, AuthEpoch
from app.models.mysql_models import HITLApproval, Notification, Position, TrainingCourse, User
from app.models.pgsql_models import GrowthEvent, TalentArchive, TrainingPlan
from app.models.talent_history import AssessmentReport, LearningRecord, TalentMutationReceipt
from app.services.versions import capture


async def _add_hr_user(world, username: str, display_name: str) -> tuple[int, dict[str, str]]:
    async with world.mysql() as db:
        user = User(
            username=username,
            password_hash="synthetic-hash",
            display_name=display_name,
            role_code="hr",
            dept_id=1,
            data_scope="all",
            is_active=1,
        )
        db.add(user)
        await db.flush()
        db.add(AuthEpoch(user_id=user.id, epoch=1))
        await db.commit()
        user_id = user.id
    token = create_access_token(
        user_id=user_id,
        username=username,
        display_name=display_name,
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    return user_id, {"Authorization": f"Bearer {token}"}


async def _emp_headers(world) -> dict[str, str]:
    token = create_access_token(
        user_id=3,
        username="employee3",
        display_name="合成员工",
        role_code="employee",
        dept_id=1,
        data_scope="self",
        auth_epoch=1,
    )[0]
    return {"Authorization": f"Bearer {token}"}


async def _hr1_headers(world) -> dict[str, str]:
    token = create_access_token(
        user_id=2,
        username="hr1",
        display_name="合成HR一",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    return {"Authorization": f"Bearer {token}"}


async def _create_frozen_paper(world, hr1_headers: dict[str, str], suffix: str) -> int:
    q1 = await world.client.post(
        "/api/v1/questions",
        headers={**hr1_headers, "Idempotency-Key": f"q-tech-{suffix}"},
        json={
            "job_category": "tech",
            "capability_dim": "专业技术",
            "difficulty_level": "L2",
            "question_type": "single",
            "stem": f"合成客观题（{suffix}）：分布式幂等写入应采用什么方案？",
            "options_json": ["A. 业务唯一幂等键", "B. 忽略并发冲突"],
            "reference_answer": "A",
            "score_weight": 50,
            "knowledge_point": "幂等控制",
            "rubric": {"正确": "选择 A 得满分", "错误": "选其他得 0 分"},
            "source": "manual",
            "reason": "S7-03 合成基线题",
        },
    )
    assert q1.status_code == 200, q1.text
    q2 = await world.client.post(
        "/api/v1/questions",
        headers={**hr1_headers, "Idempotency-Key": f"q-biz-{suffix}"},
        json={
            "job_category": "tech",
            "capability_dim": "业务理解",
            "difficulty_level": "L2",
            "question_type": "scenario",
            "stem": f"合成情景题（{suffix}）：请给出政务审批流回滚与留痕要点。",
            "options_json": None,
            "reference_answer": "明确审批人隔离、版本核对与审计留痕",
            "score_weight": 50,
            "knowledge_point": "审批治理",
            "rubric": {"要点完整": "覆盖隔离、版本与留痕得满分", "部分覆盖": "酌情给分"},
            "source": "manual",
            "reason": "S7-03 合成基线情景题",
        },
    )
    assert q2.status_code == 200, q2.text
    paper = await world.client.post(
        "/api/v1/papers",
        headers={**hr1_headers, "Idempotency-Key": f"paper-{suffix}"},
        json={
            "title": f"S7-03 合成标准卷-{suffix}",
            "question_version_ids": [
                q1.json()["data"]["question_version_id"],
                q2.json()["data"]["question_version_id"],
            ],
            "required_dimensions": ["专业技术", "业务理解"],
        },
    )
    assert paper.status_code == 200, paper.text
    return paper.json()["data"]["paper_version_id"]


async def _run_approved_assessment(
    world,
    hr1_headers: dict[str, str],
    hr2_headers: dict[str, str],
    hr3_headers: dict[str, str],
    emp_headers: dict[str, str],
    paper_version_id: int,
    *,
    objective_answer: str,
    subjective_score: float,
    review_key: str,
) -> tuple[int, int]:
    gen = await world.client.post(
        "/api/v1/assessments/generate",
        headers=hr1_headers,
        json={
            "talent_ids": [1],
            "job_id": 1,
            "difficulty_level": "L2",
            "question_count": 3,
            "time_limit_minutes": 30,
            "paper_version_id": paper_version_id,
        },
    )
    assert gen.status_code == 200, gen.text
    data = gen.json()["data"]
    assessment_id = data["preview_papers"][0]["id"]
    approval_id = data["approval_ids"][0]

    # HR1 发起人禁止自审
    self_approve = await world.client.post(
        f"/api/v1/approvals/{approval_id}/approve",
        headers=hr1_headers,
        json={"comment": "自审应被拦截"},
    )
    assert self_approve.status_code == 403, self_approve.text

    # HR2 独立审批派发
    approved = await world.client.post(
        f"/api/v1/approvals/{approval_id}/approve",
        headers=hr2_headers,
        json={"comment": "独立HR批准派发"},
    )
    assert approved.status_code == 200, approved.text

    # 员工开始、保存、提交
    sess = await world.client.get(
        f"/api/v1/assessments/{assessment_id}/session",
        headers=emp_headers,
    )
    assert sess.status_code == 200, sess.text
    assert "reference_answer" not in sess.text

    sub = await world.client.post(
        f"/api/v1/assessments/{assessment_id}/submit",
        headers=emp_headers,
        json={
            "answers_json": [
                {"question_idx": 0, "answer": objective_answer},
                {"question_idx": 1, "answer": "严格执行审批人隔离、版本冻结与审计留痕机制。"},
            ]
        },
    )
    assert sub.status_code == 200, sub.text
    assert sub.json()["data"]["status"] == "completed"

    # HR3 独立复核主观题
    rev = await world.client.post(
        f"/api/v1/assessments/{assessment_id}/reviews",
        headers={**hr3_headers, "Idempotency-Key": review_key},
        json={
            "expected_report_version": 1,
            "question_idx": 1,
            "new_score": subjective_score,
            "basis": "依据原评分量规核验情景作答要点",
            "evidence_quote": "严格执行审批人隔离、版本冻结与审计留痕机制",
        },
    )
    assert rev.status_code == 200, rev.text
    return assessment_id, rev.json()["data"]["report_version"]


async def _prepare_courses_and_job(world, *, freeze_position: bool = True) -> tuple[int, int]:
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        job.job_category = "tech"
        c1 = await db.get(TrainingCourse, 1)
        c1.target_dimension = "专业技术"
        c1.target_level = "L2"
        c2 = TrainingCourse(
            course_title="政务审批治理实务",
            target_dimension="业务理解",
            target_level="L2",
            content_type="doc",
            resource_url="https://learn.talentchain.local/gov-approval",
            duration_hours=2.0,
            course_summary="审批隔离、版本冻结与审计留痕实操。",
        )
        db.add(c2)
        if freeze_position:
            await capture(db, "position", job, 2, "初始化岗位基线版本")
        await db.commit()
        return c1.id, c2.id


async def _ensure_succession_draft(
    world, hr1_headers: dict[str, str], *, idempotency_key: str = "succ-draft-e06-1"
) -> int:
    # 先确保人才具备满足岗位匹配/继任的合成索引数据
    succ = await world.client.post(
        "/api/v1/positions/1/succession",
        headers=hr1_headers,
        json={"top_k": 10},
    )
    assert succ.status_code == 200, succ.text
    succ_data = succ.json()["data"]
    snapshot_hash = succ_data["snapshot_hash"]
    job_version = succ_data["job_version"]
    draft = await world.client.post(
        "/api/v1/positions/1/succession-drafts",
        headers={
            **hr1_headers,
            "Idempotency-Key": idempotency_key,
            "If-Match": f'"{job_version}"',
        },
        json={
            "talent_id": 1,
            "reason": "S7-03 E06->E04 合成继任培养草稿",
            "snapshot_hash": snapshot_hash,
        },
    )
    assert draft.status_code == 200, draft.text
    draft_id = draft.json()["data"]["id"]
    reloaded = await world.client.get(
        f"/api/v1/positions/1/succession-drafts/{draft_id}",
        headers=hr1_headers,
    )
    assert reloaded.status_code == 200, reloaded.text
    return draft_id


async def test_e06_to_e04_full_chain_same_talent_and_retest_effects(world):
    await _prepare_courses_and_job(world)
    hr1 = await _hr1_headers(world)
    _, hr2 = await _add_hr_user(world, "hr2_chain", "合成HR二")
    _, hr3 = await _add_hr_user(world, "hr3_chain", "合成HR三")
    emp = await _emp_headers(world)

    # 1. 裸 radar 无有效报告时拒绝生成培养
    no_report = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-no-report"},
        json={"talent_id": 1},
    )
    assert no_report.status_code == 409, no_report.text

    # 2. 创建冻结试卷 V1 -> 独立审批 -> 员工答卷（客观题答错得真实 0 分）
    paper_v1 = await _create_frozen_paper(world, hr1, "v1")
    baseline_id, baseline_report_ver = await _run_approved_assessment(
        world,
        hr1,
        hr2,
        hr3,
        emp,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-baseline-1",
    )
    assert baseline_report_ver == 2

    # 3. 同一人才保存 M6 继任草稿（E06 -> E04）
    draft_id = await _ensure_succession_draft(world, hr1)

    # 4. 生成有来源培养草稿 + 幂等重放 + 同键换 payload 409
    gen_body = {
        "talent_id": 1,
        "succession_candidate_id": draft_id,
        "baseline_assessment_id": baseline_id,
    }
    gen1 = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-e04-1"},
        json=gen_body,
    )
    assert gen1.status_code == 200, gen1.text
    plan_id = gen1.json()["data"]["plan"]["id"]
    plan_approval_id = gen1.json()["data"]["approval_id"]
    assert gen1.json()["data"]["plan"]["status"] == "draft"

    gen_replay = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-e04-1"},
        json=gen_body,
    )
    assert gen_replay.status_code == 200
    assert gen_replay.json()["data"]["plan"]["id"] == plan_id
    assert gen_replay.json()["data"]["approval_id"] == plan_approval_id

    gen_conflict = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-e04-1"},
        json={"talent_id": 1, "baseline_assessment_id": baseline_id},
    )
    assert gen_conflict.status_code == 409

    # 草稿态员工不可读取步骤或打卡
    assert (
        await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)
    ).status_code == 404

    # 5. HR1 不可自审，HR2 独立审批生效
    assert (
        await world.client.post(
            f"/api/v1/approvals/{plan_approval_id}/approve",
            headers=hr1,
            json={"comment": "自审拦截"},
        )
    ).status_code == 403
    plan_approved = await world.client.post(
        f"/api/v1/approvals/{plan_approval_id}/approve",
        headers=hr2,
        json={"comment": "HR2独立批准培养派发"},
    )
    assert plan_approved.status_code == 200, plan_approved.text

    # 6. 员工读取步骤、打卡（幂等）、随堂测验（无参考答案泄露、不加能力分、不直接 completed）
    steps_res = await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)
    assert steps_res.status_code == 200, steps_res.text
    step_list = steps_res.json()["data"]["items"]
    assert len(step_list) >= 2

    async with world.pg() as db:
        radar_before = dict((await db.get(TalentArchive, 1)).radar_scores)
        level_before = (await db.get(TalentArchive, 1)).talent_level

    for step in step_list:
        for _ in range(2):
            ck = await world.client.post(
                f"/api/v1/training/plans/{plan_id}/checkin",
                headers=emp,
                json={"course_id": step["course_id"]},
            )
            assert ck.status_code == 200, ck.text

    # HR 不能代打卡
    hr_ck = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/checkin",
        headers=hr1,
        json={"course_id": step_list[0]["course_id"]},
    )
    assert hr_ck.status_code == 403

    quiz_gen = await world.client.post(f"/api/v1/training/plans/{plan_id}/quiz/generate", headers=emp)
    assert quiz_gen.status_code == 200, quiz_gen.text
    assert "reference_answer" not in quiz_gen.text
    q_count = len(quiz_gen.json()["data"]["questions"])

    # 重复/未知题号拒绝
    bad_quiz = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/quiz/submit",
        headers=emp,
        json={"answers": [{"question_idx": 99, "answer": "A"}]},
    )
    assert bad_quiz.status_code == 400

    quiz_sub = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/quiz/submit",
        headers=emp,
        json={"answers": [{"question_idx": i, "answer": "A"} for i in range(q_count)]},
    )
    assert quiz_sub.status_code == 200, quiz_sub.text
    assert quiz_sub.json()["data"]["quiz_passed"] is True
    assert quiz_sub.json()["data"]["status"] == "active"

    # 打卡与测验不增加能力分、不改变正式职级
    async with world.pg() as db:
        t_after_quiz = await db.get(TalentArchive, 1)
        assert dict(t_after_quiz.radar_scores) == radar_before
        assert t_after_quiz.talent_level == level_before

    # 7. 员工凭真实 checkin LearningRecord + expected_version + Idempotency-Key 完成各阶段
    steps_after_ck = (
        await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)
    ).json()["data"]["items"]
    assert all(len(s["learning_record_ids"]) == 1 for s in steps_after_ck)

    # 跨 step proof 拒绝
    wrong_proof = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/steps/{steps_after_ck[0]['id']}/complete",
        headers={**emp, "Idempotency-Key": "comp-wrong-proof"},
        json={
            "expected_version": steps_after_ck[0]["row_version"],
            "learning_record_id": steps_after_ck[1]["learning_record_ids"][0],
        },
    )
    assert wrong_proof.status_code == 403

    # 旧版本号 409 冲突
    stale_ver = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/steps/{steps_after_ck[0]['id']}/complete",
        headers={**emp, "Idempotency-Key": "comp-stale-ver"},
        json={
            "expected_version": steps_after_ck[0]["row_version"] + 5,
            "learning_record_id": steps_after_ck[0]["learning_record_ids"][0],
        },
    )
    assert stale_ver.status_code == 409

    for idx, step in enumerate(steps_after_ck):
        key = f"comp-step-{idx}"
        body = {
            "expected_version": step["row_version"],
            "learning_record_id": step["learning_record_ids"][0],
        }
        done = await world.client.post(
            f"/api/v1/training/plans/{plan_id}/steps/{step['id']}/complete",
            headers={**emp, "Idempotency-Key": key},
            json=body,
        )
        assert done.status_code == 200, done.text
        assert done.json()["data"]["status"] == "completed"
        # 同 key 重放幂等
        replay = await world.client.post(
            f"/api/v1/training/plans/{plan_id}/steps/{step['id']}/complete",
            headers={**emp, "Idempotency-Key": key},
            json=body,
        )
        assert replay.status_code == 200

    async with world.pg() as db:
        plan_row = await db.get(TrainingPlan, plan_id)
        assert plan_row.status == "completed"
        assert (await db.get(TalentArchive, 1)).talent_level == level_before

    # 8. HR 发起同卷复测草稿（须独立 HR 审批）
    steps_done = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=hr1)).json()[
        "data"
    ]["items"]
    retest_body = {
        "step_id": steps_done[0]["id"],
        "expected_version": steps_done[0]["row_version"],
        "paper_version_id": paper_v1,
        "time_limit_minutes": 30,
    }
    retest_res = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/retests",
        headers={**hr1, "Idempotency-Key": "retest-e04-1"},
        json=retest_body,
    )
    assert retest_res.status_code == 200, retest_res.text
    retest_data = retest_res.json()["data"]
    assert retest_data["status"] == "draft"
    retest_assessment_id = retest_data["assessment_id"]
    retest_approval_id = retest_data["approval_id"]

    # 同 key 重放返回同 ID；换 payload 409；新 key 重复复测 409
    retest_replay = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/retests",
        headers={**hr1, "Idempotency-Key": "retest-e04-1"},
        json=retest_body,
    )
    assert retest_replay.json()["data"]["assessment_id"] == retest_assessment_id

    retest_conflict = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/retests",
        headers={**hr1, "Idempotency-Key": "retest-e04-1"},
        json={**retest_body, "time_limit_minutes": 45},
    )
    assert retest_conflict.status_code == 409

    # 未审批员工不可答复测
    unapproved_sess = await world.client.get(
        f"/api/v1/assessments/{retest_assessment_id}/session",
        headers=emp,
    )
    assert unapproved_sess.status_code in (400, 403, 404, 409)

    # HR2 独立审批派发复测
    retest_approved = await world.client.post(
        f"/api/v1/approvals/{retest_approval_id}/approve",
        headers=hr2,
        json={"comment": "HR2批准复测派发"},
    )
    assert retest_approved.status_code == 200, retest_approved.text

    # 9. 员工完成复测（客观题答对 A -> 100 分）+ HR3 独立主观复核（85 分）
    assert (
        await world.client.get(f"/api/v1/assessments/{retest_assessment_id}/session", headers=emp)
    ).status_code == 200
    retest_sub = await world.client.post(
        f"/api/v1/assessments/{retest_assessment_id}/submit",
        headers=emp,
        json={
            "answers_json": [
                {"question_idx": 0, "answer": "A"},
                {"question_idx": 1, "answer": "完整落实审批隔离、冻结版本、幂等键与审计留痕。"},
            ]
        },
    )
    assert retest_sub.status_code == 200, retest_sub.text

    retest_rev = await world.client.post(
        f"/api/v1/assessments/{retest_assessment_id}/reviews",
        headers={**hr3, "Idempotency-Key": "rev-retest-1"},
        json={
            "expected_report_version": 1,
            "question_idx": 1,
            "new_score": 85.0,
            "basis": "复测情景作答全面覆盖原量规要点",
            "evidence_quote": "完整落实审批隔离、冻结版本、幂等键与审计留痕",
        },
    )
    assert retest_rev.status_code == 200, retest_rev.text

    # 10. 读取 effects：同卷同量规可比，真实差值可复算；重复读取不重复成长事件；正式职级不变
    eff1 = await world.client.get(f"/api/v1/training/plans/{plan_id}/effects", headers=hr1)
    assert eff1.status_code == 200, eff1.text
    eff_data = eff1.json()["data"]
    assert eff_data["formal_level_changed"] is False
    by_dim = {item["dimension"]: item for item in eff_data["items"]}
    assert by_dim["专业技术"]["comparable"] is True
    assert by_dim["专业技术"]["baseline_score"] == 0.0
    assert by_dim["专业技术"]["retest_score"] == 100.0
    assert by_dim["专业技术"]["delta"] == 100.0
    assert by_dim["专业技术"]["baseline_paper_version_id"] == paper_v1
    assert by_dim["专业技术"]["retest_paper_version_id"] == paper_v1

    assert by_dim["业务理解"]["comparable"] is True
    assert by_dim["业务理解"]["baseline_score"] == 60.0
    assert by_dim["业务理解"]["retest_score"] == 85.0
    assert by_dim["业务理解"]["delta"] == 25.0

    # 重复读取不重复成长事件，且原报告完整保留、正式职级未自动变
    eff2 = await world.client.get(f"/api/v1/training/plans/{plan_id}/effects", headers=emp)
    assert eff2.status_code == 200
    async with world.pg() as db:
        effect_events = await db.scalar(
            select(func.count())
            .select_from(GrowthEvent)
            .where(GrowthEvent.event_type == "training_retest_effect")
        )
        assert effect_events == 1
        assert (await db.get(TalentArchive, 1)).talent_level == level_before
        reports_cnt = await db.scalar(
            select(func.count())
            .select_from(AssessmentReport)
            .where(AssessmentReport.assessment_id == baseline_id)
        )
        assert reports_cnt == 2


async def test_cross_paper_retest_is_non_comparable_with_null_delta(world):
    await _prepare_courses_and_job(world)
    hr1 = await _hr1_headers(world)
    _, hr2 = await _add_hr_user(world, "hr2_nc", "合成HR二")
    _, hr3 = await _add_hr_user(world, "hr3_nc", "合成HR三")
    emp = await _emp_headers(world)

    paper_v1 = await _create_frozen_paper(world, hr1, "nc-v1")
    paper_v2 = await _create_frozen_paper(world, hr1, "nc-v2")
    baseline_id, _ = await _run_approved_assessment(
        world,
        hr1,
        hr2,
        hr3,
        emp,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-nc-base",
    )

    gen = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-nc-1"},
        json={"talent_id": 1, "baseline_assessment_id": baseline_id},
    )
    assert gen.status_code == 200, gen.text
    plan_id = gen.json()["data"]["plan"]["id"]
    approval_id = gen.json()["data"]["approval_id"]
    assert (
        await world.client.post(
            f"/api/v1/approvals/{approval_id}/approve", headers=hr2, json={"comment": "批准"}
        )
    ).status_code == 200

    steps = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()["data"][
        "items"
    ]
    for step in steps:
        assert (
            await world.client.post(
                f"/api/v1/training/plans/{plan_id}/checkin",
                headers=emp,
                json={"course_id": step["course_id"]},
            )
        ).status_code == 200
    quiz = (await world.client.post(f"/api/v1/training/plans/{plan_id}/quiz/generate", headers=emp)).json()[
        "data"
    ]
    assert (
        await world.client.post(
            f"/api/v1/training/plans/{plan_id}/quiz/submit",
            headers=emp,
            json={"answers": [{"question_idx": i, "answer": "A"} for i in range(len(quiz["questions"]))]},
        )
    ).status_code == 200

    steps_ck = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()[
        "data"
    ]["items"]
    for idx, step in enumerate(steps_ck):
        assert (
            await world.client.post(
                f"/api/v1/training/plans/{plan_id}/steps/{step['id']}/complete",
                headers={**emp, "Idempotency-Key": f"nc-comp-{idx}"},
                json={
                    "expected_version": step["row_version"],
                    "learning_record_id": step["learning_record_ids"][0],
                },
            )
        ).status_code == 200

    steps_done = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=hr1)).json()[
        "data"
    ]["items"]
    # 使用不同试卷版本 paper_v2 发起复测
    retest = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/retests",
        headers={**hr1, "Idempotency-Key": "retest-nc-v2"},
        json={
            "step_id": steps_done[0]["id"],
            "expected_version": steps_done[0]["row_version"],
            "paper_version_id": paper_v2,
            "time_limit_minutes": 30,
        },
    )
    assert retest.status_code == 200, retest.text
    retest_id = retest.json()["data"]["assessment_id"]
    assert (
        await world.client.post(
            f"/api/v1/approvals/{retest.json()['data']['approval_id']}/approve",
            headers=hr2,
            json={"comment": "批准跨卷复测"},
        )
    ).status_code == 200

    assert (
        await world.client.get(f"/api/v1/assessments/{retest_id}/session", headers=emp)
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{retest_id}/submit",
            headers=emp,
            json={
                "answers_json": [
                    {"question_idx": 0, "answer": "A"},
                    {"question_idx": 1, "answer": "跨卷复测作答"},
                ]
            },
        )
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{retest_id}/reviews",
            headers={**hr3, "Idempotency-Key": "rev-nc-retest"},
            json={
                "expected_report_version": 1,
                "question_idx": 1,
                "new_score": 90.0,
                "basis": "核验跨卷作答",
                "evidence_quote": "跨卷复测作答",
            },
        )
    ).status_code == 200

    eff = await world.client.get(f"/api/v1/training/plans/{plan_id}/effects", headers=hr1)
    assert eff.status_code == 200, eff.text
    for item in eff.json()["data"]["items"]:
        assert item["comparable"] is False
        assert item["delta"] is None
        assert item["baseline_paper_version_id"] == paper_v1
        assert item["retest_paper_version_id"] == paper_v2


async def test_manifest_tamper_rejected_and_overdue_reminder_once_and_pg_mysql_recovery(world):
    await _prepare_courses_and_job(world)
    hr1 = await _hr1_headers(world)
    _, hr2 = await _add_hr_user(world, "hr2_rec", "合成HR二")
    _, hr3 = await _add_hr_user(world, "hr3_rec", "合成HR三")
    emp = await _emp_headers(world)

    paper_v1 = await _create_frozen_paper(world, hr1, "rec-v1")
    baseline_id, _ = await _run_approved_assessment(
        world,
        hr1,
        hr2,
        hr3,
        emp,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-rec-base",
    )

    gen = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-rec-1"},
        json={"talent_id": 1, "baseline_assessment_id": baseline_id},
    )
    assert gen.status_code == 200, gen.text
    plan_id = gen.json()["data"]["plan"]["id"]
    approval_id = gen.json()["data"]["approval_id"]

    # 模拟 PG 已落计划与 receipt，但 MySQL 事务回滚（审批与 MySQL 回执均未落库）：
    # 同 key 重试应恢复缺失审批而不新建第二计划
    async with world.mysql() as db:
        for receipt in (
            await db.scalars(
                select(AccessMutationReceipt).where(AccessMutationReceipt.result_id == approval_id)
            )
        ).all():
            await db.delete(receipt)
        row = await db.get(HITLApproval, approval_id)
        await db.delete(row)
        await db.commit()

    recovered = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-rec-1"},
        json={"talent_id": 1, "baseline_assessment_id": baseline_id},
    )
    assert recovered.status_code == 200, recovered.text
    assert recovered.json()["data"]["plan"]["id"] == plan_id
    recovered_approval_id = recovered.json()["data"]["approval_id"]
    assert recovered_approval_id >= 1
    async with world.mysql() as db:
        assert await db.get(HITLApproval, recovered_approval_id) is not None
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 1
        assert await db.scalar(select(func.count()).select_from(TalentMutationReceipt)) >= 1

    # 审批时篡改课程/标题须被拒绝
    tampered = await world.client.post(
        f"/api/v1/approvals/{recovered_approval_id}/approve",
        headers=hr2,
        json={"comment": "尝试微调标题", "modified_payload": {"plan_title": "私改标题"}},
    )
    assert tampered.status_code == 409, tampered.text

    # 正常批准
    ok_approve = await world.client.post(
        f"/api/v1/approvals/{recovered_approval_id}/approve",
        headers=hr2,
        json={"comment": "核准"},
    )
    assert ok_approve.status_code == 200, ok_approve.text

    # 逾期提醒去重：设置 due_date 过去并连续两次读取 steps，仅产生 1 条逾期通知
    async with world.pg() as db:
        plan_row = await db.get(TrainingPlan, plan_id)
        plan_row.due_date = datetime.now(UTC) - timedelta(days=1)
        await db.commit()

    for _ in range(2):
        s_res = await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)
        assert s_res.status_code == 200
        assert all(
            item["status"] == "overdue" and item["reminder"] for item in s_res.json()["data"]["items"]
        )

    async with world.mysql() as db:
        notif_cnt = await db.scalar(
            select(func.count())
            .select_from(Notification)
            .where(Notification.event_key == f"training-overdue:{plan_id}")
        )
        assert notif_cnt == 1

    # LearningRecord ORM 禁止改写与删除
    steps = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()["data"][
        "items"
    ]
    assert (
        await world.client.post(
            f"/api/v1/training/plans/{plan_id}/checkin",
            headers=emp,
            json={"course_id": steps[0]["course_id"]},
        )
    ).status_code == 200

    async with world.pg() as db:
        rec = await db.scalar(select(LearningRecord).limit(1))
        assert rec is not None
        rec.quiz_score = 99.0
        with pytest.raises(ValueError):
            await db.flush()
        await db.rollback()


async def test_same_paper_retest_comparable_effects_without_succession_id(world):
    """独立验证同卷同量规可比差值、幂等不重复成长事件及正式职级不变（绕开 evidence.py:54 继任缺陷）."""
    await _prepare_courses_and_job(world)
    hr1 = await _hr1_headers(world)
    _, hr2 = await _add_hr_user(world, "hr2_cmp", "合成HR二")
    _, hr3 = await _add_hr_user(world, "hr3_cmp", "合成HR三")
    emp = await _emp_headers(world)

    paper_v1 = await _create_frozen_paper(world, hr1, "cmp-v1")
    baseline_id, baseline_ver = await _run_approved_assessment(
        world,
        hr1,
        hr2,
        hr3,
        emp,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-cmp-base",
    )
    assert baseline_ver == 2

    gen = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-cmp-1"},
        json={"talent_id": 1, "baseline_assessment_id": baseline_id},
    )
    assert gen.status_code == 200, gen.text
    plan_id = gen.json()["data"]["plan"]["id"]
    approval_id = gen.json()["data"]["approval_id"]
    assert gen.json()["data"]["plan"]["status"] == "draft"

    # HR2 独立审批
    assert (
        await world.client.post(
            f"/api/v1/approvals/{approval_id}/approve", headers=hr2, json={"comment": "批准"}
        )
    ).status_code == 200

    async with world.pg() as db:
        level_before = (await db.get(TalentArchive, 1)).talent_level

    steps = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()["data"][
        "items"
    ]
    for step in steps:
        assert (
            await world.client.post(
                f"/api/v1/training/plans/{plan_id}/checkin",
                headers=emp,
                json={"course_id": step["course_id"]},
            )
        ).status_code == 200

    quiz = (await world.client.post(f"/api/v1/training/plans/{plan_id}/quiz/generate", headers=emp)).json()[
        "data"
    ]
    assert (
        await world.client.post(
            f"/api/v1/training/plans/{plan_id}/quiz/submit",
            headers=emp,
            json={"answers": [{"question_idx": i, "answer": "A"} for i in range(len(quiz["questions"]))]},
        )
    ).status_code == 200

    steps_ck = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()[
        "data"
    ]["items"]
    for idx, step in enumerate(steps_ck):
        assert (
            await world.client.post(
                f"/api/v1/training/plans/{plan_id}/steps/{step['id']}/complete",
                headers={**emp, "Idempotency-Key": f"cmp-step-{idx}"},
                json={
                    "expected_version": step["row_version"],
                    "learning_record_id": step["learning_record_ids"][0],
                },
            )
        ).status_code == 200

    steps_done = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=hr1)).json()[
        "data"
    ]["items"]
    retest = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/retests",
        headers={**hr1, "Idempotency-Key": "retest-cmp-1"},
        json={
            "step_id": steps_done[0]["id"],
            "expected_version": steps_done[0]["row_version"],
            "paper_version_id": paper_v1,
            "time_limit_minutes": 30,
        },
    )
    assert retest.status_code == 200, retest.text
    retest_id = retest.json()["data"]["assessment_id"]
    assert (
        await world.client.post(
            f"/api/v1/approvals/{retest.json()['data']['approval_id']}/approve",
            headers=hr2,
            json={"comment": "批准同卷复测"},
        )
    ).status_code == 200

    assert (
        await world.client.get(f"/api/v1/assessments/{retest_id}/session", headers=emp)
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{retest_id}/submit",
            headers=emp,
            json={
                "answers_json": [
                    {"question_idx": 0, "answer": "A"},
                    {"question_idx": 1, "answer": "完整落实审批隔离、冻结版本、幂等键与审计留痕。"},
                ]
            },
        )
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{retest_id}/reviews",
            headers={**hr3, "Idempotency-Key": "rev-cmp-retest"},
            json={
                "expected_report_version": 1,
                "question_idx": 1,
                "new_score": 85.0,
                "basis": "同卷复测情景作答全面覆盖原量规要点",
                "evidence_quote": "完整落实审批隔离、冻结版本、幂等键与审计留痕",
            },
        )
    ).status_code == 200

    eff1 = await world.client.get(f"/api/v1/training/plans/{plan_id}/effects", headers=hr1)
    assert eff1.status_code == 200, eff1.text
    eff_data = eff1.json()["data"]
    assert eff_data["formal_level_changed"] is False
    by_dim = {item["dimension"]: item for item in eff_data["items"]}
    assert by_dim["专业技术"]["comparable"] is True
    assert by_dim["专业技术"]["baseline_score"] == 0.0
    assert by_dim["专业技术"]["retest_score"] == 100.0
    assert by_dim["专业技术"]["delta"] == 100.0
    assert by_dim["业务理解"]["comparable"] is True
    assert by_dim["业务理解"]["baseline_score"] == 60.0
    assert by_dim["业务理解"]["retest_score"] == 85.0
    assert by_dim["业务理解"]["delta"] == 25.0

    # 重复读取 effects 不重复成长事件，正式职级未自动变更
    assert (
        await world.client.get(f"/api/v1/training/plans/{plan_id}/effects", headers=emp)
    ).status_code == 200
    async with world.pg() as db:
        effect_events = await db.scalar(
            select(func.count())
            .select_from(GrowthEvent)
            .where(GrowthEvent.event_type == "training_retest_effect")
        )
        assert effect_events == 1
        assert (await db.get(TalentArchive, 1)).talent_level == level_before


async def test_unversioned_succession_position_rejected_409_until_versioned_and_redrafted(world):
    """Unversioned succession position must 409 without side effects until versioned and redrafted."""
    await _prepare_courses_and_job(world, freeze_position=False)
    hr1 = await _hr1_headers(world)
    _, hr2 = await _add_hr_user(world, "hr2_unver", "合成HR二未版本")
    _, hr3 = await _add_hr_user(world, "hr3_unver", "合成HR三未版本")
    emp = await _emp_headers(world)

    paper_v1 = await _create_frozen_paper(world, hr1, "unver-v1")
    baseline_id, _ = await _run_approved_assessment(
        world,
        hr1,
        hr2,
        hr3,
        emp,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-unver-base",
    )

    # 在未冻结 PositionVersion 的旧岗位上保存继任草稿
    old_draft_id = await _ensure_succession_draft(world, hr1, idempotency_key="succ-unver-old")
    async with world.mysql() as db:
        approvals_before = await db.scalar(select(func.count()).select_from(HITLApproval))

    # 1. 转培养必须明确 409（提示先保存岗位版本并重新生成继任草稿），零计划/零审批副作用
    blocked = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-unver-blocked"},
        json={
            "talent_id": 1,
            "succession_candidate_id": old_draft_id,
            "baseline_assessment_id": baseline_id,
        },
    )
    assert blocked.status_code == 409, blocked.text
    assert "岗位版本" in blocked.json()["message"] or "继任草稿" in blocked.json()["message"]

    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
    async with world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(HITLApproval)) == approvals_before

    # 2. 正常保存岗位版本后，旧继任草稿仍不可悄悄替换复用（必须 409 拒绝）
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        await capture(db, "position", job, 2, "正常保存岗位版本")
        await db.commit()

    stale_old = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-unver-stale-old"},
        json={
            "talent_id": 1,
            "succession_candidate_id": old_draft_id,
            "baseline_assessment_id": baseline_id,
        },
    )
    assert stale_old.status_code == 409, stale_old.text
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0

    # 3. 基于已版本化岗位重新生成继任草稿后，方可成功生成培养草稿并由独立 HR2 审批通过
    new_draft_id = await _ensure_succession_draft(world, hr1, idempotency_key="succ-unver-new")
    assert new_draft_id != old_draft_id

    generated = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-unver-ok"},
        json={
            "talent_id": 1,
            "succession_candidate_id": new_draft_id,
            "baseline_assessment_id": baseline_id,
        },
    )
    assert generated.status_code == 200, generated.text
    assert generated.json()["data"]["plan"]["status"] == "draft"
    approval_id = generated.json()["data"]["approval_id"]

    approved = await world.client.post(
        f"/api/v1/approvals/{approval_id}/approve",
        headers=hr2,
        json={"comment": "独立HR批准已版本化来源培养计划"},
    )
    assert approved.status_code == 200, approved.text

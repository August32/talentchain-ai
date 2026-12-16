from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import func, select

from app.core.security import create_access_token
from app.models.governance import AuthEpoch
from app.models.mysql_models import AuditLog, HITLApproval, Position, TrainingCourse, User
from app.models.pgsql_models import AssessmentTask, GrowthEvent, TalentArchive, TrainingPlan
from app.models.talent_history import AssessmentReport, Paper, PaperVersion
from app.services.assessments.bank import digest


async def _add_independent_hr(world, username: str) -> dict[str, str]:
    async with world.mysql() as db:
        user = User(
            username=username,
            password_hash="synthetic-hash",
            display_name="独立审批HR",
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
        display_name="独立审批HR",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    return {"Authorization": f"Bearer {token}"}


async def assigned(world, *, two_dimensions: bool = False):
    questions = [
        {
            "question_idx": 0,
            "capability_dim": "专业技术",
            "question_type": "single",
            "stem": "哪个方案遵守审批要求？",
            "options_json": ["A.等待确认", "B.直接执行"],
            "reference_answer": "A",
            "score_weight": 80 if two_dimensions else 10,
            "rubric": {"correctness": "A is correct"},
        }
    ]
    if two_dimensions:
        questions.append(
            {
                "question_idx": 1,
                "capability_dim": "业务理解",
                "question_type": "single",
                "stem": "政务业务变更前应优先确认什么？",
                "options_json": ["A.合规审批与留痕", "B.跳过审批直接上线"],
                "reference_answer": "A",
                "score_weight": 20,
                "rubric": {"correctness": "A is correct"},
            }
        )
    async with world.pg() as db:
        row = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="岗位能力测评",
            questions_snapshot=questions,
            status="assigned",
            assigned_at=datetime.now(UTC),
        )
        db.add(row)
        paper = Paper(code=uuid4().hex, title=row.paper_title)
        db.add(paper)
        await db.flush()
        snapshot = {"questions": row.questions_snapshot, "question_version_ids": []}
        version = PaperVersion(
            paper_id=paper.id,
            version_no=1,
            operator_id=2,
            source="synthetic",
            reason="Frozen exam regression fixture",
            changes={},
            snapshot=snapshot,
            content_hash=digest(snapshot),
            valid_from=datetime.now(UTC),
        )
        db.add(version)
        await db.flush()
        paper.current_version_id = version.id
        row.paper_version_id = version.id
        await db.commit()
        return row.id


async def test_unsubmitted_paper_has_no_answers_and_clock_does_not_reset(world):
    id = await assigned(world)
    first = await world.request("GET", f"/assessments/{id}", role="employee")
    assert first.status_code == 200
    assert "reference_answer" not in first.text
    started = first.json()["data"]["started_at"]
    again = (await world.request("GET", f"/assessments/{id}", role="employee")).json()["data"]
    assert again["started_at"] == started
    assert again["remaining_seconds"] <= 1800
    listed = await world.request("GET", "/assessments", role="employee")
    assert "reference_answer" not in listed.text
    assert (await world.request("POST", f"/assessments/{id}/tab-switch", role="employee")).json()["data"][
        "tab_switch_count"
    ] == 1


async def test_listing_cannot_preview_exam_before_timer_start(world):
    id = await assigned(world)
    response = await world.request("GET", "/assessments", role="employee")
    assert response.json()["data"]["items"][0]["questions_snapshot"] == []
    async with world.pg() as db:
        assert (await db.get(AssessmentTask, id)).started_at is None


async def test_submit_relays_two_approval_drafts_and_supersedes_old(world):
    from app.services.workflow_service import suspend

    await suspend("old-thread", {"new_level": "L3", "talent_id": 1})
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        db.add(
            TrainingCourse(
                course_title="业务理解专项课",
                target_dimension="业务理解",
                target_level="L2",
                content_type="doc",
                resource_url="https://learn.talentchain.local/biz-relay",
                duration_hours=2.0,
                course_summary="双接力场景下的业务理解短板课程。",
            )
        )
        db.add(
            HITLApproval(
                approval_type="level_change",
                target_talent_id=1,
                title="旧建议",
                ai_reason="旧测评",
                thread_id="old-thread",
                draft_payload={"new_level": "L3", "talent_id": 1},
            )
        )
        await db.commit()
    # 补齐岗位双维度：专业技术 80 权答对得 100，业务理解 20 权答错得 0
    # 总分 80 触发 level_change，且业务理解缺口触发培养草稿
    id = await assigned(world, two_dimensions=True)
    await world.request("GET", f"/assessments/{id}", role="employee")
    result = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={
            "answers_json": [
                {"question_idx": 0, "answer": "A"},
                {"question_idx": 1, "answer": "B"},
            ]
        },
    )
    assert result.status_code == 200, result.text
    assert result.json()["data"]["status"] == "completed"
    async with world.mysql() as db:
        approvals = (await db.scalars(select(HITLApproval).order_by(HITLApproval.id))).all()
        assert approvals[0].status == "superseded"
        assert {a.approval_type for a in approvals if a.status == "pending"} == {
            "level_change",
            "task_dispatch",
        }
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L2"
        assert (await db.scalar(select(TrainingPlan))).status == "draft"
        assert len((await db.scalars(select(GrowthEvent))).all()) == 1
    repeated = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={
            "answers_json": [
                {"question_idx": 0, "answer": "A"},
                {"question_idx": 1, "answer": "B"},
            ]
        },
    )
    assert repeated.status_code == 200
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(AssessmentReport)) == 1
        assert await db.scalar(select(func.count()).select_from(GrowthEvent)) == 1


async def test_submit_relay_isolates_incomplete_training_baseline_from_level_and_index(
    world, monkeypatch
):
    """Single-dimension paper fails training relay (409) without reverting level_change."""
    from app.services import talent_service
    from app.services.workflow_service import suspend

    index_calls = []
    original_index = talent_service.index_talent

    async def spy_index_talent(ctx, talent):
        index_calls.append(talent.id)
        return await original_index(ctx, talent)

    monkeypatch.setattr(talent_service, "index_talent", spy_index_talent)

    await suspend("old-level-iso", {"new_level": "L3", "talent_id": 1})
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        db.add(
            HITLApproval(
                approval_type="level_change",
                target_talent_id=1,
                title="旧等级建议",
                ai_reason="旧测评",
                thread_id="old-level-iso",
                draft_payload={"new_level": "L3", "talent_id": 1},
            )
        )
        await db.commit()

    # 仅含“专业技术”单维题（缺“业务理解”），答对得 100 分 -> level_change 应保留，draft_plan 409 隔离
    id = await assigned(world, two_dimensions=False)
    await world.request("GET", f"/assessments/{id}", role="employee")
    result = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [{"question_idx": 0, "answer": "A"}]},
    )
    assert result.status_code == 200, result.text
    assert result.json()["data"]["status"] == "completed"

    # level_change 保留 pending，旧建议 superseded，无 task_dispatch 残留，审计携带 stage=training
    async with world.mysql() as db:
        approvals = (await db.scalars(select(HITLApproval).order_by(HITLApproval.id))).all()
        assert approvals[0].status == "superseded"
        pending_types = [a.approval_type for a in approvals if a.status == "pending"]
        assert pending_types == ["level_change"]
        relay_audits = (
            await db.scalars(
                select(AuditLog).where(AuditLog.action == "assessment_relay_failed")
            )
        ).all()
        assert any((a.detail_json or {}).get("stage") == "training" for a in relay_audits)

    # 正式等级不变、报告唯一、无培养计划残留、索引接力独立执行
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L2"
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
        assert await db.scalar(select(func.count()).select_from(AssessmentReport)) == 1
        assert await db.scalar(select(func.count()).select_from(GrowthEvent)) == 1
    assert index_calls == [1]

    # 重复交卷不能重复报告或成长事件
    repeated = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [{"question_idx": 0, "answer": "A"}]},
    )
    assert repeated.status_code == 200
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(AssessmentReport)) == 1
        assert await db.scalar(select(func.count()).select_from(GrowthEvent)) == 1


async def test_server_rejects_late_or_duplicate_answers(world):
    id = await assigned(world)
    await world.request("GET", f"/assessments/{id}", role="employee")
    bad = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [{"question_idx": 0, "answer": "A"}, {"question_idx": 0, "answer": "B"}]},
    )
    assert bad.status_code == 400
    async with world.pg() as db:
        row = await db.get(AssessmentTask, id)
        row.started_at = datetime.now(UTC) - timedelta(hours=2)
        row.deadline_at = datetime.now(UTC) - timedelta(hours=1)
        await db.commit()
    late = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [], "auto_submitted_by_timeout": True},
    )
    assert late.status_code == 200
    assert late.json()["data"]["answers_json"] == []
    assert late.json()["data"]["total_score"] == 0


async def test_submission_preserves_unobserved_scores_when_training_skill_is_disabled(world):
    from app.models.mysql_models import SkillComponent

    async with world.mysql() as db:
        skill = await db.scalar(
            select(SkillComponent).where(SkillComponent.skill_code == "skill_training_plan")
        )
        skill.is_enabled = 0
        await db.commit()
    id = await assigned(world)
    await world.request("GET", f"/assessments/{id}", role="employee")
    response = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [{"question_idx": 0, "answer": "A"}]},
    )
    assert response.status_code == 200
    async with world.pg() as db:
        assert (await db.get(AssessmentTask, id)).status == "completed"
        assert (await db.get(TalentArchive, 1)).radar_scores["业务理解"] == 50


async def test_training_checkin_quiz_and_growth_are_owned_and_idempotent(world):
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        c1 = await db.get(TrainingCourse, 1)
        c1.target_dimension = "专业技术"
        c1.target_level = "L2"
        await db.commit()

    hr2_headers = await _add_independent_hr(world, "hr2_checkin_test")

    # 1. 通过真实出卷/作答建立有效双维报告（专业技术 0 分短板，业务理解 100 分达标）
    exam_id = await assigned(world, two_dimensions=True)
    await world.request("GET", f"/assessments/{exam_id}", role="employee")
    sub = await world.request(
        "POST",
        f"/assessments/{exam_id}/submit",
        role="employee",
        json={
            "answers_json": [
                {"question_idx": 0, "answer": "B"},
                {"question_idx": 1, "answer": "A"},
            ]
        },
    )
    assert sub.status_code == 200, sub.text

    # 2. HR 生成培养草稿并由独立 HR2 审批生效
    gen = await world.request(
        "POST",
        "/training/plans/generate",
        role="hr",
        json={"talent_id": 1, "baseline_assessment_id": exam_id},
    )
    assert gen.status_code == 200, gen.text
    plan_id = gen.json()["data"]["plan"]["id"]
    approval_id = gen.json()["data"]["approval_id"]
    approved = await world.client.post(
        f"/api/v1/approvals/{approval_id}/approve",
        headers=hr2_headers,
        json={"comment": "独立HR批准生效"},
    )
    assert approved.status_code == 200, approved.text

    async with world.pg() as db:
        talent_before = await db.get(TalentArchive, 1)
        radar_before = dict(talent_before.radar_scores)
        level_before = talent_before.talent_level

    # 3. 打卡前不可生成测验；HR 不可代员工打卡；本人打卡幂等 100%
    assert (
        await world.request("POST", f"/training/plans/{plan_id}/quiz/generate", role="employee")
    ).status_code == 400
    assert (
        await world.request(
            "POST", f"/training/plans/{plan_id}/checkin", role="hr", json={"course_id": 1}
        )
    ).status_code == 403
    for _ in range(2):
        result = await world.request(
            "POST", f"/training/plans/{plan_id}/checkin", role="employee", json={"course_id": 1}
        )
        assert result.status_code == 200, result.text
        assert result.json()["data"]["progress_pct"] == 100

    # 4. 随堂测验不泄露参考答案、提交通过，并凭真实学习记录完成阶段
    quiz = await world.request("POST", f"/training/plans/{plan_id}/quiz/generate", role="employee")
    assert quiz.status_code == 200
    assert "reference_answer" not in quiz.text
    count = len(quiz.json()["data"]["questions"])
    result = await world.request(
        "POST",
        f"/training/plans/{plan_id}/quiz/submit",
        role="employee",
        json={"answers": [{"question_idx": i, "answer": "A"} for i in range(count)]},
    )
    assert result.status_code == 200, result.text
    assert result.json()["data"]["quiz_passed"] is True

    steps = (await world.request("GET", f"/training/plans/{plan_id}/steps", role="employee")).json()[
        "data"
    ]["items"]
    assert len(steps) == 1
    emp_token = create_access_token(
        user_id=3,
        username="employee3",
        display_name="合成员工",
        role_code="employee",
        dept_id=1,
        data_scope="self",
        auth_epoch=1,
    )[0]
    comp = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/steps/{steps[0]['id']}/complete",
        headers={
            "Authorization": f"Bearer {emp_token}",
            "Idempotency-Key": "checkin-step-complete-1",
        },
        json={
            "expected_version": steps[0]["row_version"],
            "learning_record_id": steps[0]["learning_record_ids"][0],
        },
    )
    assert comp.status_code == 200, comp.text
    assert comp.json()["data"]["status"] == "completed"

    # 5. 成长台账可读，且正式等级与能力分均不因打卡/测验/阶段完成而增加
    assert (await world.request("GET", "/talents/1/growth-timeline", role="employee")).json()["data"][
        "events"
    ]
    async with world.pg() as db:
        talent_after = await db.get(TalentArchive, 1)
        assert talent_after.talent_level == level_before
        assert dict(talent_after.radar_scores) == radar_before


async def test_training_course_create_and_soft_delete(world):
    created = await world.request(
        "POST",
        "/training/courses",
        role="hr",
        json={
            "course_title": "政企 AI 安全护栏实战",
            "target_dimension": "项目管理",
            "target_level": "L3",
            "content_type": "doc",
            "resource_url": "https://learn.talentchain.local/guardrails",
            "duration_hours": 2.5,
            "course_summary": "覆盖提示词防注入与人工审批编排。",
        },
    )
    assert created.status_code == 200
    course_id = created.json()["data"]["id"]

    # 员工角色无权删除课程
    forbidden = await world.request("DELETE", f"/training/courses/{course_id}", role="employee")
    assert forbidden.status_code == 403

    # HR 软删除成功，列表不再出现且重复删除返回 404
    deleted = await world.request("DELETE", f"/training/courses/{course_id}", role="hr")
    assert deleted.status_code == 200
    assert deleted.json()["data"]["deleted"] is True

    listing = await world.request("GET", "/training/courses", role="hr")
    assert all(item["id"] != course_id for item in listing.json()["data"]["items"])

    again = await world.request("DELETE", f"/training/courses/{course_id}", role="hr")
    assert again.status_code == 404


async def test_qualified_talent_needs_advanced_course_before_creating_draft(world):
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        await db.commit()
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        talent.talent_level = "L3"
        await db.commit()

    # 通过真实完整双维测评取得全维度达标有效报告（100/100）
    exam_id = await assigned(world, two_dimensions=True)
    await world.request("GET", f"/assessments/{exam_id}", role="employee")
    sub = await world.request(
        "POST",
        f"/assessments/{exam_id}/submit",
        role="employee",
        json={
            "answers_json": [
                {"question_idx": 0, "answer": "A"},
                {"question_idx": 1, "answer": "A"},
            ]
        },
    )
    assert sub.status_code == 200, sub.text

    path = "/training/plans/generate"
    blocked = await world.request(
        "POST", path, role="hr", json={"talent_id": 1, "baseline_assessment_id": exam_id}
    )
    assert blocked.status_code == 400, blocked.text
    async with world.pg() as db:
        assert await db.scalar(select(TrainingPlan)) is None
    async with world.mysql() as db:
        assert (
            await db.scalar(
                select(HITLApproval).where(HITLApproval.approval_type == "task_dispatch")
            )
            is None
        )
        course = await db.get(TrainingCourse, 1)
        course.target_level = "L4"
        await db.commit()

    generated = await world.request(
        "POST", path, role="hr", json={"talent_id": 1, "baseline_assessment_id": exam_id}
    )
    assert generated.status_code == 200, generated.text
    assert generated.json()["data"]["plan"]["status"] == "draft"
    async with world.mysql() as db:
        approval = await db.get(HITLApproval, generated.json()["data"]["approval_id"])
        assert approval.status == "pending"
        assert approval.draft_payload["recommended_course_ids"] == [1]


async def test_course_required_by_pending_or_active_training_cannot_be_removed(world):
    async with world.mysql() as db:
        approval = HITLApproval(
            approval_type="task_dispatch",
            thread_id="course-in-use",
            target_talent_id=1,
            title="培训下发",
            ai_reason="岗位培训",
            draft_payload={"dispatch_kind": "training_plan", "recommended_course_ids": [1]},
        )
        db.add(approval)
        await db.commit()
        assert (await world.request("DELETE", "/training/courses/1", role="admin")).status_code == 400
        approval.status = "approved"
        await db.commit()
    async with world.pg() as db:
        plan = TrainingPlan(
            talent_id=1,
            plan_title="岗位培训",
            status="active",
            weakness_diagnosis=[],
            course_items_json=[{"course_id": 1, "course_title": "技术进阶"}],
        )
        db.add(plan)
        await db.commit()
        assert (await world.request("DELETE", "/training/courses/1")).status_code == 400
        plan.status = "completed"
        await db.commit()
    assert (await world.request("DELETE", "/training/courses/1", role="admin")).status_code == 200

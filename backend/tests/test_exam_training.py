from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.models.mysql_models import HITLApproval, TrainingCourse
from app.models.pgsql_models import AssessmentTask, GrowthEvent, TalentArchive, TrainingPlan


async def assigned(world):
    async with world.pg() as db:
        row = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="岗位能力测评",
            questions_snapshot=[
                {
                    "question_idx": 0,
                    "capability_dim": "专业技术",
                    "question_type": "single",
                    "stem": "哪个方案遵守审批要求？",
                    "options_json": ["A.等待确认", "B.直接执行"],
                    "reference_answer": "A",
                    "score_weight": 10,
                    "rubric": {"correctness": "A is correct"},
                }
            ],
            status="assigned",
            assigned_at=datetime.now(UTC),
        )
        db.add(row)
        from uuid import uuid4

        from app.models.talent_history import Paper, PaperVersion
        from app.services.assessments.bank import digest

        paper = Paper(code=uuid4().hex, title=row.paper_title)
        db.add(paper)
        await db.flush()
        snapshot = {"questions": row.questions_snapshot, "question_version_ids": []}
        version = PaperVersion(
            paper_id=paper.id, version_no=1, operator_id=2, source="synthetic",
            reason="Frozen exam regression fixture", changes={}, snapshot=snapshot,
            content_hash=digest(snapshot), valid_from=datetime.now(UTC),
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
    id = await assigned(world)
    await world.request("GET", f"/assessments/{id}", role="employee")
    result = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [{"question_idx": 0, "answer": "A"}]},
    )
    assert result.status_code == 200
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
        json={"answers_json": [{"question_idx": 0, "answer": "A"}]},
    )
    assert repeated.status_code == 200
    async with world.pg() as db:
        from sqlalchemy import func

        from app.models.talent_history import AssessmentReport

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
    async with world.pg() as db:
        row = TrainingPlan(
            talent_id=1,
            plan_title="岗位培训",
            status="active",
            weakness_diagnosis=[{"dimension": "业务理解", "gap": 20}],
            course_items_json=[{"course_id": 1, "course_title": "技术进阶", "is_completed": False}],
        )
        db.add(row)
        await db.commit()
        id = row.id
    assert (
        await world.request("POST", f"/training/plans/{id}/quiz/generate", role="employee")
    ).status_code == 400
    for _ in range(2):
        result = await world.request(
            "POST", f"/training/plans/{id}/checkin", role="employee", json={"course_id": 1}
        )
        assert result.json()["data"]["progress_pct"] == 100
    quiz = await world.request("POST", f"/training/plans/{id}/quiz/generate", role="employee")
    assert quiz.status_code == 200
    assert "reference_answer" not in quiz.text
    count = len(quiz.json()["data"]["questions"])
    result = await world.request(
        "POST",
        f"/training/plans/{id}/quiz/submit",
        role="employee",
        json={"answers": [{"question_idx": i, "answer": "A"} for i in range(count)]},
    )
    assert result.json()["data"]["quiz_passed"] is True
    assert (await world.request("GET", "/talents/1/growth-timeline", role="employee")).json()["data"][
        "events"
    ]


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
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        talent.radar_scores = {"专业技术": 90, "业务理解": 90}
        talent.talent_level = "L3"
        await db.commit()
    path = "/training/plans/generate"
    blocked = await world.request("POST", path, json={"talent_id": 1})
    assert blocked.status_code == 400
    async with world.pg() as db:
        assert await db.scalar(select(TrainingPlan)) is None
    async with world.mysql() as db:
        assert await db.scalar(select(HITLApproval)) is None
        course = await db.get(TrainingCourse, 1)
        course.target_level = "L4"
        await db.commit()
    generated = await world.request("POST", path, json={"talent_id": 1})
    assert generated.status_code == 200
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

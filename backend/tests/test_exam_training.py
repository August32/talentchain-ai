from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.models.mysql_models import HITLApproval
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
                }
            ],
            status="assigned",
            assigned_at=datetime.now(UTC),
        )
        db.add(row)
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
    assert repeated.status_code == 400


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
        await db.commit()
    late = await world.request(
        "POST",
        f"/assessments/{id}/submit",
        role="employee",
        json={"answers_json": [], "auto_submitted_by_timeout": True},
    )
    assert late.status_code == 400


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

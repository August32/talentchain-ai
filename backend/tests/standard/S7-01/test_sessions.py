from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app.models.pgsql_models import AssessmentTask
from app.services.assessments.bank import quality


def test_copied_stems_and_missing_dimensions():
    versions = [
        SimpleNamespace(question_id=1, snapshot={"stem": "Ａ BC", "capability_dim": "技术"}),
        SimpleNamespace(question_id=2, snapshot={"stem": "a\nbc", "capability_dim": "技术"}),
    ]
    assert quality(versions, ["技术", "管理"]) == ([2], ["管理"])


async def test_resume_cas_and_server_deadline(world):
    async with world.pg() as db:
        row = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="合成测评",
            status="assigned",
            assigned_at=datetime.now(UTC),
            questions_snapshot=[
                {
                    "question_idx": 0,
                    "stem": "合成题",
                    "capability_dim": "技术",
                    "question_type": "single",
                    "reference_answer": "A",
                    "score_weight": 10,
                }
            ],
        )
        await freeze_assessment(db, row)
        db.add(row)
        await db.commit()
        task_id = row.id
    path = f"/assessments/{task_id}"
    first = await world.request("GET", path + "/session", role="employee")
    assert first.status_code == 200, first.text
    state = first.json()["data"]
    assert state["deadline_at"] and "reference_answer" not in first.text
    async with world.pg() as db:
        row = await db.get(AssessmentTask, task_id)
        row.deadline_at = None
        await db.commit()
    restored = await world.request("GET", path + "/session", role="employee")
    assert restored.json()["data"]["deadline_at"] == state["deadline_at"]
    state = restored.json()["data"]
    body = {"expected_version": state["row_version"], "answers_json": [{"question_idx": 0, "answer": "A"}]}

    async def put(payload, key):
        return await world.client.put(
            "/api/v1" + path + "/answers",
            json=payload,
            headers={
                "Authorization": first.request.headers["Authorization"],
                "Idempotency-Key": key,
            },
        )

    saved = await put(body, "save-1")
    assert saved.status_code == 200, saved.text
    assert (await put(body, "save-1")).status_code == 200
    conflict = await put(body, "save-conflict")
    assert conflict.status_code == 409
    resumed = (await world.request("GET", path + "/session", role="employee")).json()["data"]
    assert resumed["answers_json"] == body["answers_json"]
    assert resumed["deadline_at"] == state["deadline_at"]
    async with world.pg() as db:
        row = await db.get(AssessmentTask, task_id)
        row.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
        await db.commit()
    body["expected_version"] = resumed["row_version"]
    late = await put(body, "save-late")
    assert late.status_code == 400, late.text


async def test_question_versions_freeze_old_content(world):
    from app.models.talent_history import PaperVersion
    from app.schemas.assessment_m7 import PaperCreate, QuestionWrite
    from app.services.assessments.bank import freeze_paper, write_question

    async with world.pg() as db:
        ctx = SimpleNamespace(pg=db, user=SimpleNamespace(role_code="hr", user_id=2), access=None)
        body = QuestionWrite(
            job_category="tech",
            capability_dim="technical",
            difficulty_level="L2",
            question_type="single",
            stem="Synthetic original",
            options_json=["A", "B"],
            reference_answer="A",
            knowledge_point="safety",
            rubric={"correct": "100"},
            source="synthetic",
            reason="initial",
        )
        first = await write_question(ctx, body)
        paper = await freeze_paper(
            ctx,
            PaperCreate(
                title="Synthetic paper",
                question_version_ids=[first["question_version_id"]],
                required_dimensions=["technical"],
            ),
        )
        changed = body.model_copy(update={"reference_answer": "B", "reason": "correction"})
        second = await write_question(
            ctx,
            changed,
            question_id=first["id"],
            expected_version=first["row_version"],
        )
        assert second["question_version_id"] != first["question_version_id"]
        frozen = await db.get(PaperVersion, paper["paper_version_id"])
        assert frozen.snapshot["questions"][0]["reference_answer"] == "A"
        await db.commit()


def test_objective_scores_and_weighted_dimensions():
    from app.services.assessments.scoring import aggregate, choice_score

    assert choice_score("multi", "B,A", "AB") == 100
    assert choice_score("multi", "", "") == 0
    assert choice_score("single", "AB", "AB") == 0
    assert choice_score("single", "A. untrusted prose", "A") == 0
    result = aggregate(
        [
            {"score": 100, "score_weight": 10, "capability_dim": "technical"},
            {"score": 0, "score_weight": 30, "capability_dim": "technical"},
        ]
    )
    assert result == {"total_score": 25, "dimension_scores": {"technical": 25}}


async def test_bank_api_idempotency_and_scope(world):
    payload = {
        "job_category": "tech",
        "capability_dim": "technical",
        "difficulty_level": "L2",
        "question_type": "single",
        "stem": "Synthetic",
        "options_json": ["A", "B"],
        "reference_answer": "A",
        "knowledge_point": "safety",
        "rubric": {"correct": "100"},
        "source": "synthetic",
        "reason": "initial",
    }
    # world.request supplies Authorization; use its token with an additional write header.
    response = await world.request("GET", "/questions", role="employee")
    assert response.status_code == 403
    async with world.pg() as db:
        import pytest

        from app.core.exceptions import AppException
        from app.schemas.assessment_m7 import QuestionWrite
        from app.services.assessments.bank import mutate

        async def noop():
            pass

        async def save():
            await db.commit()

        ctx = SimpleNamespace(
            pg=db,
            user=SimpleNamespace(role_code="hr", user_id=2),
            access=None,
            recheck_access=noop,
            save=save,
        )
        first = await mutate(ctx, QuestionWrite(**payload), "synthetic-create")
        replay = await mutate(ctx, QuestionWrite(**payload), "synthetic-create")
        assert first == replay
        payload["reference_answer"] = "B"
        with pytest.raises(AppException) as error:
            await mutate(ctx, QuestionWrite(**payload), "synthetic-create")
        assert error.value.code == 40902


def test_two_versions_of_same_question_are_duplicate():
    versions = [
        SimpleNamespace(question_id=1, snapshot={"stem": "old", "capability_dim": "technical"}),
        SimpleNamespace(question_id=1, snapshot={"stem": "new", "capability_dim": "technical"}),
    ]
    assert quality(versions, ["technical"]) == ([1], [])


async def freeze_assessment(db, row):
    from uuid import uuid4

    from app.models.talent_history import Paper, PaperVersion
    from app.services.assessments.bank import digest

    for question in row.questions_snapshot:
        question.setdefault("rubric", {"correctness": "frozen criterion"})
    payload = {"questions": row.questions_snapshot, "question_version_ids": []}
    paper = Paper(code=uuid4().hex, title=row.paper_title)
    db.add(paper)
    await db.flush()
    version = PaperVersion(
        paper_id=paper.id,
        version_no=1,
        operator_id=2,
        reason="synthetic fixture",
        source="synthetic",
        changes={},
        snapshot=payload,
        content_hash=digest(payload),
        valid_from=datetime.now(UTC),
    )
    db.add(version)
    await db.flush()
    paper.current_version_id = version.id
    row.paper_version_id = version.id
    return version


async def assessment_fixture(world, *, due=False, scenario=False):
    async with world.pg() as db:
        row = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="Synthetic frozen exam",
            status="assigned",
            assigned_at=datetime.now(UTC),
            started_at=datetime.now(UTC),
            deadline_at=datetime.now(UTC) + timedelta(seconds=-1 if due else 600),
            answers_json=[{"question_idx": 0, "answer": "A"}],
            questions_snapshot=[
                {
                    "question_idx": 0,
                    "stem": "Synthetic",
                    "capability_dim": "technical",
                    "question_type": "scenario" if scenario else "single",
                    "reference_answer": "A",
                    "score_weight": 10,
                    "rubric": {"correctness": "frozen standard"},
                }
            ],
        )
        await freeze_assessment(db, row)
        db.add(row)
        await db.commit()
        return row.id


async def test_persisted_reports_review_and_original_retention(world):
    from sqlalchemy import select

    from app.models.talent_history import AssessmentReport, ScoreReview

    task_id = await assessment_fixture(world, scenario=True)
    path = f"/assessments/{task_id}"
    submitted = await world.request(
        "POST",
        path + "/submit",
        role="employee",
        json={
            "answers_json": [{"question_idx": 0, "answer": "A"}],
        },
    )
    assert submitted.status_code == 200, submitted.text
    from app.models.mysql_models import HITLApproval

    async with world.mysql() as db:
        stale = HITLApproval(
            approval_type="level_change",
            thread_id="stale-review-test",
            target_talent_id=1,
            title="Old advice",
            ai_reason="Synthetic",
            draft_payload={"source_assessment_id": task_id, "source_report_version": 1},
            status="pending",
        )
        db.add(stale)
        await db.commit()
        stale_id = stale.id
    original = await world.request("GET", path + "/reviews", role="employee")
    assert original.status_code == 200, original.text
    assert original.json()["data"]["items"][0]["items"][0]["rubric"] == {"correctness": "frozen standard"}
    auth = (await world.request("GET", "/questions", role="hr")).request.headers["Authorization"]
    payload = {
        "expected_report_version": 1,
        "question_idx": 0,
        "new_score": 80,
        "basis": "Independent HR verification of frozen criterion",
        "evidence_quote": "A",
    }
    reviewed = await world.client.post(
        "/api/v1" + path + "/reviews",
        json=payload,
        headers={
            "Authorization": auth,
            "Idempotency-Key": "review-1",
        },
    )
    assert reviewed.status_code == 200, reviewed.text
    assert reviewed.json()["data"]["new_score"] == 80
    async with world.mysql() as db:
        assert (await db.get(HITLApproval, stale_id)).status == "superseded"
    second_auth = (await world.request("GET", "/questions", role="dept_hr")).request.headers[
        "Authorization"
    ]
    second_payload = {**payload, "expected_report_version": 2, "new_score": 90}
    second = await world.client.post(
        "/api/v1" + path + "/reviews",
        json=second_payload,
        headers={
            "Authorization": second_auth,
            "Idempotency-Key": "review-2",
        },
    )
    assert second.status_code == 200, second.text
    assert second.json()["data"]["original_score"] == 80
    assert second.json()["data"]["new_score"] == 90
    history = await world.request("GET", path + "/reviews", role="employee")
    assert [r["report_version"] for r in history.json()["data"]["items"]] == [1, 2, 3]
    async with world.pg() as db:
        reports = (
            await db.scalars(select(AssessmentReport).order_by(AssessmentReport.report_version))
        ).all()
        assert float(reports[0].total_score) == 0
        assert float(reports[1].total_score) == 80
        assert len((await db.scalars(select(ScoreReview))).all()) == 2
        assert reports[0].payload["items"][0]["answer"] == "A"


async def test_timeout_uses_stored_answers_and_recovers_once(world):
    from sqlalchemy import select

    from app.models.talent_history import AssessmentReport
    from app.services.assessments.timeout import process_due

    task_id = await assessment_fixture(world, due=True)
    result = await process_due(world.mysql, world.pg)
    assert result == {"completed": [task_id], "blocked": []}
    assert await process_due(world.mysql, world.pg) == {"completed": [], "blocked": []}
    async with world.pg() as db:
        row = await db.get(AssessmentTask, task_id)
        assert row.status == "completed" and float(row.total_score) == 100
        assert len((await db.scalars(select(AssessmentReport))).all()) == 1


async def test_late_manual_submit_ignores_unsaved_answers(world):
    task_id = await assessment_fixture(world, due=True)
    result = await world.request(
        "POST",
        f"/assessments/{task_id}/submit",
        role="employee",
        json={
            "answers_json": [{"question_idx": 0, "answer": "B"}],
        },
    )
    assert result.status_code == 200, result.text
    assert result.json()["data"]["total_score"] == 100


async def test_generate_freezes_approval_inputs_and_requires_independent_hr(world):
    from app.models.mysql_models import HITLApproval
    from app.models.talent_history import PaperVersion

    generated = await world.request(
        "POST",
        "/assessments/generate",
        json={
            "talent_ids": [1],
            "job_id": 1,
            "question_count": 3,
        },
    )
    assert generated.status_code == 200, generated.text
    data = generated.json()["data"]
    task_id, approval_id = data["preview_papers"][0]["id"], data["approval_ids"][0]
    assert (await world.request("GET", f"/assessments/{task_id}", role="employee")).status_code == 404
    async with world.mysql() as db:
        approval = await db.get(HITLApproval, approval_id)
        assert approval.draft_payload["paper_version_id"]
        async with world.pg() as pg:
            version = await pg.get(PaperVersion, approval.draft_payload["paper_version_id"])
            assert approval.draft_payload["paper_content_hash"] == version.content_hash
    assert (await world.request("POST", f"/approvals/{approval_id}/approve", json={})).status_code == 403
    approved = await world.request("POST", f"/approvals/{approval_id}/approve", role="dept_hr", json={})
    assert approved.status_code == 200, approved.text
    started = await world.request("GET", f"/assessments/{task_id}", role="employee")
    assert started.status_code == 200, started.text


async def test_timeout_failure_retains_claim_and_retries_without_duplicate(world, monkeypatch):
    from sqlalchemy import select

    from app.core.exceptions import AppException, ErrorCode
    from app.models.talent_history import AssessmentReport
    from app.services import assessment_service
    from app.services.assessments.timeout import process_due

    task_id = await assessment_fixture(world, due=True)
    original = assessment_service.grade

    async def fail(*args, **kwargs):
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE)

    monkeypatch.setattr(assessment_service, "grade", fail)
    assert (await process_due(world.mysql, world.pg))["blocked"] == [task_id]
    async with world.pg() as db:
        row = await db.get(AssessmentTask, task_id)
        assert row.submitted_at and row.answers_json == [{"question_idx": 0, "answer": "A"}]
    monkeypatch.setattr(assessment_service, "grade", original)
    assert (await process_due(world.mysql, world.pg))["completed"] == [task_id]
    async with world.pg() as db:
        assert len((await db.scalars(select(AssessmentReport))).all()) == 1


async def test_timeout_denies_disabled_account(world):
    from app.models.mysql_models import User
    from app.services.assessments.timeout import process_due

    task_id = await assessment_fixture(world, due=True)
    async with world.mysql() as db:
        actor = await db.get(User, 3)
        actor.is_active = False
        await db.commit()
    assert (await process_due(world.mysql, world.pg))["blocked"] == [task_id]
    async with world.pg() as db:
        assert (await db.get(AssessmentTask, task_id)).submitted_at is None


async def test_report_append_only_and_source_revocation(world):
    import pytest
    from sqlalchemy import select

    from app.models.talent_history import AssessmentReport, Paper, PaperVersion

    task_id = await assessment_fixture(world, due=True)
    result = await world.request(
        "POST", f"/assessments/{task_id}/submit", role="employee", json={"answers_json": []}
    )
    assert result.status_code == 200, result.text
    async with world.pg() as db:
        report = await db.scalar(select(AssessmentReport))
        report.basis = "forbidden mutation"
        with pytest.raises(ValueError, match="Append-only"):
            await db.flush()
        await db.rollback()
        row = await db.get(AssessmentTask, task_id)
        version = await db.get(PaperVersion, row.paper_version_id)
        paper = await db.get(Paper, version.paper_id)
        paper.deleted_at = datetime.now(UTC)
        await db.commit()
    history = await world.request("GET", f"/assessments/{task_id}/reviews", role="employee")
    assert history.status_code == 409

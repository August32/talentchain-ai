from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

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


@pytest.mark.parametrize("level", ["L2", "L4"])
async def test_generate_freezes_approval_inputs_and_requires_independent_hr(world, level):
    from app.models.mysql_models import HITLApproval
    from app.models.talent_history import PaperVersion

    generated = await world.request(
        "POST",
        "/assessments/generate",
        json={
            "talent_ids": [1],
            "job_id": 1,
            "question_count": 3,
            "difficulty_level": level,
        },
    )
    assert generated.status_code == 200, generated.text
    data = generated.json()["data"]
    preview = data["preview_papers"][0]
    task_id, approval_id = preview["id"], data["approval_ids"][0]
    questions = preview["questions_snapshot"]
    types = {q["question_type"] for q in questions}
    assert "scenario" in types and types & {"single", "multi"}
    assert {q["difficulty_level"] for q in questions} == {level}
    assert (await world.request("GET", f"/assessments/{task_id}", role="employee")).status_code == 404
    async with world.mysql() as db:
        approval = await db.get(HITLApproval, approval_id)
        assert approval.draft_payload["paper_version_id"]
        async with world.pg() as pg:
            version = await pg.get(PaperVersion, approval.draft_payload["paper_version_id"])
            assert approval.draft_payload["paper_content_hash"] == version.content_hash
            from sqlalchemy import select

            from app.models.talent_history import QuestionVersion

            question_versions = (
                await pg.scalars(
                    select(QuestionVersion).where(
                        QuestionVersion.id.in_(version.snapshot["question_version_ids"]),
                    )
                )
            ).all()
            assert len(question_versions) == 3
            assert {q.difficulty for q in question_versions} == {int(level[1:])}
            assert {q.snapshot["difficulty_level"] for q in question_versions} == {level}
    if level == "L4":
        return  # Both grades prove frozen mixed-type drafts; L2 continues one complete E03 chain.
    assert (await world.request("POST", f"/approvals/{approval_id}/approve", json={})).status_code == 403
    approved = await world.request("POST", f"/approvals/{approval_id}/approve", role="dept_hr", json={})
    assert approved.status_code == 200, approved.text
    path = f"/assessments/{task_id}"
    started = await world.request("GET", path + "/session", role="employee")
    assert started.status_code == 200, started.text
    session = started.json()["data"]
    scenario_answer = "核实证据与适用范围，提交独立HR审批，获批后执行并保留审计。"
    answers = [
        {
            "question_idx": q["question_idx"],
            "answer": scenario_answer if q["question_type"] == "scenario" else q["reference_answer"],
        }
        for q in questions
    ]
    saved = await world.client.put(
        "/api/v1" + path + "/answers",
        json={
            "expected_version": session["row_version"],
            "answers_json": answers,
        },
        headers={"Authorization": started.request.headers["Authorization"], "Idempotency-Key": "e03-save"},
    )
    assert saved.status_code == 200, saved.text
    resumed = await world.request("GET", path + "/session", role="employee")
    assert resumed.json()["data"]["answers_json"] == answers
    assert resumed.json()["data"]["deadline_at"] == session["deadline_at"]
    submitted = await world.request(
        "POST", path + "/submit", role="employee", json={"answers_json": answers}
    )
    assert submitted.status_code == 200, submitted.text
    first_history = await world.request("GET", path + "/reviews", role="employee")
    assert first_history.status_code == 200, first_history.text
    original = first_history.json()["data"]["items"]
    assert len(original) == 1 and original[0]["assessment_id"] == task_id
    for item in original[0]["items"]:
        question = next(q for q in questions if q["question_idx"] == item["question_idx"])
        assert item["rubric"] == question["rubric"]
        assert item["reference_answer"] == question["reference_answer"]
        if item["question_type"] == "scenario":
            assert item["review_required"]
            assert all("受控模拟" in criterion["reason"] for criterion in item["criteria"])
    scenario = next(q for q in questions if q["question_type"] == "scenario")
    review_body = {
        "expected_report_version": 1,
        "question_idx": scenario["question_idx"],
        "new_score": 80,
        "basis": "按原量规人工逐项核验，合成受控材料",
        "evidence_quote": "提交独立HR审批",
    }
    creator_auth = generated.request.headers["Authorization"]
    denied = await world.client.post(
        "/api/v1" + path + "/reviews",
        json=review_body,
        headers={
            "Authorization": creator_auth,
            "Idempotency-Key": "e03-creator-cannot-review",
        },
    )
    assert denied.status_code == 403
    from app.core.security import create_access_token
    from app.models.governance import AuthEpoch
    from app.models.mysql_models import User
    from app.models.pgsql_models import TalentArchive

    async with world.mysql() as db:
        reviewer = User(
            username="e03-reviewer",
            display_name="独立评分复核HR",
            password_hash="disabled-synthetic",
            role_code="hr",
            dept_id=1,
            data_scope="all",
        )
        db.add(reviewer)
        await db.flush()
        db.add(AuthEpoch(user_id=reviewer.id, epoch=1))
        await db.commit()
        reviewer_id = reviewer.id
    token, _ = create_access_token(
        user_id=reviewer_id,
        username="e03-reviewer",
        display_name="独立评分复核HR",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )
    reviewed = await world.client.post(
        "/api/v1" + path + "/reviews",
        json=review_body,
        headers={
            "Authorization": "Bearer " + token,
            "Idempotency-Key": "e03-review",
        },
    )
    assert reviewed.status_code == 200, reviewed.text
    history = await world.request("GET", path + "/reviews", role="employee")
    assert history.status_code == 200, history.text
    reports = history.json()["data"]["items"]
    assert [r["report_version"] for r in reports] == [1, 2]
    assert reports[0] == original[0]
    assert all(
        r["assessment_id"] == task_id and r["paper_version_id"] == preview["paper_version_id"]
        for r in reports
    )
    assert reports[1]["reviewer_id"] == reviewer_id
    old_item = next(q for q in reports[0]["items"] if q["question_idx"] == scenario["question_idx"])
    new_item = next(q for q in reports[1]["items"] if q["question_idx"] == scenario["question_idx"])
    assert old_item["score"] == 0 and new_item["score"] == 80
    assert new_item["rubric"] == old_item["rubric"] == scenario["rubric"]
    assert new_item["answer"] == scenario_answer
    async with world.pg() as pg:
        assert (await pg.get(TalentArchive, 1)).talent_level == "L2"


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


@pytest.mark.parametrize("only_type", ["single", "scenario"])
async def test_generated_output_missing_required_type_is_rejected(world, monkeypatch, only_type):
    from sqlalchemy import func, select

    from app.ai.llm_gateway import LLMGateway

    original = LLMGateway.structured

    async def single_type(self, scene, data, schema, **kwargs):
        assert self.mock, "this test permits only controlled model output"
        result = await original(self, scene, data, schema, **kwargs)
        if scene == "assessment_m7_generate":
            return schema.model_validate(
                {
                    "questions": [
                        {**question.model_dump(), "question_type": only_type}
                        for question in result.questions
                    ]
                }
            )
        return result

    monkeypatch.setattr(LLMGateway, "structured", single_type)
    response = await world.request(
        "POST",
        "/assessments/generate",
        json={
            "talent_ids": [1],
            "job_id": 1,
            "question_count": 3,
            "difficulty_level": "L2",
        },
    )
    assert response.status_code == 502, response.text
    async with world.pg() as pg:
        assert await pg.scalar(select(func.count()).select_from(AssessmentTask)) == 0


@pytest.mark.parametrize("invalid", ["duplicate_stem", "foreign_dimension"])
async def test_generated_output_rejects_duplicate_or_unapproved_dimension(world, monkeypatch, invalid):
    from sqlalchemy import func, select

    from app.ai.llm_gateway import LLMGateway

    original = LLMGateway.structured

    async def malformed(self, scene, data, schema, **kwargs):
        assert self.mock, "local controlled output only; no paid call"
        result = await original(self, scene, data, schema, **kwargs)
        if scene == "assessment_m7_generate":
            assert kwargs["max_tokens"] < 4096
            questions = [q.model_dump() for q in result.questions]
            if invalid == "duplicate_stem":
                questions[1]["stem"] = questions[0]["stem"]
            else:
                questions[0]["capability_dim"] = "未授权的外部维度"
            return schema.model_validate({"questions": questions})
        return result

    monkeypatch.setattr(LLMGateway, "structured", malformed)
    response = await world.request("POST", "/assessments/generate", json={
        "talent_ids": [1], "job_id": 1, "question_count": 3, "difficulty_level": "L2",
    })
    assert response.status_code == 502, response.text
    async with world.pg() as pg:
        assert await pg.scalar(select(func.count()).select_from(AssessmentTask)) == 0


async def test_legacy_started_unfrozen_session_cannot_resume(world):
    async with world.pg() as db:
        row = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="Legacy unfrozen started exam",
            status="assigned",
            assigned_at=datetime.now(UTC),
            started_at=datetime.now(UTC),
            questions_snapshot=[],
            answers_json=[],
        )
        db.add(row)
        await db.commit()
        task_id = row.id
    path = f"/assessments/{task_id}"
    resumed = await world.request("GET", path + "/session", role="employee")
    assert resumed.status_code == 409, resumed.text
    detail = await world.request("GET", path, role="employee")
    assert detail.status_code == 409, detail.text
    submitted = await world.request("POST", path + "/submit", role="employee", json={"answers_json": []})
    assert submitted.status_code == 409, submitted.text
    saved = await world.client.put(
        "/api/v1" + path + "/answers",
        json={
            "expected_version": 1,
            "answers_json": [],
        },
        headers={
            "Authorization": resumed.request.headers["Authorization"],
            "Idempotency-Key": "legacy-unfrozen-cannot-save",
        },
    )
    assert saved.status_code == 409, saved.text
    async with world.pg() as db:
        row = await db.get(AssessmentTask, task_id)
        assert row.paper_version_id is None and row.deadline_at is None and row.submitted_at is None


@pytest.mark.parametrize("mismatch", ["job", "level", "coverage", "metadata", None])
async def test_preselected_paper_requires_matching_job_level_and_coverage(world, mismatch):
    from uuid import uuid4

    from sqlalchemy import func, select

    from app.models.mysql_models import Position
    from app.models.talent_history import Paper, PaperVersion
    from app.services.assessments.bank import digest

    async with world.mysql() as db:
        job = await db.get(Position, 1)
        category, dimensions = job.job_category, list(job.standard_radar_json)
    questions = [
        {
            "question_idx": index,
            "question_type": "single",
            "stem": f"Synthetic selection {index}",
            "options_json": ["A", "B"],
            "reference_answer": "A",
            "rubric": {"correctness": "A is correct"},
            "capability_dim": dimension,
            "job_category": category,
            "difficulty_level": "L2",
            "score_weight": 10,
        }
        for index, dimension in enumerate(dimensions)
    ]
    if mismatch == "job":
        questions[0]["job_category"] = category + "_wrong"
    elif mismatch == "level":
        questions[0]["difficulty_level"] = "L4"
    elif mismatch == "coverage":
        questions = questions[:1]
        assert len(dimensions) > 1
    elif mismatch == "metadata":
        questions[0].pop("difficulty_level")
    snapshot = {"questions": questions, "question_version_ids": []}
    async with world.pg() as pg:
        paper = Paper(code=uuid4().hex, title="Synthetic preselected paper")
        pg.add(paper)
        await pg.flush()
        version = PaperVersion(
            paper_id=paper.id,
            version_no=1,
            operator_id=2,
            source="synthetic-preselection",
            reason="validate frozen import compatibility",
            changes={},
            snapshot=snapshot,
            content_hash=digest(snapshot),
            valid_from=datetime.now(UTC),
        )
        pg.add(version)
        await pg.flush()
        paper.current_version_id = version.id
        await pg.commit()
        version_id = version.id
    response = await world.request(
        "POST",
        "/assessments/generate",
        json={
            "talent_ids": [1],
            "job_id": 1,
            "difficulty_level": "L2",
            "paper_version_id": version_id,
        },
    )
    if mismatch:
        assert response.status_code == 400, response.text
        async with world.pg() as pg:
            assert await pg.scalar(select(func.count()).select_from(AssessmentTask)) == 0
    else:
        assert response.status_code == 200, response.text
        preview = response.json()["data"]["preview_papers"][0]
        assert preview["paper_version_id"] == version_id
        assert {question["question_type"] for question in preview["questions_snapshot"]} == {"single"}

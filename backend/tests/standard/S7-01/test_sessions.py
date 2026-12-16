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

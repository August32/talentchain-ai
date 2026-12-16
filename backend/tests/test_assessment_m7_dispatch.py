from types import SimpleNamespace

import pytest

from app.core.exceptions import AppException
from app.models.talent_history import Paper, PaperVersion
from app.services.approval_service import validate_frozen_assessment


@pytest.mark.parametrize("change", [None, "version", "hash", "duration", "snapshot", "deleted"])
async def test_dispatch_checks_frozen_inputs(change):
    questions = [{"question_idx": 0, "stem": "冻结题"}]
    version = SimpleNamespace(id=7, paper_id=3, content_hash="a" * 64,
                              snapshot={"questions": questions})
    paper = SimpleNamespace(deleted_at=None)
    task = SimpleNamespace(paper_version_id=7, time_limit_minutes=30, questions_snapshot=questions)
    data = {"paper_version_id": 7, "paper_content_hash": "a" * 64, "time_limit_minutes": 30}

    async def get(model, key):
        assert (model, key) in ((PaperVersion, 7), (Paper, 3))
        return version if model is PaperVersion else paper

    if change == "version":
        data["paper_version_id"] = 8
    elif change == "hash":
        data["paper_content_hash"] = "b" * 64
    elif change == "duration":
        data["time_limit_minutes"] = 40
    elif change == "snapshot":
        task.questions_snapshot = [{"stem": "被修改"}]
    elif change == "deleted":
        paper.deleted_at = "revoked"
    ctx = SimpleNamespace(pg=SimpleNamespace(get=get))
    if change:
        with pytest.raises(AppException):
            await validate_frozen_assessment(ctx, task, data)
    else:
        await validate_frozen_assessment(ctx, task, data)


async def test_unversioned_dispatch_is_rejected():
    with pytest.raises(AppException):
        await validate_frozen_assessment(None, SimpleNamespace(paper_version_id=None), {})


@pytest.mark.parametrize("version", [None, 1, 2])
async def test_revised_report_blocks_stale_suggestions(version):
    from app.services.approval_service import validate_source_report

    async def get(*args, **kwargs):
        return SimpleNamespace(talent_id=1, status="completed")

    async def scalar(*args):
        return 2

    async def talent(*args, **kwargs):
        return SimpleNamespace(id=1)

    ctx = SimpleNamespace(pg=SimpleNamespace(get=get, scalar=scalar), talent=talent)
    data = {"source_assessment_id": 7, "source_report_version": version}
    if version == 2:
        await validate_source_report(ctx, 1, data)
    else:
        with pytest.raises(AppException):
            await validate_source_report(ctx, 1, data)


@pytest.mark.parametrize("delete", [False, True])
async def test_persisted_report_cannot_be_rewritten(world, delete):
    from datetime import UTC, datetime

    from app.models.pgsql_models import AssessmentTask
    from app.models.talent_history import AssessmentReport

    async with world.pg() as db:
        paper = Paper(code="immutable-report-test", title="合成试卷")
        db.add(paper)
        await db.flush()
        version = PaperVersion(
            paper_id=paper.id, version_no=1, operator_id=2, reason="合成证据",
            source="test", changes={}, snapshot={"questions": []}, content_hash="a" * 64,
            valid_from=datetime.now(UTC),
        )
        db.add(version)
        await db.flush()
        task = AssessmentTask(talent_id=1, job_id=1, paper_title="合成卷",
                              paper_version_id=version.id)
        db.add(task)
        await db.flush()
        report = AssessmentReport(
            assessment_id=task.id, paper_version_id=version.id, report_version=1,
            total_score=60, dimension_scores={"技术": 60},
            payload={"items": [{"rubric": "原量规", "evidence_quote": "原作答"}]},
            basis="原始报告",
        )
        db.add(report)
        await db.commit()
        if delete:
            await db.delete(report)
        else:
            report.basis = "改写"
        with pytest.raises(ValueError, match="Append-only"):
            await db.flush()
        await db.rollback()

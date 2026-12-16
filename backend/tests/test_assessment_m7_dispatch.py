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

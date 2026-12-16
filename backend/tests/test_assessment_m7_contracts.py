"""Shared assessment boundary checks before worker route integration."""

import runpy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.assessment_m7 import AssessmentAnswersSave, PaperCreate, ScoreReviewCreate


def test_generated_assessment_types_match():
    root = Path(__file__).resolve().parents[2]
    generator = runpy.run_path(str(root / "scripts/assessment_contracts.py"))
    assert (root / "frontend/src/types/assessmentM7.ts").read_text(encoding="utf-8") == (
        generator["output"]()
    )


def test_duplicate_frozen_questions_rejected():
    with pytest.raises(ValidationError):
        PaperCreate(title="岗位卷", question_version_ids=[1, 1], required_dimensions=["技术"])


def test_duplicate_answers_rejected():
    with pytest.raises(ValidationError):
        AssessmentAnswersSave(expected_version=1, answers_json=[
            {"question_idx": 0, "answer": "A"}, {"question_idx": 0, "answer": "B"},
        ])


@pytest.mark.parametrize("score", [float("nan"), float("inf"), -1, 101])
def test_review_rejects_invalid_score(score):
    with pytest.raises(ValidationError):
        ScoreReviewCreate(expected_report_version=1, question_idx=0, new_score=score,
                          basis="原量规", evidence_quote="作答依据")

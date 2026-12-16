"""M7 initial wire contracts; route implementation is gated independently."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel
from app.schemas.modules import AnswerSubmitItem


class QuestionWrite(StrictSnakeModel):
    job_category: str = Field(min_length=1, max_length=64)
    capability_dim: str = Field(min_length=1, max_length=64)
    difficulty_level: str = Field(pattern=r"^L[1-5]$")
    question_type: Literal["single", "multi", "scenario"]
    stem: str = Field(min_length=1, max_length=8000)
    options_json: list[str] | None = None
    reference_answer: str = Field(min_length=1, max_length=8000)
    score_weight: int = Field(default=10, ge=1, le=100)
    knowledge_point: str = Field(min_length=1, max_length=128)
    rubric: dict[str, str] = Field(min_length=1)
    source: str = Field(min_length=1, max_length=64)
    reason: str = Field(min_length=1, max_length=2000)


class QuestionOut(QuestionWrite):
    id: int
    row_version: int
    question_version_id: int


class PaperCreate(StrictSnakeModel):
    title: str = Field(min_length=1, max_length=255)
    question_version_ids: list[int] = Field(min_length=1, max_length=100)
    required_dimensions: list[str] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def unique_versions(self):
        if len(set(self.question_version_ids)) != len(self.question_version_ids):
            raise ValueError("重复题目版本不可冻结")
        return self


class PaperOut(StrictSnakeModel):
    id: int
    paper_version_id: int
    title: str
    question_version_ids: list[int]
    duplicate_question_ids: list[int]
    missing_dimensions: list[str]
    content_hash: str


class AssessmentAnswersSave(StrictSnakeModel):
    expected_version: int = Field(ge=1)
    answers_json: list[AnswerSubmitItem] = Field(max_length=100)

    @model_validator(mode="after")
    def unique_answers(self):
        indices = [item.question_idx for item in self.answers_json]
        if len(indices) != len(set(indices)) or any(index < 0 for index in indices):
            raise ValueError("答题索引不可重复或为负")
        return self


class AssessmentSessionState(StrictSnakeModel):
    assessment_id: int
    row_version: int
    paper_version_id: int | None
    server_now: datetime
    deadline_at: datetime | None
    answers_json: list[AnswerSubmitItem]
    status: str


class ScoreReviewCreate(StrictSnakeModel):
    expected_report_version: int = Field(ge=1)
    question_idx: int = Field(ge=0)
    new_score: float = Field(ge=0, le=100, allow_inf_nan=False)
    basis: str = Field(min_length=1, max_length=8000)
    evidence_quote: str = Field(min_length=1, max_length=8000)


class ScoreReportOut(StrictSnakeModel):
    question_idx: int | None = None
    evidence_quote: str | None = None
    dimension_scores: dict[str, float] = Field(default_factory=dict)
    items: list[dict[str, Any]] = Field(default_factory=list)
    assessment_id: int
    report_version: int
    paper_version_id: int
    original_score: float = Field(ge=0, le=100, allow_inf_nan=False)
    new_score: float = Field(ge=0, le=100, allow_inf_nan=False)
    basis: str
    reviewer_id: int | None
    created_at: datetime


ASSESSMENT_M7_MODELS = (
    QuestionWrite, QuestionOut, PaperCreate, PaperOut, AssessmentAnswersSave,
    AssessmentSessionState, ScoreReviewCreate, ScoreReportOut,
)

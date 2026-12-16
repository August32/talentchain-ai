"""M6 organization/review contracts; missing evidence never becomes a zero score."""

from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel


class ReviewCycleCreate(StrictSnakeModel):
    period: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    reason: str = Field(min_length=1, max_length=1000)
    low_threshold: float = Field(default=40, gt=0, lt=100)
    high_threshold: float = Field(default=70, gt=0, lt=100)

    @model_validator(mode="after")
    def thresholds(self):
        if self.low_threshold >= self.high_threshold:
            raise ValueError("低档上界必须小于高档下界")
        return self


class HeadcountPosition(StrictSnakeModel):
    job_id: int
    job_name: str
    dept_id: int
    dept_name: str
    target: int = Field(ge=0)
    in_service: int = Field(ge=0)
    candidate_pool: int = Field(ge=0)
    vacant: int = Field(ge=0)
    overstaffed: int = Field(ge=0)


class ReviewDepartment(StrictSnakeModel):
    dept_id: int
    dept_name: str
    parent_id: int | None
    positions: list[HeadcountPosition] = Field(default_factory=list)


class ReviewCalibration(StrictSnakeModel):
    id: int
    actor_id: int
    reason: str
    created_at: datetime
    before: dict
    after: dict


class ReviewTalent(StrictSnakeModel):
    talent_id: int
    full_name: str
    dept_id: int | None
    dept_name: str | None
    job_id: int | None
    job_name: str | None
    performance: float | None = Field(default=None, ge=0, le=100)
    potential: float | None = Field(default=None, ge=0, le=100)
    position: int | None = Field(default=None, ge=1, le=9)
    status: Literal["scored", "missing_evidence", "calibrated"]
    source_version: int | None = None
    evidence: dict = Field(default_factory=dict)
    calibration_version: int = Field(ge=1)
    calibrations: list[ReviewCalibration] = Field(default_factory=list)


class ReviewCycleSummary(StrictSnakeModel):
    id: int
    period: str
    version_no: int
    created_at: datetime
    created_by: int
    reason: str


class ReviewCycleDetail(ReviewCycleSummary):
    departments: list[ReviewDepartment]
    talents: list[ReviewTalent]
    unassigned_in_service: int = Field(ge=0)
    scope_note: str
    low_threshold: float
    high_threshold: float


class ReviewCycleList(StrictSnakeModel):
    items: list[ReviewCycleSummary] = Field(default_factory=list)


class ReviewCalibrationRequest(StrictSnakeModel):
    performance: float = Field(ge=0, le=100)
    potential: float = Field(ge=0, le=100)
    reason: str = Field(min_length=1, max_length=1000)
    evidence: dict = Field(min_length=1)


class ReviewSuggestionsRequest(StrictSnakeModel):
    talent_ids: list[int] = Field(min_length=1, max_length=20)


class ReviewSuggestion(StrictSnakeModel):
    talent_id: int
    calibration_version: int
    signal: Literal["supplement_evidence", "verify_performance", "development_draft", "succession_review"]
    explanation: str
    evidence: dict


class ReviewSuggestions(StrictSnakeModel):
    items: list[ReviewSuggestion] = Field(default_factory=list)


ORG_REVIEW_MODELS = (
    ReviewCycleCreate, ReviewCycleList, ReviewCycleDetail, ReviewCalibrationRequest,
    ReviewSuggestionsRequest, ReviewSuggestions,
)

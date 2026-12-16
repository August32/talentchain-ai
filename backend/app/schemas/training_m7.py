"""M7 learning/retest wire protocol, prepared before the second task gate."""

from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel
from app.schemas.modules import TrainingPlanGenerateRequest


class TrainingStepComplete(StrictSnakeModel):
    expected_version: int = Field(ge=1)
    learning_record_id: int = Field(ge=1)


class TrainingStepOut(StrictSnakeModel):
    id: int
    row_version: int
    step_no: int
    course_id: int
    course_version_id: int
    course_title: str
    status: Literal["pending", "active", "completed", "overdue"]
    baseline_id: int | None
    retest_id: int | None
    learning_record_ids: list[int] = Field(default_factory=list)
    due_at: datetime | None = None
    reminder: str | None = None


class TrainingRetestCreate(StrictSnakeModel):
    step_id: int = Field(ge=1)
    expected_version: int = Field(ge=1)
    paper_version_id: int | None = Field(default=None, ge=1)
    time_limit_minutes: int = Field(default=30, ge=5, le=120)


class TrainingRetestOut(StrictSnakeModel):
    plan_id: int
    step_id: int
    assessment_id: int
    approval_id: int
    status: Literal["draft"] = "draft"


class TrainingEffectItem(StrictSnakeModel):
    dimension: str
    comparable: bool
    reason: str = Field(min_length=1)
    baseline_assessment_id: int | None
    baseline_report_version: int | None
    retest_assessment_id: int | None
    retest_report_version: int | None
    baseline_paper_version_id: int | None
    retest_paper_version_id: int | None
    baseline_score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    retest_score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    delta: float | None = Field(default=None, ge=-100, le=100, allow_inf_nan=False)

    @model_validator(mode="after")
    def comparable_difference(self):
        if not self.comparable:
            if self.delta is not None:
                raise ValueError("不可比维度不计算提升差值")
            return self
        if any(value is None for value in (
            self.baseline_assessment_id, self.baseline_report_version,
            self.retest_assessment_id, self.retest_report_version,
            self.baseline_paper_version_id, self.retest_paper_version_id,
            self.baseline_score, self.retest_score, self.delta,
        )):
            raise ValueError("可比项须带完整测评版本与分数")
        if abs(self.delta - (self.retest_score - self.baseline_score)) > 0.001:
            raise ValueError("差值须由前后测分数计算")
        if self.baseline_paper_version_id != self.retest_paper_version_id:
            raise ValueError("不同试卷版本必须标记不可比")
        return self


class TrainingEffectsOut(StrictSnakeModel):
    plan_id: int
    talent_id: int
    items: list[TrainingEffectItem]
    formal_level_changed: Literal[False] = False


TRAINING_M7_MODELS = (
    TrainingPlanGenerateRequest, TrainingStepComplete, TrainingStepOut,
    TrainingRetestCreate, TrainingRetestOut, TrainingEffectItem, TrainingEffectsOut,
)

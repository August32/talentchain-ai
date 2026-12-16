"""M8 first-gate wire types. New endpoints remain unavailable until implemented."""

from datetime import date, datetime
from typing import Literal

from pydantic import ConfigDict, Field, model_validator

from app.schemas.common import StrictSnakeModel
from app.schemas.modules import AskDataExportRequest, AskDataStreamRequest


class AnalyticsScope(StrictSnakeModel):
    """Query intent only; never an authorization grant."""

    model_config = ConfigDict(extra="forbid")
    metric: Literal["structure", "ladder", "nine_grid", "gap", "succession", "training_effect"]
    department_id: int | None = Field(default=None, ge=1)
    start_date: date | None = None
    end_date: date | None = None
    dimension: Literal["department", "education", "level", "month"] = "department"
    population: Literal["active", "reserve", "all"] = "active"
    denominator: str | None = Field(default=None, min_length=1, max_length=255)

    @model_validator(mode="after")
    def ordered_dates(self):
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("统计起始日期不得晚于结束日期")
        return self


class AnalyticsAskRequest(AskDataStreamRequest):
    model_config = ConfigDict(extra="forbid")
    scope: AnalyticsScope | None = None
    previous_message_id: int | None = Field(default=None, ge=1)


class AnalyticsResult(StrictSnakeModel):
    query_id: str = Field(min_length=1, max_length=128)
    scope: AnalyticsScope
    data_as_of: datetime
    status: Literal["ready", "empty", "unavailable", "clarification_required"]
    clarification: str | None = None
    columns: list[str] = Field(default_factory=list)
    rows: list[dict[str, str | int | float | None]] = Field(default_factory=list)
    total: float | None = Field(default=None, allow_inf_nan=False)
    denominator_value: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    limitations: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def unavailable_is_not_zero(self):
        if self.status != "ready" and (
            self.rows or self.total is not None or self.denominator_value is not None
        ):
            raise ValueError("无可用统计时不得填充数值")
        if self.status == "clarification_required" and not self.clarification:
            raise ValueError("澄清状态必须提供问题")
        return self


class AnalyticsExportCreate(AskDataExportRequest):
    model_config = ConfigDict(extra="forbid")
    query_id: str = Field(min_length=1, max_length=128)


ANALYTICS_M8_MODELS = (AnalyticsScope, AnalyticsAskRequest, AnalyticsResult, AnalyticsExportCreate)

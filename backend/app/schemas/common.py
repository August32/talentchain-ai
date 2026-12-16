"""全局通用响应信封、分页契约与统一多阶段 SSE 事件载荷（严格对齐 05 §1 & §2，全链路 snake_case）."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.knowledge import PolicySource


class StrictSnakeModel(BaseModel):
    """全项目 Pydantic 基类：允许从 ORM 对象读取，严格保持 snake_case 字段."""

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    @model_validator(mode="after")
    def validate_ids(self):
        from app.schemas.standard import check_ids

        check_ids(vars(self))
        return self


class ApiResponse[T](StrictSnakeModel):
    code: int = 0
    message: str = "ok"
    data: T | None = None
    request_id: str = ""


class PaginatedData[T](StrictSnakeModel):
    items: list[T] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 20


class SSEMetaPayload(StrictSnakeModel):
    session_id: int | None
    message_id: int | None
    request_id: str
    mode: Literal["conversation", "stateless"] = "conversation"

    @model_validator(mode="after")
    def check_mode(self):
        if self.mode == "stateless":
            if self.session_id is not None or self.message_id is not None:
                raise ValueError("Stateless streams have no persisted conversation identifiers")
        elif self.session_id is None or self.message_id is None:
            raise ValueError("Conversation streams require persisted identifiers")
        return self


class SSEStepStatusPayload(StrictSnakeModel):
    step: Literal["retrieving", "reranking", "generating_sql", "querying_db", "analyzing"]
    label: str


class CitationItem(StrictSnakeModel):
    kb_doc_id: int
    doc_title: str
    section_title: str
    snippet: str
    policy_source: PolicySource | None = None


class SSECitationsPayload(StrictSnakeModel):
    citations: list[CitationItem] = Field(default_factory=list)


class SSEChartDataPayload(StrictSnakeModel):
    generated_sql: str
    recommended_chart: Literal["bar", "pie", "line", "radar", "table"]
    columns: list[str]
    rows: list[dict[str, Any]]
    analytics_result: dict[str, Any] | None = None

    @model_validator(mode="after")
    def validate_analytics_result(self):
        if self.analytics_result is not None:
            from app.schemas.analytics_m8 import AnalyticsResult

            self.analytics_result = AnalyticsResult.model_validate(self.analytics_result).model_dump(
                mode="json"
            )
        return self


class SSEDeltaPayload(StrictSnakeModel):
    content: str


class TokenUsageData(StrictSnakeModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0


class SSEDonePayload(StrictSnakeModel):
    token_usage: TokenUsageData
    latency_ms: int


class SSEErrorPayload(StrictSnakeModel):
    code: int
    message: str

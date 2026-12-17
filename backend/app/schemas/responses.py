"""OpenAPI response metadata for the existing wire formats, including non-JSON successes."""

import json
from typing import Any

from fastapi import Response
from fastapi.responses import StreamingResponse

from app.schemas import auth_org as auth
from app.schemas import common as c
from app.schemas import modules as mod
from app.schemas import talent as talent
from app.schemas.common import ApiResponse, StrictSnakeModel
from app.schemas.common import PaginatedData as Page

__all__ = ["auth", "talent", "Page", "Response", "StreamingResponse"]


class Items[T](StrictSnakeModel):
    items: list[T]


class Health(StrictSnakeModel):
    ai_runtime: dict[str, str | bool] | None = None
    service: str
    status: str
    ai_mode: str
    llm_main_model: str
    infrastructure: dict[str, str]


class Counts(StrictSnakeModel):
    in_service: int
    candidate_pool: int
    core: int
    core_high_potential: int


class DepartmentCounts(Counts):
    dept_id: int | None
    dept_name: str | None


class TalentSummary(Counts):
    total: int
    departments: list[DepartmentCounts]


class DocumentUpload(StrictSnakeModel):
    id: int
    row_version: int = 1
    file_id: int | None = None
    current_version_id: int | None = None
    index_status: str
    chunk_count: int


class Deleted(StrictSnakeModel):
    deleted: bool


class PlanDraft(StrictSnakeModel):
    approval_id: int
    plan: mod.TrainingPlanOut


class QuizPlan(mod.TrainingPlanOut):
    questions: list[dict[str, Any]]


class ErrorEnvelope(StrictSnakeModel):
    code: int
    message: str
    request_id: str
    data: Any = None


ERROR_RESPONSES = {
    status: {"model": ErrorEnvelope} for status in (400, 401, 403, 404, 409, 423, 429, 500, 502, 503)
}


# Keep legacy payloads intact, including dynamically redacted and skill-specific fields.
def documented(data):
    return {200: {"model": ApiResponse[data]}}


EVENTS = {
    "meta": (c.SSEMetaPayload, dict(session_id=21, message_id=35, request_id="req_example")),
    "step_status": (c.SSEStepStatusPayload, dict(step="retrieving", label="检索资料")),
    "citations": (
        c.SSECitationsPayload,
        dict(
            citations=[
                dict(kb_doc_id=2, doc_title="请假制度", section_title="年假", snippet="按工龄核算。")
            ]
        ),
    ),
    "chart_data": (
        c.SSEChartDataPayload,
        dict(generated_sql="", recommended_chart="bar", columns=["人数"], rows=[{"人数": 2}]),
    ),
    "delta": (c.SSEDeltaPayload, dict(content="按工龄核算。")),
    "done": (c.SSEDonePayload, dict(token_usage=dict(prompt_tokens=4, completion_tokens=6), latency_ms=80)),
    "error": (c.SSEErrorPayload, dict(code=50302, message="依赖服务暂不可用")),
}
STREAM = {
    200: {
        "content": {
            "text/event-stream": {
                "schema": {"type": "string"},
                "examples": {
                    key: {"value": f"event: {key}\ndata: {json.dumps(sample, ensure_ascii=False)}\n\n"}
                    for key, (_, sample) in EVENTS.items()
                },
                "x-event-schemas": {key: cls.model_json_schema() for key, (cls, _) in EVENTS.items()},
            }
        }
    }
}
EXPORT = {
    200: {
        "content": {
            mime: {"schema": {"type": "string", "format": "binary"}, "example": example}
            for mime, example in [
                ("application/pdf", "%PDF-1.7"),
                ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "PK"),
            ]
        }
    }
}

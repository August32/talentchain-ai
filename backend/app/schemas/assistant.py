from typing import Literal

from pydantic import Field

from app.schemas.model_routes import Id, ModelCheckItem, Wire

Module = Literal["archive", "assessment", "matching", "training", "analytics"]


class AssistantStart(Wire):
    question: str = Field(min_length=1, max_length=4000)
    talent_ids: list[Id] = Field(default_factory=list, max_length=5)
    modules: list[Module] = Field(default_factory=list, max_length=5)
    session_id: Id | None = None


class AssistantAction(Wire):
    action: Literal["resume", "stop", "remove_tags"]
    talent_ids: list[Id] = Field(default_factory=list, max_length=5)


class MemorySettings(Wire):
    enabled: bool
    detail: Literal["brief", "detailed"] = "brief"
    language: Literal["zh", "en"] = "zh"


class MemoryCorrection(Wire):
    # Preferences are controlled enums; no arbitrary sensitive profile as memory.
    detail: Literal["brief", "detailed"] = "brief"
    language: Literal["zh", "en"] = "zh"


class AssistantRunView(Wire):
    id: Id
    session_id: Id
    task_id: Id | None
    question: str
    tags: list[Id]
    plan: list[Module]
    cursor: int
    status: Literal["paused", "running", "completed", "cancelled", "interrupted"]
    results: list[dict]
    checks: list[ModelCheckItem]
    stop_reason: str | None
    row_version: int


class MemoryEntry(Wire):
    id: Id
    layer: Literal["work", "session", "preference", "task"]
    content: str | None
    row_version: int


class MemoryView(Wire):
    enabled: bool
    generation: int
    preferences: dict
    items: list[MemoryEntry]
    row_version: int


class AssistantBriefing(Wire):
    key: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=255)
    summary: str = Field(min_length=1, max_length=2000)
    evidence: list[dict] = Field(max_length=20)
    data_as_of: str
    action_path: str | None = None
    talent_ids: list[Id] = Field(default_factory=list, max_length=5)


class AssistantBriefings(Wire):
    items: list[AssistantBriefing] = Field(default_factory=list, max_length=20)


class ReadToolCall(Wire):
    tool: Literal["search_talent", "search_job", "search_policy", "query_metrics"]
    query: str = Field(min_length=1, max_length=1000)
    limit: int = Field(default=10, ge=1, le=20)


class ReadToolResult(Wire):
    call_id: str
    tool: Literal["search_talent", "search_job", "search_policy", "query_metrics"]
    items: list[dict]
    evidence: list[dict] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)

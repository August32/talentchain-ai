from typing import Literal

from pydantic import Field

from app.schemas.common import StrictSnakeModel


class RuntimeBudget(StrictSnakeModel):
    batch_id: int | None
    status: str
    budget: str
    spent: str
    reserved: str
    call_limit: int | None
    calls_claimed: int


class RuntimeModels(StrictSnakeModel):
    chat: str
    embedding: str
    rerank: str
    vision: str


class RuntimeCapability(StrictSnakeModel):
    capability: Literal["chat", "embedding", "rerank", "vision"]
    configured: bool
    model: str
    reason: str | None


class ModelRuntimeStatus(StrictSnakeModel):
    mode: Literal["real", "demo"]
    configured: bool
    budget: RuntimeBudget | None
    models: RuntimeModels
    capabilities: list[RuntimeCapability]
    source_policy: Literal["synthetic_only", "unconfigured"]
    index_status: Literal["requires_rebuild", "ready"]
    can_manage: bool


class RuntimeBudgetCreate(StrictSnakeModel):
    budget: Literal["2.50", "5.00"]
    call_limit: int | None = Field(default=None, strict=True, ge=1)
    confirmed: Literal[True]


class RuntimeStop(StrictSnakeModel):
    confirmed: Literal[True]


class RuntimeCallLimit(StrictSnakeModel):
    batch_id: int = Field(strict=True, ge=1)
    call_limit: int | None = Field(default=None, strict=True, ge=1)
    confirmed: Literal[True]

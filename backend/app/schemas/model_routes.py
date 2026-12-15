"""S4-01/02 shared wire types; no credentials or client-supplied business classification."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Id = Annotated[int, Field(strict=True, gt=0, le=2**53 - 1)]
Version = Annotated[int, Field(strict=True, ge=1, le=2**53 - 1)]
Money = Annotated[str, Field(pattern=r"^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$", max_length=32)]
Capability = Literal["chat", "vision", "embedding", "rerank"]
DataClass = Literal["public", "internal", "sensitive"]
CheckStatus = Literal["pending", "passed", "needs_human_review", "failed", "not_available"]


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ModelPrice(Wire):
    currency: Literal["CNY", "USD"]
    input_per_million: Money
    output_per_million: Money


class ModelEndpointChoice(Wire):
    endpoint_ref: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.-]+$")
    label: str = Field(min_length=1, max_length=128)
    domain: Literal["local", "cloud"]
    capabilities: list[Capability]
    models: list[str]
    available: bool
    price: ModelPrice | None = None


class ModelRouteInput(Wire):
    scenario: str = Field(min_length=1, max_length=64, pattern=r"^[a-z][a-z0-9_]*$")
    data_class: DataClass
    capability: Capability
    endpoint_ref: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.-]+$")
    model_name: str = Field(min_length=1, max_length=128)
    priority: int = Field(strict=True, ge=0, le=10000)
    status: Literal["active", "disabled"]


class ModelRouteWrite(Wire):
    id: Id | None = None
    route: ModelRouteInput


class ModelRouteOut(ModelRouteInput):
    id: Id
    row_version: Version


class ModelRoutesView(Wire):
    items: list[ModelRouteOut]
    endpoints: list[ModelEndpointChoice]
    total: int = Field(ge=0)
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=100)
    can_manage: bool


class ModelProbeInput(Wire):
    mode: Literal["simulated", "live"] = "simulated"
    budget_batch_id: Id | None = None


class ModelProbeResult(Wire):
    route_id: Id
    mode: Literal["simulated", "live"]
    status: Literal["succeeded", "failed", "blocked"]
    latency_ms: int | None = Field(default=None, ge=0)
    message: str = Field(max_length=512)


class ModelCheckItem(Wire):
    kind: Literal["schema", "arithmetic", "evidence", "independent_review"]
    status: CheckStatus
    summary: str = Field(max_length=512)
    expected: str | None = Field(default=None, max_length=512)
    actual: str | None = Field(default=None, max_length=512)


class RunChecksView(Wire):
    run_id: Id
    status: CheckStatus
    items: list[ModelCheckItem]

    @model_validator(mode="after")
    def no_false_pass(self):
        if self.status == "passed" and (not self.items or any(i.status != "passed" for i in self.items)):
            raise ValueError("没有有效核验结果或存在未通过项时不能标记全部通过")
        return self


MODEL_ROUTE_MODELS = (
    ModelPrice,
    ModelEndpointChoice,
    ModelRouteInput,
    ModelRouteWrite,
    ModelRouteOut,
    ModelRoutesView,
    ModelProbeInput,
    ModelProbeResult,
    ModelCheckItem,
    RunChecksView,
)

MODEL_ROUTE_ENDPOINTS = (
    ("GET", "/admin/model-routes", None, "ModelRoutesView", False, False),
    ("PUT", "/admin/model-routes", "ModelRouteWrite", "ModelRouteOut", "update_only", True),
    ("POST", "/admin/model-routes/{id}/probe", "ModelProbeInput", "ModelProbeResult", False, True),
    ("GET", "/assistant/runs/{id}/checks", None, "RunChecksView", False, False),
)

"""Interview delivery: offline execution and honest untested-model accounting."""
from typing import Literal

from pydantic import Field

from app.schemas.model_routes import Id, Wire


class EvaluationDataset(Wire):
    version: str
    kind: Literal["offline_non_model_baseline", "frozen_model"]
    case_count: int = Field(ge=0)
    frozen: bool
    manifest_hash: str
    status: str


class EvaluationDatasets(Wire):
    items: list[EvaluationDataset]


class EvaluationRunCreate(Wire):
    dataset_version: str = Field(min_length=1, max_length=64)
    model_version: str = Field(default="offline-no-model", max_length=64)
    prompt_version: str = Field(default="repository", max_length=64)
    index_version: str = Field(default="offline", max_length=64)
    code_version: str = Field(default="working-tree", max_length=64)
    budget_limit: str = Field(default="0", pattern=r"^0(?:\.0+)?$")


class EvaluationCaseResult(Wire):
    case_id: str
    status: Literal["passed", "failed", "not_run"]
    score: float | None = Field(default=None, ge=0, le=1)
    reason: str | None = None
    attempt_no: int = Field(ge=1)


class EvaluationRunView(Wire):
    id: Id
    dataset_version: str
    kind: Literal["offline_non_model_baseline", "frozen_model"]
    model_version: str
    prompt_version: str
    index_version: str
    code_version: str
    status: str
    total: int = Field(ge=0)
    executed: int = Field(ge=0)
    passed: int = Field(ge=0)
    failed: int = Field(ge=0)
    untested: int = Field(ge=0)
    cost: str = "0"
    currency: str = "CNY"
    external_calls: int = 0
    results: list[EvaluationCaseResult] = Field(default_factory=list)
    compared_to: Id | None = None
    differences: list[dict] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class EvaluationRuns(Wire):
    items: list[EvaluationRunView]


class EvaluationRunAction(Wire):
    action: Literal["replay", "compare", "export", "cancel"]
    other_run_id: Id | None = None


class PromptVersionCreate(Wire):
    code: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9_-]+$")
    preference: str = Field(min_length=1, max_length=4000)


class PromptVersionView(Wire):
    id: Id
    code: str
    version_no: int
    template_hash: str
    preference: str
    status: str


class PromptVersions(Wire):
    items: list[PromptVersionView]


EVALUATION_M9_MODELS = (EvaluationDatasets, EvaluationRunCreate, EvaluationRunView,
                        EvaluationRuns, EvaluationRunAction, PromptVersionCreate, PromptVersions)

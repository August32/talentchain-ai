"""M6 comparison and succession contracts. Missing evidence is never a score."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel


class MatchWeights(StrictSnakeModel):
    skill_fit: float = Field(ge=0, le=1, allow_inf_nan=False)
    experience_fit: float = Field(ge=0, le=1, allow_inf_nan=False)
    assessment_fit: float = Field(ge=0, le=1, allow_inf_nan=False)
    vector_score: float = Field(ge=0, le=1, allow_inf_nan=False)

    @model_validator(mode="after")
    def total(self):
        if abs(sum(self.model_dump().values()) - 1) > 0.000001:
            raise ValueError("四项权重总和必须为1")
        return self


class MatchEvidence(StrictSnakeModel):
    source_type: str
    source_id: int | str
    source_version: int | None = None
    talent_id: int | None = None
    field: str
    quote: str | None = None


class MatchFactor(StrictSnakeModel):
    key: Literal["skill_fit", "experience_fit", "assessment_fit", "vector_score"]
    score: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    explanation: str
    evidence: list[MatchEvidence] = Field(default_factory=list)

    @model_validator(mode="after")
    def score_needs_evidence(self):
        if self.score is not None and not self.evidence:
            raise ValueError("匹配分项必须携带可核验来源")
        return self


class HardCondition(StrictSnakeModel):
    field: str
    required: Any
    actual: Any = None
    status: Literal["passed", "failed", "pending_verification"]
    evidence: list[MatchEvidence] = Field(default_factory=list)


class MatchCandidate(StrictSnakeModel):
    talent_id: int
    talent_name: str
    talent_version: int
    archive_version_id: int | None = None
    profile_version_id: int | None = None
    person_status: str
    hard_filter_status: Literal["passed", "failed", "pending_verification"]
    hard_conditions: list[HardCondition]
    factors: list[MatchFactor]
    official_score: float | None = Field(default=None, ge=0, le=100)
    simulated_score: float | None = Field(default=None, ge=0, le=100)
    official_rank: int | None = None
    simulated_rank: int | None = None
    advantages: list[str] = Field(default_factory=list)
    shortcomings: list[str] = Field(default_factory=list)
    uncertainty: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def evidence_owner(self):
        sources = [p for f in self.factors for p in f.evidence]
        sources += [p for c in self.hard_conditions for p in c.evidence]
        if any(p.talent_id is not None and p.talent_id != self.talent_id for p in sources):
            raise ValueError("匹配证据必须归属当前候选人")
        if len({f.key for f in self.factors}) != len(self.factors):
            raise ValueError("匹配分项不可重复")
        if self.hard_filter_status != "passed" and any(
            value is not None
            for value in (
                self.official_score,
                self.simulated_score,
                self.official_rank,
                self.simulated_rank,
            )
        ):
            raise ValueError("未通过硬条件不能进入排名或获得匹配总分")
        return self


class WeightSimulationRequest(StrictSnakeModel):
    job_id: int = Field(gt=0, le=2**53 - 1)
    weights: MatchWeights
    include_in_service: bool = True
    include_candidates: bool = True
    top_k: int = Field(default=10, ge=1, le=50)


class WeightComparison(StrictSnakeModel):
    job_id: int
    job_version: int
    position_version_id: int | None = None
    snapshot_hash: str
    official_weight_version_id: int | None = None
    official_weights: MatchWeights
    simulated_weights: MatchWeights
    candidates: list[MatchCandidate]
    scope_note: str
    simulated: Literal[True] = True


class MatchPair(StrictSnakeModel):
    job_id: int
    job_name: str
    job_version: int
    position_version_id: int | None = None
    weight_version_id: int | None = None
    weights: MatchWeights
    candidate: MatchCandidate


class MatchingResults(StrictSnakeModel):
    items: list[MatchPair]
    scope_note: str


class WeightSuggestion(StrictSnakeModel):
    job_id: int
    job_version: int
    weights: MatchWeights
    reason: str
    evidence: list[MatchEvidence]
    draft_only: Literal[True] = True


class SuccessionRequest(StrictSnakeModel):
    top_k: int = Field(default=3, ge=1, le=20)


class SuccessionCandidateOut(StrictSnakeModel):
    candidate: MatchCandidate
    tier: Literal["ready", "developing", "pending_verification"]
    expected_months: int | None = Field(default=None, ge=0, le=120)
    preparation_basis: str
    gaps: list[str]
    evidence: list[MatchEvidence]
    uncertainty: list[str]


class SuccessionPlan(StrictSnakeModel):
    job_id: int
    job_version: int
    snapshot_hash: str
    target: int = Field(ge=0)
    in_service: int = Field(ge=0)
    candidate_pool: int = Field(ge=0)
    vacant: int = Field(ge=0)
    overstaffed: int = Field(ge=0)
    qualified_count: int = Field(ge=0)
    qualification_pending_count: int = Field(ge=0)
    candidates: list[SuccessionCandidateOut]
    scope_note: str
    draft_only: Literal[True] = True


class SuccessionDraftRequest(StrictSnakeModel):
    talent_id: int = Field(gt=0, le=2**53 - 1)
    reason: str = Field(min_length=1, max_length=1000)
    snapshot_hash: str = Field(min_length=64, max_length=64, pattern=r"^[a-f0-9]+$")


class SuccessionDraftOut(StrictSnakeModel):
    id: int
    job_id: int
    talent_id: int
    job_version: int
    candidate: SuccessionCandidateOut
    reason: str
    created_at: datetime
    status: Literal["draft"] = "draft"
    dispatched: Literal[False] = False


MATCHING_M6_MODELS = (
    MatchWeights,
    MatchEvidence,
    MatchFactor,
    HardCondition,
    MatchCandidate,
    WeightSimulationRequest,
    WeightComparison,
    MatchPair,
    MatchingResults,
    WeightSuggestion,
    SuccessionRequest,
    SuccessionCandidateOut,
    SuccessionPlan,
    SuccessionDraftRequest,
    SuccessionDraftOut,
)

"""Coordinator-owned M5 wire contracts. Visibility is always server evaluated."""

from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from app.schemas.model_routes import Id, Version, Wire


class PolicyVersionCreate(Wire):
    file_id: Id
    expected_version: Version
    valid_from: datetime
    valid_to: datetime | None = None
    visibility: Literal["public", "hr", "executive"]
    scope: dict = Field(default_factory=lambda: {"type": "all"})
    replaces_id: Id | None = None

    @model_validator(mode="after")
    def interval(self):
        if self.valid_to is not None and self.valid_to <= self.valid_from:
            raise ValueError("valid_to must follow valid_from")
        return self


class PolicyRetire(Wire):
    expected_version: Version
    reason: str = Field(min_length=1, max_length=1000)


class PolicyIndexRebuild(Wire):
    expected_version: Version


class PolicyIndexStatus(Wire):
    policy_version_id: Id
    generation: Literal[1]
    status: Literal["building", "ready", "failed", "missing"]
    # Fingerprint only; no hidden chunk IDs, titles or provider credentials.
    watermark: str | None
    failures: int = Field(ge=0)


class PolicyVersionView(Wire):
    id: Id
    document_id: Id
    version_no: Version
    valid_from: datetime
    valid_to: datetime | None
    status: str
    visibility: str
    replaces_id: Id | None


class PolicyQuestion(Wire):
    question: str = Field(min_length=2, max_length=1000)
    session_id: Id | None = None
    as_of: datetime | None = None
    retrieval_mode: Literal["single", "bounded"] = "single"


class PolicySource(Wire):
    evidence_id: str
    kb_doc_id: Id
    policy_version_id: Id
    chunk_id: Id
    doc_title: str
    version_no: Version
    clause: str
    locator: dict
    snippet: str
    retrieval_round: int = Field(ge=1, le=2)
    score: float = Field(ge=0.35, le=1)


class PolicySentenceSupport(Wire):
    sentence: str = Field(min_length=1, max_length=8000)
    evidence_ids: list[str] = Field(min_length=1, max_length=5)


class PolicyRetrievalTrace(Wire):
    round: Literal[1, 2]
    stage: Literal["rewrite", "retrieval", "rerank", "parent", "verification", "conflict"]
    reason: Literal["rewrite_applied", "clarification_required", "not_retrieved",
                    "rerank_below_threshold", "top_k_limit", "parent_below_threshold",
                    "unsupported_sentence", "source_changed", "supplement_requested",
                    "supplement_not_needed", "concurrent_conflict", "service_unavailable",
                    "selected", "budget_exhausted"]


class PolicyResult(Wire):
    outcome: Literal["answered", "no_evidence", "clarification", "conflict", "service_unavailable"]
    answer: str
    sources: list[PolicySource]
    # Sanitized reasons only; never include hidden document identifiers/counts.
    elimination_reasons: list[str] = Field(default_factory=list)
    sentence_support: list[PolicySentenceSupport] = Field(default_factory=list)
    retrieval_trace: list[PolicyRetrievalTrace] = Field(default_factory=list)


class GraphPathsRequest(Wire):
    entity_key: str = Field(min_length=1, max_length=255)
    hops: int = Field(default=1, ge=1, le=3)
    relation_types: list[str] = Field(default_factory=list, max_length=20)
    as_of: datetime | None = None


class GraphNode(Wire):
    key: str
    kind: str
    label: str


class GraphEvidence(Wire):
    evidence_id: str = Field(min_length=1, max_length=255)
    source_type: str = Field(pattern=r"^[a-z][a-z0-9_]{0,63}$")
    source_id: Id
    source_version: Version
    label: str
    locator: dict = Field(default_factory=dict)
    snippet: str


class GraphEdge(Wire):
    key: str
    relation_version: Version = 1
    start: str
    end: str
    kind: str
    layer: Literal["fact", "inference"]
    evidence: list[GraphEvidence] = Field(min_length=1)
    confidence: float | None = Field(default=None, ge=0, le=1)
    source_type: str
    source_id: Id
    source_version: Version


class GraphPathsView(Wire):
    status: Literal["verified", "partial", "unavailable"]
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    paths: list[list[str]]
    limitation: str | None = None


class GraphCorrection(Wire):
    relation_key: str = Field(min_length=1, max_length=255)
    expected_version: Version
    reason: str = Field(min_length=1, max_length=1000)
    evidence_ids: list[str] = Field(min_length=1, max_length=20)


class GraphCorrectionReceipt(Wire):
    relation_key: str
    version_no: Version
    status: Literal["pending"] = "pending"


class GraphSyncRequest(Wire):
    mode: Literal["incremental", "rebuild"] = "incremental"
    generation: Literal[1] = 1
    relation_ids: list[Id] = Field(default_factory=list, max_length=200)


class GraphSyncStateView(Wire):
    relation_id: Id
    source_version: Version
    status: Literal["pending", "queued", "syncing", "ready", "failed", "missing"]
    watermark: str | None
    failures: int = Field(ge=0)
    task_id: Id | None = None


class GraphSyncView(Wire):
    items: list[GraphSyncStateView]


class GraphQuestion(GraphPathsRequest):
    question: str = Field(min_length=2, max_length=1000)


M5_MODELS = (PolicyVersionCreate, PolicyRetire, PolicyIndexRebuild, PolicyIndexStatus,
             PolicyVersionView, PolicyQuestion,
             PolicySource, PolicyResult, GraphPathsRequest, GraphPathsView, GraphCorrection,
             GraphCorrectionReceipt, GraphSyncRequest, GraphSyncView, GraphQuestion)

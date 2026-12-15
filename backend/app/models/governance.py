from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    CHAR,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import MySQLBase
from app.models.records import (
    KEY,
    PAYLOAD,
    STAMP,
    Mutable,
    Outbox,
    Record,
    Revocable,
    Snapshot,
    reference,
)


class Role(Revocable, MySQLBase):
    __tablename__ = "roles"
    __table_args__ = (UniqueConstraint("code", name="u_roles_0"),)
    code: Mapped[str] = mapped_column(String(64))
    is_preset: Mapped[bool] = mapped_column(Boolean)
    status: Mapped[str] = mapped_column(String(64))


class UserRoleBinding(Revocable, MySQLBase):
    __tablename__ = "user_roles"
    __table_args__ = (
        UniqueConstraint("user_id", "role_id", name="u_user_roles_0"),
        Index("i_user_roles_1", "role_id", "user_id"),
    )
    user_id: Mapped[int] = reference("users")
    role_id: Mapped[int] = reference("roles")
    scope_type: Mapped[str] = mapped_column(String(64))


class RoleRule(Revocable, MySQLBase):
    __tablename__ = "role_rules"
    __table_args__ = (
        Index("i_role_rules_0", "role_id", "resource", "action"),
        CheckConstraint("effect IN ('allow','deny')", name="ck_role_rules_0"),
        CheckConstraint(
            "scope_type IN ('self','dept','dept_tree','selected_depts','project','all')",
            name="ck_role_rules_1",
        ),
    )
    role_id: Mapped[int] = reference("roles")
    resource: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(64))
    effect: Mapped[str] = mapped_column(String(64))
    scope_type: Mapped[str] = mapped_column(String(64))


class RuleTarget(Revocable, MySQLBase):
    __tablename__ = "rule_targets"
    __table_args__ = (UniqueConstraint("rule_id", "object_type", "object_id", name="u_rule_targets_0"),)
    rule_id: Mapped[int] = reference("role_rules")
    object_type: Mapped[str] = mapped_column(String(64))
    object_id: Mapped[int] = mapped_column(KEY)


class MaskRule(Revocable, MySQLBase):
    __tablename__ = "mask_rules"
    __table_args__ = (
        UniqueConstraint("role_id", "entity", "field_name", "scenario", name="u_mask_rules_0"),
    )
    role_id: Mapped[int] = reference("roles")
    entity: Mapped[str] = mapped_column(String(64))
    field_name: Mapped[str] = mapped_column(String(64))
    scenario: Mapped[str] = mapped_column(String(64))
    method: Mapped[str] = mapped_column(String(64))


class AccessGrant(Mutable, MySQLBase):
    __tablename__ = "access_grants"
    __table_args__ = (
        Index("i_access_grants_0", "applicant_id", "status", "expires_at"),
        CheckConstraint("applicant_id <> approver_id", name="ck_access_grants_0"),
        CheckConstraint("starts_at < expires_at", name="ck_access_grants_1"),
        CheckConstraint("status <> 'approved' OR approver_id IS NOT NULL", name="ck_access_grants_2"),
    )
    applicant_id: Mapped[int] = reference("users")
    approver_id: Mapped[int | None] = reference("users", optional=True)
    purpose: Mapped[str] = mapped_column(Text)
    scope_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    starts_at: Mapped[datetime] = mapped_column(STAMP)
    expires_at: Mapped[datetime] = mapped_column(STAMP)
    status: Mapped[str] = mapped_column(String(64))
    revoked_at: Mapped[datetime | None] = mapped_column(STAMP)


class AccessScopeChange(Mutable, MySQLBase):
    __tablename__ = "access_scope_changes"
    change_key: Mapped[str] = mapped_column(String(64), unique=True)
    actor_id: Mapped[int] = reference("users")
    resource_type: Mapped[str] = mapped_column(String(64))
    object_id: Mapped[int] = mapped_column(KEY)
    status: Mapped[str] = mapped_column(String(32), default="pending", server_default="pending")
    payload: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    affected_users: Mapped[list[int]] = mapped_column(PAYLOAD)
    error_type: Mapped[str | None] = mapped_column(String(64))


class AuthEpoch(Mutable, MySQLBase):
    __tablename__ = "auth_epochs"
    __table_args__ = (
        UniqueConstraint("user_id", name="u_auth_epochs_0"),
        CheckConstraint("epoch > 0", name="ck_auth_epochs_0"),
    )
    user_id: Mapped[int] = reference("users")
    epoch: Mapped[int] = mapped_column(Integer)
    blocked_by: Mapped[int | None] = reference("access_scope_changes", optional=True)


class AccessMutationReceipt(Record, MySQLBase):
    """Successful access writes only; commit with the owning MySQL mutation.

    intent_hash binds the server space, actor, method, canonical path and opaque
    key. Replays reauthorize and read the current result, never cached sensitive
    values or expired capability flags. No automatically committed placeholders.
    """

    __tablename__ = "access_mutation_receipts"
    __table_args__ = (
        UniqueConstraint("intent_hash", name="u_access_mutation_receipts_0"),
        CheckConstraint("result_version > 0", name="ck_access_mutation_receipts_0"),
        Index("i_access_mutation_receipts_expiry", "expires_at"),
    )
    intent_hash: Mapped[str] = mapped_column(CHAR(64))
    request_digest: Mapped[str] = mapped_column(CHAR(64))
    space_key: Mapped[str] = mapped_column(String(128))
    actor_id: Mapped[int] = reference("users")
    method: Mapped[str] = mapped_column(String(8))
    canonical_path: Mapped[str] = mapped_column(String(255))
    result_type: Mapped[str] = mapped_column(String(32))
    result_id: Mapped[int] = mapped_column(KEY)
    result_version: Mapped[int] = mapped_column(Integer)
    # No automatic expiry/cleanup is enabled in S3. An absent expiry retains the
    # uniqueness guard; cleanup must not turn a prior write into a fresh one.
    expires_at: Mapped[datetime | None] = mapped_column(STAMP)


class ApprovalTemplate(Record, MySQLBase):
    __tablename__ = "approval_templates"
    __table_args__ = (UniqueConstraint("code", "version_no", name="u_approval_templates_0"),)
    code: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    nodes: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class ApprovalStep(Mutable, MySQLBase):
    __tablename__ = "approval_steps"
    __table_args__ = (
        UniqueConstraint(
            "approval_id", "draft_version", "step_no", "approver_id", name="u_approval_steps_0"
        ),
        Index("i_approval_steps_1", "approver_id", "status", "expires_at"),
    )
    approval_id: Mapped[int] = reference("hitl_approvals")
    draft_version: Mapped[int] = mapped_column(Integer)
    step_no: Mapped[int] = mapped_column(Integer)
    approver_id: Mapped[int] = reference("users")
    status: Mapped[str] = mapped_column(String(64))
    decision: Mapped[str | None] = mapped_column(String(64))
    decided_at: Mapped[datetime | None] = mapped_column(STAMP)
    comment: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime | None] = mapped_column(STAMP)


class Task(Mutable, MySQLBase):
    __tablename__ = "tasks"
    __table_args__ = (
        UniqueConstraint("task_key", name="u_tasks_0"),
        Index("i_tasks_1", "status", "expires_at"),
        Index("i_tasks_2", "actor_id", "created_at"),
        CheckConstraint("progress BETWEEN 0 AND 100", name="ck_tasks_0"),
        CheckConstraint("attempts >= 0 AND lease_no >= 0", name="ck_tasks_1"),
        CheckConstraint(
            "status IN ('queued','running','waiting_approval','paused',"
            "'retrying','succeeded','failed','cancelled')",
            name="ck_tasks_2",
        ),
    )
    task_key: Mapped[str] = mapped_column(String(128))
    task_type: Mapped[str] = mapped_column(String(64))
    actor_id: Mapped[int] = reference("users")
    approval_id: Mapped[int | None] = reference("hitl_approvals", optional=True)
    auth_epoch: Mapped[int] = mapped_column(Integer)
    plan: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    stage: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(64))
    progress: Mapped[int] = mapped_column(Integer)
    attempts: Mapped[int] = mapped_column(Integer)
    lease_holder: Mapped[str | None] = mapped_column(String(128))
    lease_no: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[datetime | None] = mapped_column(STAMP)
    checkpoint_ref: Mapped[str | None] = mapped_column(String(512))
    error_code: Mapped[str | None] = mapped_column(String(64))


class ControlEvent(Outbox, MySQLBase):
    __tablename__ = "outbox_events"
    __table_args__ = (Index("i_outbox_events_0", "status", "next_retry_at"),)


class ConsumedEvent(Record, MySQLBase):
    __tablename__ = "consumed_events"
    __table_args__ = (UniqueConstraint("consumer", "event_key", name="u_consumed_events_0"),)
    consumer: Mapped[str] = mapped_column(String(64))
    event_key: Mapped[str] = mapped_column(String(128))
    processed_at: Mapped[datetime] = mapped_column(STAMP)


class PositionVersion(Snapshot, MySQLBase):
    __tablename__ = "position_versions"
    __table_args__ = (
        UniqueConstraint("position_id", "version_no", name="u_position_versions_0"),
        Index("i_position_versions_1", "position_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_position_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_position_versions_1"),
    )
    position_id: Mapped[int] = reference("positions")
    previous_id: Mapped[int | None] = reference("position_versions", optional=True)
    headcount: Mapped[int] = mapped_column(Integer)
    requirements: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    capability_template: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class WeightVersion(Snapshot, MySQLBase):
    __tablename__ = "weight_versions"
    __table_args__ = (
        UniqueConstraint("position_id", "version_no", name="u_weight_versions_0"),
        Index("i_weight_versions_1", "position_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_weight_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_weight_versions_1"),
    )
    position_id: Mapped[int] = reference("positions")
    previous_id: Mapped[int | None] = reference("weight_versions", optional=True)
    weights: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class CourseVersion(Snapshot, MySQLBase):
    __tablename__ = "course_versions"
    __table_args__ = (
        UniqueConstraint("course_id", "version_no", name="u_course_versions_0"),
        Index("i_course_versions_1", "course_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_course_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_course_versions_1"),
    )
    course_id: Mapped[int] = reference("training_courses")
    previous_id: Mapped[int | None] = reference("course_versions", optional=True)


class FileObject(Revocable, MySQLBase):
    __tablename__ = "file_objects"
    __table_args__ = (
        UniqueConstraint("backend", "object_key", name="u_file_objects_0"),
        CheckConstraint("size_bytes >= 0", name="ck_file_objects_0"),
    )
    backend: Mapped[str] = mapped_column(String(64))
    object_key: Mapped[str] = mapped_column(String(512))
    size_bytes: Mapped[int] = mapped_column(KEY)
    checksum: Mapped[str] = mapped_column(CHAR(64))
    status: Mapped[str] = mapped_column(String(64))


class PolicyVersion(Snapshot, MySQLBase):
    __tablename__ = "policy_versions"
    __table_args__ = (
        UniqueConstraint("document_id", "version_no", name="u_policy_versions_0"),
        Index("i_policy_versions_1", "document_id", "valid_from"),
        Index("i_policy_versions_2", "document_id", "status", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_policy_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_policy_versions_1"),
    )
    document_id: Mapped[int] = reference("kb_documents")
    previous_id: Mapped[int | None] = reference("policy_versions", optional=True)
    file_id: Mapped[int] = reference("file_objects")
    scope: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    visibility: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(64))
    repealed_at: Mapped[datetime | None] = mapped_column(STAMP)
    replaces_id: Mapped[int | None] = reference("policy_versions", optional=True)


class PolicyChunk(Record, MySQLBase):
    __tablename__ = "policy_chunks"
    __table_args__ = (
        UniqueConstraint("policy_version_id", "rule_version", "depth", "ordinal", name="u_policy_chunks_0"),
        UniqueConstraint("id", "policy_version_id", name="u_policy_chunks_2"),
        Index("i_policy_chunks_3", "parent_id", "policy_version_id"),
        ForeignKeyConstraint(
            ["parent_id", "policy_version_id"],
            ["policy_chunks.id", "policy_chunks.policy_version_id"],
            name="fk_chunk_parent_version",
        ),
    )
    policy_version_id: Mapped[int] = reference("policy_versions")
    parent_id: Mapped[int | None] = mapped_column(KEY)
    depth: Mapped[int] = mapped_column(Integer)
    ordinal: Mapped[int] = mapped_column(Integer)
    title_path: Mapped[str] = mapped_column(Text)
    clause: Mapped[str] = mapped_column(Text)
    locator: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    body: Mapped[str] = mapped_column(Text)
    content_hash: Mapped[str] = mapped_column(CHAR(64))
    rule_version: Mapped[int] = mapped_column(Integer)


class ModelRoute(Revocable, MySQLBase):
    __tablename__ = "model_routes"
    __table_args__ = (Index("i_model_routes_0", "scenario", "data_class", "status", "priority"),)
    scenario: Mapped[str] = mapped_column(String(64))
    data_class: Mapped[str] = mapped_column(String(64))
    capability: Mapped[str] = mapped_column(String(64))
    endpoint_ref: Mapped[str] = mapped_column(String(128))
    model_name: Mapped[str] = mapped_column(String(128))
    priority: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(64))


class PromptVersion(Record, MySQLBase):
    __tablename__ = "prompt_versions"
    __table_args__ = (UniqueConstraint("code", "version_no", name="u_prompt_versions_0"),)
    code: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    template_hash: Mapped[str] = mapped_column(CHAR(64))
    preference_slot: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(64))


class WorkflowVersion(Record, MySQLBase):
    __tablename__ = "workflow_versions"
    __table_args__ = (UniqueConstraint("code", "version_no", name="u_workflow_versions_0"),)
    code: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    workflow_ref: Mapped[str] = mapped_column(String(128))
    test_status: Mapped[str] = mapped_column(String(64))
    publish_status: Mapped[str] = mapped_column(String(64))
    snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class BudgetBatch(Mutable, MySQLBase):
    __tablename__ = "budget_batches"
    __table_args__ = (
        CheckConstraint("unit_price >= 0 AND reserved >= 0 AND spent >= 0", name="ck_budget_batches_0"),
        CheckConstraint("reserved + spent <= budget", name="ck_budget_batches_1"),
    )
    approver_id: Mapped[int] = reference("users")
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    currency: Mapped[str] = mapped_column(String(3))
    budget: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    reserved: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    spent: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    status: Mapped[str] = mapped_column(String(64))


class CallStep(Record, MySQLBase):
    __tablename__ = "call_steps"
    __table_args__ = (
        UniqueConstraint("trace_key", "step_no", "attempt_no", name="u_call_steps_0"),
        UniqueConstraint("call_key", name="u_call_steps_1"),
        Index("i_call_steps_2", "model_name", "created_at"),
        CheckConstraint("retrieval_score BETWEEN 0 AND 1", name="ck_call_steps_0"),
        CheckConstraint("cost >= 0", name="ck_call_steps_1"),
    )
    call_id: Mapped[int] = reference("ai_call_logs")
    trace_key: Mapped[str] = mapped_column(String(64))
    step_no: Mapped[int] = mapped_column(Integer)
    attempt_no: Mapped[int] = mapped_column(Integer)
    call_key: Mapped[str] = mapped_column(String(128))
    model_name: Mapped[str] = mapped_column(String(128))
    prompt_version_id: Mapped[int | None] = reference("prompt_versions", optional=True)
    tool: Mapped[str | None] = mapped_column(String(64))
    latency_ms: Mapped[int] = mapped_column(Integer)
    input_tokens: Mapped[int] = mapped_column(Integer)
    output_tokens: Mapped[int] = mapped_column(Integer)
    cost: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    currency: Mapped[str] = mapped_column(String(3))
    retrieval_score: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))
    refusal: Mapped[str | None] = mapped_column(Text)
    error_reason: Mapped[str | None] = mapped_column(Text)
    batch_id: Mapped[int | None] = reference("budget_batches", optional=True)


class QualityIssue(Mutable, MySQLBase):
    __tablename__ = "quality_issues"
    __table_args__ = (
        UniqueConstraint(
            "rule_code", "object_type", "object_id", "source_version", name="u_quality_issues_0"
        ),
        Index("i_quality_issues_1", "status", "updated_at"),
    )
    rule_code: Mapped[str] = mapped_column(String(64))
    object_type: Mapped[str] = mapped_column(String(64))
    object_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int] = mapped_column(Integer)
    issue: Mapped[str] = mapped_column(Text)
    repair_draft: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    status: Mapped[str] = mapped_column(String(64))


class SyncState(Mutable, MySQLBase):
    __tablename__ = "sync_states"
    __table_args__ = (
        UniqueConstraint("target", "generation", "object_type", "object_id", name="u_sync_states_0"),
        Index("i_sync_states_1", "status", "updated_at"),
    )
    target: Mapped[str] = mapped_column(String(64))
    generation: Mapped[int] = mapped_column(Integer)
    object_type: Mapped[str] = mapped_column(String(64))
    object_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int] = mapped_column(Integer)
    watermark: Mapped[str] = mapped_column(String(128))
    failures: Mapped[int] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(64))


class SimulationRun(Mutable, MySQLBase):
    __tablename__ = "simulation_runs"
    seed: Mapped[int] = mapped_column(KEY)
    generator_version: Mapped[str] = mapped_column(String(64))
    dictionary_version: Mapped[str] = mapped_column(String(64))
    base_date: Mapped[date] = mapped_column(Date)
    scale: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    status: Mapped[str] = mapped_column(String(64))
    virtual_at: Mapped[datetime] = mapped_column(STAMP)
    cursor_no: Mapped[int] = mapped_column(KEY)


class SimulationEvent(Mutable, MySQLBase):
    __tablename__ = "simulation_events"
    __table_args__ = (UniqueConstraint("run_id", "event_no", name="u_simulation_events_0"),)
    run_id: Mapped[int] = reference("simulation_runs")
    event_no: Mapped[int] = mapped_column(KEY)
    scheduled_at: Mapped[datetime] = mapped_column(STAMP)
    business_key: Mapped[str] = mapped_column(String(128))
    action: Mapped[str] = mapped_column(String(64))
    approval_id: Mapped[int | None] = reference("hitl_approvals", optional=True)
    result: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)


class BackupManifest(Record, MySQLBase):
    __tablename__ = "backup_manifests"
    __table_args__ = (UniqueConstraint("backup_key", name="u_backup_manifests_0"),)
    backup_key: Mapped[str] = mapped_column(String(128))
    snapshots: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    watermarks: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    checkpoints: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    pending_tasks: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    model_versions: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    template_versions: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    workflow_versions: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    files: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    index_sources: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    checksum: Mapped[str] = mapped_column(CHAR(64))
    expires_at: Mapped[datetime | None] = mapped_column(STAMP)

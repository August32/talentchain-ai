from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    CHAR,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import PgSQLBase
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


class AnalyticsEvent(Outbox, PgSQLBase):
    __tablename__ = "outbox_events"
    __table_args__ = (Index("i_outbox_events_0", "status", "next_retry_at"),)


class TalentMutationReceipt(Record, PgSQLBase):
    """Commit only with the PG mutation; replay returns a freshly authorized view."""

    __tablename__ = "talent_mutation_receipts"
    intent_hash: Mapped[str] = mapped_column(CHAR(64), unique=True)
    request_digest: Mapped[str] = mapped_column(CHAR(64))
    result_id: Mapped[int] = mapped_column(KEY)
    result_version: Mapped[int] = mapped_column(Integer)


class ExecutionReceipt(Record, PgSQLBase):
    __tablename__ = "execution_receipts"
    __table_args__ = (
        UniqueConstraint("execution_key", name="u_execution_receipts_0"),
        Index("i_execution_receipts_1", "task_id"),
    )
    execution_key: Mapped[str] = mapped_column(String(128))
    task_id: Mapped[int] = mapped_column(KEY)
    approved_version: Mapped[int] = mapped_column(Integer)
    input_hash: Mapped[str] = mapped_column(CHAR(64))
    result_ref: Mapped[str] = mapped_column(String(512))
    effective_at: Mapped[datetime] = mapped_column(STAMP)


class ArchiveVersion(Snapshot, PgSQLBase):
    __tablename__ = "archive_versions"
    __table_args__ = (
        UniqueConstraint("talent_id", "version_no", name="u_archive_versions_0"),
        Index("i_archive_versions_1", "talent_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_archive_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_archive_versions_1"),
    )
    talent_id: Mapped[int] = reference("talent_archives")
    previous_id: Mapped[int | None] = reference("archive_versions", optional=True)


class ProfileVersion(Snapshot, PgSQLBase):
    __tablename__ = "profile_versions"
    __table_args__ = (
        UniqueConstraint("talent_id", "version_no", name="u_profile_versions_0"),
        Index("i_profile_versions_1", "talent_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_profile_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_profile_versions_1"),
    )
    talent_id: Mapped[int] = reference("talent_archives")
    previous_id: Mapped[int | None] = reference("profile_versions", optional=True)
    evidence: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class ArchiveMerge(Record, PgSQLBase):
    __tablename__ = "archive_merges"
    __table_args__ = (
        UniqueConstraint("source_id", name="u_archive_merges_0"),
        CheckConstraint("source_id <> retained_id", name="ck_archive_merges_0"),
    )
    source_id: Mapped[int] = reference("talent_archives")
    retained_id: Mapped[int] = reference("talent_archives")
    approval_id: Mapped[int] = mapped_column(KEY)


class Project(Revocable, PgSQLBase):
    __tablename__ = "projects"
    __table_args__ = (UniqueConstraint("code", name="u_projects_0"),)
    code: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(255))


class ProjectMember(Revocable, PgSQLBase):
    __tablename__ = "project_members"
    __table_args__ = (
        UniqueConstraint("project_id", "talent_id", "start_date", name="u_project_members_0"),
        CheckConstraint("end_date IS NULL OR start_date < end_date", name="ck_project_members_0"),
    )
    project_id: Mapped[int] = reference("projects")
    talent_id: Mapped[int] = reference("talent_archives")
    responsibility: Mapped[str] = mapped_column(Text)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)


class Certificate(Revocable, PgSQLBase):
    __tablename__ = "certificates"
    __table_args__ = (
        Index("i_certificates_0", "expires_on"),
        CheckConstraint("expires_on IS NULL OR valid_from < expires_on", name="ck_certificates_0"),
    )
    talent_id: Mapped[int] = reference("talent_archives")
    name: Mapped[str] = mapped_column(String(255))
    valid_from: Mapped[date] = mapped_column(Date)
    expires_on: Mapped[date | None] = mapped_column(Date)


class CareerEvent(Record, PgSQLBase):
    __tablename__ = "career_events"
    __table_args__ = (Index("i_career_events_0", "talent_id", "occurred_at"),)
    talent_id: Mapped[int] = reference("talent_archives")
    event_type: Mapped[str] = mapped_column(String(64))
    before_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    after_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    occurred_at: Mapped[datetime] = mapped_column(STAMP)


class SkillTag(Revocable, PgSQLBase):
    __tablename__ = "skill_tags"
    __table_args__ = (UniqueConstraint("category", "canonical_name", name="u_skill_tags_0"),)
    category: Mapped[str] = mapped_column(String(64))
    canonical_name: Mapped[str] = mapped_column(String(128))


class TagAlias(Revocable, PgSQLBase):
    __tablename__ = "tag_aliases"
    __table_args__ = (UniqueConstraint("category", "alias", name="u_tag_aliases_0"),)
    tag_id: Mapped[int] = reference("skill_tags")
    category: Mapped[str] = mapped_column(String(64))
    alias: Mapped[str] = mapped_column(String(128))


class TalentSkill(Mutable, PgSQLBase):
    __tablename__ = "talent_skills"
    __table_args__ = (
        UniqueConstraint(
            "talent_id", "tag_id", "source_type", "source_id", "source_version", name="u_talent_skills_0",
        ),
        CheckConstraint("proficiency BETWEEN 0 AND 100", name="ck_talent_skills_0"),
    )
    talent_id: Mapped[int] = reference("talent_archives")
    tag_id: Mapped[int] = reference("skill_tags")
    proficiency: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))
    original_label: Mapped[str] = mapped_column(String(255), default="", server_default="")
    source_locator: Mapped[dict[str, Any]] = mapped_column(PAYLOAD, default=dict, server_default="{}")
    submitted_by: Mapped[int] = mapped_column(KEY, default=0, server_default="0")
    review_status: Mapped[str] = mapped_column(String(64))
    source_type: Mapped[str] = mapped_column(String(64))
    source_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int] = mapped_column(Integer)


class TalentSkillReview(Record, PgSQLBase):
    __tablename__ = "talent_skill_reviews"
    skill_id: Mapped[int] = reference("talent_skills")
    reviewer_id: Mapped[int] = mapped_column(KEY)
    status: Mapped[str] = mapped_column(String(32))
    note: Mapped[str] = mapped_column(Text)
    before_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    after_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class TagGraphMapping(Mutable, PgSQLBase):
    __tablename__ = "tag_graph_mappings"
    __table_args__ = (UniqueConstraint("tag_id", "version_no", name="u_tag_graph_mapping_version"),)
    tag_id: Mapped[int] = reference("skill_tags")
    version_no: Mapped[int] = mapped_column(Integer)
    node_key: Mapped[str] = mapped_column(String(255))
    reason: Mapped[str] = mapped_column(Text)
    review_status: Mapped[str] = mapped_column(String(32), default="pending")
    submitted_by: Mapped[int] = mapped_column(KEY)
    reviewer_id: Mapped[int | None] = mapped_column(KEY)
    reviewed_at: Mapped[datetime | None] = mapped_column(STAMP)
    review_note: Mapped[str | None] = mapped_column(Text)


class PerformanceRecord(Record, PgSQLBase):
    __tablename__ = "performance_records"
    __table_args__ = (
        UniqueConstraint("talent_id", "period", "version_no", name="u_performance_records_0"),
        CheckConstraint("performance BETWEEN 0 AND 100", name="ck_performance_records_0"),
        CheckConstraint("potential BETWEEN 0 AND 100", name="ck_performance_records_1"),
    )
    talent_id: Mapped[int] = reference("talent_archives")
    period: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    performance: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    potential: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    evidence: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class ReviewSnapshot(Record, PgSQLBase):
    __tablename__ = "review_snapshots"
    __table_args__ = (
        Index("i_review_snapshots_0", "period", "department_id", "position"),
        CheckConstraint("position BETWEEN 1 AND 9", name="ck_review_snapshots_0"),
    )
    talent_id: Mapped[int] = reference("talent_archives")
    period: Mapped[str] = mapped_column(String(64))
    department_id: Mapped[int] = mapped_column(KEY)
    position: Mapped[int] = mapped_column(Integer)
    before_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    after_snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    evidence: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class OrgReviewCycle(Record, PgSQLBase):
    """Immutable per-run organization/headcount and period evidence snapshot."""

    __tablename__ = "org_review_cycles"
    __table_args__ = (UniqueConstraint("period", "version_no", name="u_org_review_cycle_version"),)
    period: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    created_by: Mapped[int] = mapped_column(KEY)
    snapshot: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    reason: Mapped[str] = mapped_column(Text)


class SuccessionCandidate(Record, PgSQLBase):
    __tablename__ = "succession_candidates"
    __table_args__ = (
        UniqueConstraint("run_key", "job_id", "talent_id", name="u_succession_candidates_0"),
        Index("i_succession_candidates_1", "run_key", "job_id", "total_score"),
        Index("i_succession_candidates_2", "talent_id", "run_key"),
        CheckConstraint("total_score BETWEEN 0 AND 100", name="ck_succession_candidates_0"),
        CheckConstraint("expected_months >= 0", name="ck_succession_candidates_1"),
    )
    run_key: Mapped[str] = mapped_column(String(128))
    job_id: Mapped[int] = mapped_column(KEY)
    talent_id: Mapped[int] = reference("talent_archives")
    tier: Mapped[str] = mapped_column(String(64))
    expected_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_score: Mapped[Decimal | None] = mapped_column(Numeric(6, 3), nullable=True)
    evidence: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class QuestionVersion(Snapshot, PgSQLBase):
    __tablename__ = "question_versions"
    __table_args__ = (
        UniqueConstraint("question_id", "version_no", name="u_question_versions_0"),
        Index("i_question_versions_1", "question_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_question_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_question_versions_1"),
    )
    question_id: Mapped[int] = reference("exam_questions")
    previous_id: Mapped[int | None] = reference("question_versions", optional=True)
    difficulty: Mapped[int] = mapped_column(Integer)
    knowledge_point: Mapped[str] = mapped_column(String(128))
    answer: Mapped[str] = mapped_column(Text)
    rubric: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)


class Paper(Revocable, PgSQLBase):
    __tablename__ = "papers"
    __table_args__ = (UniqueConstraint("code", name="u_papers_0"),)
    code: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(255))
    current_version_id: Mapped[int | None] = mapped_column(
        KEY, ForeignKey("paper_versions.id", use_alter=True, name="fk_paper_versions_current"), index=True
    )


class PaperVersion(Snapshot, PgSQLBase):
    __tablename__ = "paper_versions"
    __table_args__ = (
        UniqueConstraint("paper_id", "version_no", name="u_paper_versions_0"),
        Index("i_paper_versions_1", "paper_id", "valid_from"),
        CheckConstraint("version_no > 0", name="ck_paper_versions_0"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_paper_versions_1"),
    )
    paper_id: Mapped[int] = reference("papers")
    previous_id: Mapped[int | None] = reference("paper_versions", optional=True)


class PaperItem(Record, PgSQLBase):
    __tablename__ = "paper_items"
    __table_args__ = (
        UniqueConstraint("paper_version_id", "ordinal", name="u_paper_items_0"),
        UniqueConstraint("paper_version_id", "question_version_id", name="u_paper_items_1"),
    )
    paper_version_id: Mapped[int] = reference("paper_versions")
    ordinal: Mapped[int] = mapped_column(Integer)
    question_version_id: Mapped[int] = reference("question_versions")


class AssessmentReport(Record, PgSQLBase):
    """Append-only complete scoring evidence, including the original frozen rubric."""

    __tablename__ = "assessment_reports"
    __table_args__ = (
        UniqueConstraint("assessment_id", "report_version", name="uq_assessment_report_version"),
        CheckConstraint("report_version > 0", name="ck_assessment_report_version"),
        CheckConstraint("total_score BETWEEN 0 AND 100", name="ck_assessment_report_score"),
    )
    assessment_id: Mapped[int] = reference("assessment_tasks")
    paper_version_id: Mapped[int] = reference("paper_versions")
    report_version: Mapped[int] = mapped_column(Integer)
    total_score: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    dimension_scores: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    payload: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    reviewer_id: Mapped[int | None] = mapped_column(KEY)
    basis: Mapped[str] = mapped_column(Text)


class ScoreReview(Record, PgSQLBase):
    __tablename__ = "score_reviews"
    __table_args__ = (
        UniqueConstraint("assessment_id", "report_version", name="u_score_reviews_0"),
        CheckConstraint("original_score BETWEEN 0 AND 100", name="ck_score_reviews_0"),
        CheckConstraint("new_score BETWEEN 0 AND 100", name="ck_score_reviews_1"),
    )
    assessment_id: Mapped[int] = reference("assessment_tasks")
    report_version: Mapped[int] = mapped_column(Integer)
    original_score: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    new_score: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    basis: Mapped[str] = mapped_column(Text)
    reviewer_id: Mapped[int] = mapped_column(KEY)


class PlanStep(Mutable, PgSQLBase):
    __tablename__ = "plan_steps"
    __table_args__ = (UniqueConstraint("plan_id", "step_no", name="u_plan_steps_0"),)
    plan_id: Mapped[int] = reference("training_plans")
    step_no: Mapped[int] = mapped_column(Integer)
    course_version_id: Mapped[int] = mapped_column(KEY)
    baseline_id: Mapped[int | None] = reference("assessment_tasks", optional=True)
    retest_id: Mapped[int | None] = reference("assessment_tasks", optional=True)
    dimensions: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    differences: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)


class LearningRecord(Record, PgSQLBase):
    __tablename__ = "learning_records"
    __table_args__ = (
        UniqueConstraint("step_id", "event_key", name="u_learning_records_0"),
        Index("i_learning_records_1", "talent_id", "occurred_at"),
        CheckConstraint("quiz_score BETWEEN 0 AND 100", name="ck_learning_records_0"),
    )
    step_id: Mapped[int] = reference("plan_steps")
    event_key: Mapped[str] = mapped_column(String(128))
    talent_id: Mapped[int] = reference("talent_archives")
    event_type: Mapped[str] = mapped_column(String(64))
    quiz_score: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))
    occurred_at: Mapped[datetime] = mapped_column(STAMP)


class MessageSource(Record, PgSQLBase):
    __tablename__ = "message_sources"
    __table_args__ = (
        UniqueConstraint("message_id", "conclusion_no", "evidence_no", name="u_message_sources_0"),
        Index("i_message_sources_1", "source_type", "source_id", "source_version"),
    )
    message_id: Mapped[int] = reference("chat_messages")
    conclusion_no: Mapped[int] = mapped_column(Integer)
    evidence_no: Mapped[int] = mapped_column(Integer)
    source_type: Mapped[str] = mapped_column(String(64))
    source_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int] = mapped_column(Integer)
    locator: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    content_hash: Mapped[str] = mapped_column(CHAR(64))
    retrieval_round: Mapped[int] = mapped_column(Integer)


class MemoryItem(Revocable, PgSQLBase):
    __tablename__ = "memory_items"
    __table_args__ = (Index("i_memory_items_0", "user_id", "layer", "expires_at"),)
    user_id: Mapped[int] = mapped_column(KEY)
    session_id: Mapped[int | None] = reference("chat_sessions", optional=True)
    layer: Mapped[str] = mapped_column(String(64))
    content: Mapped[str | None] = mapped_column(Text)
    purpose: Mapped[str] = mapped_column(String(64))
    auth_epoch: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[datetime | None] = mapped_column(STAMP)
    disabled: Mapped[bool] = mapped_column(Boolean)
    corrected: Mapped[bool] = mapped_column(Boolean)
    task_id: Mapped[int | None] = mapped_column(KEY)
    checkpoint_ref: Mapped[str | None] = mapped_column(String(512))


class MemorySource(Record, PgSQLBase):
    __tablename__ = "memory_sources"
    __table_args__ = (Index("i_memory_sources_0", "source_type", "source_id", "source_version"),)
    memory_id: Mapped[int] = reference("memory_items")
    source_type: Mapped[str] = mapped_column(String(64))
    source_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int] = mapped_column(Integer)


class RelationEvidence(Record, PgSQLBase):
    __tablename__ = "relation_evidence"
    __table_args__ = (
        UniqueConstraint("relation_key", "version_no", name="u_relation_evidence_0"),
        Index("i_relation_evidence_1", "source_type", "source_id", "source_version"),
        Index("i_relation_evidence_2", "review_status", "valid_from"),
        CheckConstraint("nature IN ('verified','inferred')", name="ck_relation_evidence_0"),
        CheckConstraint("confidence BETWEEN 0 AND 1", name="ck_relation_evidence_1"),
        CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_relation_evidence_2"),
    )
    relation_key: Mapped[str] = mapped_column(CHAR(64))
    version_no: Mapped[int] = mapped_column(Integer)
    start_type: Mapped[str] = mapped_column(String(64))
    start_id: Mapped[int] = mapped_column(KEY)
    end_type: Mapped[str] = mapped_column(String(64))
    end_id: Mapped[int] = mapped_column(KEY)
    relation_type: Mapped[str] = mapped_column(String(64))
    source_type: Mapped[str] = mapped_column(String(64))
    source_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int] = mapped_column(Integer)
    nature: Mapped[str] = mapped_column(String(64))
    confidence: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    valid_from: Mapped[datetime] = mapped_column(STAMP)
    valid_to: Mapped[datetime | None] = mapped_column(STAMP)
    correction: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    review_status: Mapped[str] = mapped_column(String(64))
    review_record: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)

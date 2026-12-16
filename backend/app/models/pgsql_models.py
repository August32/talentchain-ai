"""PostgreSQL 16 海量人才与分析库（talent_analytics）8 张业务表 ORM 模型（严格对齐 04 §3.9 ~ §3.13）."""

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import PgSQLBase
from app.models.records import (
    KEY,
    PAYLOAD,
    STAMP,
    Versioned,
    reference,
)


def _pg_jsonb() -> Any:
    return JSONB().with_variant(JSON(), "sqlite")


def _pg_timestamptz() -> Any:
    return DateTime(timezone=True)


class TalentArchive(Versioned, PgSQLBase):
    """3.9 人才主档案与百级数字画像分析宽表（talent_archives）."""

    __tablename__ = "talent_archives"
    current_archive_id: Mapped[int | None] = mapped_column(
        KEY,
        ForeignKey("archive_versions.id", use_alter=True, name="fk_archive_versions_current"),
        index=True,
    )
    current_profile_id: Mapped[int | None] = mapped_column(
        KEY,
        ForeignKey("profile_versions.id", use_alter=True, name="fk_profile_versions_current"),
        index=True,
    )
    __table_args__ = (
        Index("idx_archive_assignment", "dept_id", "job_id", "person_status"),
        Index(
            "idx_ta_dept_status",
            "dept_id",
            "person_status",
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "idx_ta_edu_level",
            "highest_education",
            "talent_level",
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("idx_ta_tags_gin", "profile_tags", postgresql_using="gin"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[int | None] = mapped_column(BigInteger, unique=True, nullable=True, default=None)
    person_status: Mapped[str] = mapped_column(String(32), nullable=False, default="candidate_pool")
    dept_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None)
    dept_name: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None)
    job_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None)
    job_name: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None)
    full_name: Mapped[str] = mapped_column(String(64), nullable=False)
    gender: Mapped[str | None] = mapped_column(String(16), nullable=True, default=None)
    birth_year: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True, default=None)
    email: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None)
    highest_education: Mapped[str] = mapped_column(String(32), nullable=False, default="本科")
    school_name: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None)
    major: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None)
    work_years: Mapped[Decimal] = mapped_column(Numeric(4, 1), nullable=False, default=Decimal("0.0"))
    talent_level: Mapped[str] = mapped_column(String(16), nullable=False, default="L2")
    potential_grade: Mapped[str] = mapped_column(String(8), nullable=False, default="B")
    work_experiences: Mapped[list[dict[str, Any]]] = mapped_column(
        _pg_jsonb(), nullable=False, default=list
    )
    project_experiences: Mapped[list[dict[str, Any]]] = mapped_column(
        _pg_jsonb(), nullable=False, default=list
    )
    profile_tags: Mapped[dict[str, Any]] = mapped_column(_pg_jsonb(), nullable=False, default=dict)
    radar_scores: Mapped[dict[str, Any]] = mapped_column(_pg_jsonb(), nullable=False, default=dict)
    ai_summary: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    resume_file_path: Mapped[str | None] = mapped_column(String(512), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(_pg_timestamptz(), nullable=True, default=None)


class ExamQuestion(Versioned, PgSQLBase):
    """3.10.1 自适应测评题库表（exam_questions）."""

    __tablename__ = "exam_questions"
    current_version_id: Mapped[int | None] = mapped_column(
        KEY,
        ForeignKey("question_versions.id", use_alter=True, name="fk_question_versions_current"),
        index=True,
    )
    __table_args__ = (Index("idx_exam_q_cat_dim", "job_category", "capability_dim"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    job_category: Mapped[str] = mapped_column(String(64), nullable=False, default="tech")
    capability_dim: Mapped[str] = mapped_column(String(64), nullable=False)
    difficulty_level: Mapped[str] = mapped_column(String(16), nullable=False, default="L2")
    question_type: Mapped[str] = mapped_column(String(16), nullable=False, default="single")
    stem: Mapped[str] = mapped_column(Text, nullable=False)
    options_json: Mapped[list[str] | None] = mapped_column(_pg_jsonb(), nullable=True, default=None)
    reference_answer: Mapped[str] = mapped_column(Text, nullable=False)
    score_weight: Mapped[int] = mapped_column(Integer, nullable=False, default=10)
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )


class AssessmentTask(Versioned, PgSQLBase):
    """3.10.2 测评答卷与研判记录表（assessment_tasks）."""

    __tablename__ = "assessment_tasks"
    paper_version_id: Mapped[int | None] = reference("paper_versions", optional=True)
    deadline_at: Mapped[datetime | None] = mapped_column(STAMP)
    dispatch_key: Mapped[str] = mapped_column(String(128), default=lambda: uuid4().hex)
    __table_args__ = (
        UniqueConstraint("dispatch_key", "talent_id", name="uq_dispatch_recipient"),
        Index("idx_assess_talent_status", "talent_id", "status"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    talent_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("talent_archives.id"), nullable=False)
    job_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    paper_title: Mapped[str] = mapped_column(String(255), nullable=False)
    questions_snapshot: Mapped[list[dict[str, Any]]] = mapped_column(
        _pg_jsonb(), nullable=False, default=list
    )
    answers_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        _pg_jsonb(), nullable=True, default=None
    )
    time_limit_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    tab_switch_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_score: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True, default=None)
    dimension_scores: Mapped[dict[str, Any] | None] = mapped_column(
        _pg_jsonb(), nullable=True, default=None
    )
    ai_evaluation_report: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    suggested_level: Mapped[str | None] = mapped_column(String(16), nullable=True, default=None)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="draft")
    started_at: Mapped[datetime | None] = mapped_column(_pg_timestamptz(), nullable=True, default=None)
    assigned_at: Mapped[datetime | None] = mapped_column(_pg_timestamptz(), nullable=True, default=None)
    submitted_at: Mapped[datetime | None] = mapped_column(_pg_timestamptz(), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )


class JobMatchResult(PgSQLBase):
    """3.11 人岗双向精准匹配报告表（job_match_results）."""

    __tablename__ = "job_match_results"
    position_version_id: Mapped[int | None] = mapped_column(KEY)
    profile_version_id: Mapped[int | None] = reference("profile_versions", optional=True)
    weight_version_id: Mapped[int | None] = mapped_column(KEY)
    hard_conditions: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    evidence: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    run_key: Mapped[str] = mapped_column(String(128), default=lambda: uuid4().hex)
    __table_args__ = (
        UniqueConstraint("run_key", "job_id", "talent_id", name="uq_run_match"),
        Index("idx_run_score", "run_key", "job_id", "total_score"),
        Index("idx_run_talent", "talent_id", "run_key"),
        Index("idx_match_job_score", "job_id", "total_score"),
        Index("idx_match_talent", "talent_id", "total_score"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    job_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    job_name: Mapped[str] = mapped_column(String(128), nullable=False)
    talent_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("talent_archives.id"), nullable=False)
    vector_score: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    total_score: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    dimension_scores: Mapped[dict[str, Any]] = mapped_column(_pg_jsonb(), nullable=False, default=dict)
    explanation_json: Mapped[dict[str, Any]] = mapped_column(_pg_jsonb(), nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )


class TrainingPlan(Versioned, PgSQLBase):
    """3.12.1 个性化培训计划表（training_plans）."""

    __tablename__ = "training_plans"
    baseline_id: Mapped[int | None] = reference("assessment_tasks", optional=True)
    retest_id: Mapped[int | None] = reference("assessment_tasks", optional=True)
    comparable_dimensions: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    differences: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    __table_args__ = (Index("idx_tp_talent_status", "talent_id", "status"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    talent_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("talent_archives.id"), nullable=False)
    source_assessment_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None)
    plan_title: Mapped[str] = mapped_column(String(255), nullable=False)
    weakness_diagnosis: Mapped[list[dict[str, Any]]] = mapped_column(
        _pg_jsonb(), nullable=False, default=list
    )
    course_items_json: Mapped[list[dict[str, Any]]] = mapped_column(
        _pg_jsonb(), nullable=False, default=list
    )
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    quiz_questions_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        _pg_jsonb(), nullable=True, default=None
    )
    quiz_score: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True, default=None)
    quiz_passed: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=None)
    due_date: Mapped[datetime | None] = mapped_column(_pg_timestamptz(), nullable=True, default=None)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="draft")
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class GrowthEvent(PgSQLBase):
    """3.12.2 个人全周期成长台账表（growth_events）."""

    __tablename__ = "growth_events"
    source_type: Mapped[str | None] = mapped_column(String(64))
    source_id: Mapped[int | None] = mapped_column(KEY)
    source_version: Mapped[int | None] = mapped_column(Integer)
    __table_args__ = (Index("idx_growth_talent_time", "talent_id", "occurred_at"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    talent_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("talent_archives.id"), nullable=False)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    event_title: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    snapshot_json: Mapped[dict[str, Any] | None] = mapped_column(_pg_jsonb(), nullable=True, default=None)
    occurred_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )


class ChatSession(Versioned, PgSQLBase):
    """3.13.1 历史会话主表（chat_sessions）."""

    __tablename__ = "chat_sessions"
    page_tag: Mapped[str | None] = mapped_column(String(64))
    metric_definition: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD)
    __table_args__ = (Index("idx_chat_user_type", "user_id", "session_type", "updated_at"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    session_type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    context_meta: Mapped[dict[str, Any] | None] = mapped_column(_pg_jsonb(), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class ChatMessage(Versioned, PgSQLBase):
    """3.13.2 消息、制度出处引用与问数图表快照表（chat_messages）."""

    __tablename__ = "chat_messages"
    policy_result: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD, nullable=True)
    talent_result: Mapped[dict[str, Any] | None] = mapped_column(PAYLOAD, nullable=True)
    generation_status: Mapped[str] = mapped_column(
        String(64), default="completed", server_default="completed"
    )
    __table_args__ = (Index("idx_msg_session_time", "session_id", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    session_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False
    )
    sender_role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    citations: Mapped[list[dict[str, Any]] | None] = mapped_column(_pg_jsonb(), nullable=True, default=None)
    generated_sql: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    source_query: Mapped[dict[str, Any] | None] = mapped_column(_pg_jsonb(), nullable=True, default=None)
    chart_payload: Mapped[dict[str, Any] | None] = mapped_column(_pg_jsonb(), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(
        _pg_timestamptz(), nullable=False, server_default=func.now()
    )

"""MySQL 8.0 核心业务交易主库（talent_core）10 张表 ORM 模型（严格对齐 04 §3.1 ~ §3.8）."""

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.mysql import DATETIME as MYSQL_DATETIME
from sqlalchemy.dialects.mysql import TINYINT
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import MySQLBase


def _mysql_dt3() -> Any:
    return MYSQL_DATETIME(fsp=3).with_variant(DateTime(), "sqlite")


class Department(MySQLBase):
    """3.1 组织部门表（departments）."""

    __tablename__ = "departments"
    __table_args__ = (Index("idx_departments_parent", "parent_id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    parent_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None)
    dept_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    dept_name: Mapped[str] = mapped_column(String(128), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        _mysql_dt3(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(_mysql_dt3(), nullable=True, default=None)


class Position(MySQLBase):
    """3.2 岗位数字模型与编制主表（positions）."""

    __tablename__ = "positions"
    __table_args__ = (Index("idx_positions_dept", "dept_id", "deleted_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    dept_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("departments.id"), nullable=False)
    job_name: Mapped[str] = mapped_column(String(128), nullable=False)
    job_category: Mapped[str] = mapped_column(String(64), nullable=False, default="tech")
    target_headcount: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    min_education: Mapped[str] = mapped_column(String(32), nullable=False, default="本科")
    min_work_years: Mapped[Decimal] = mapped_column(Numeric(4, 1), nullable=False, default=Decimal("0.0"))
    jd_raw_text: Mapped[str] = mapped_column(Text, nullable=False)
    standard_radar_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    required_skills_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        _mysql_dt3(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(_mysql_dt3(), nullable=True, default=None)


class User(MySQLBase):
    """3.3 系统登录账号与 RBAC 角色表（users）."""

    __tablename__ = "users"
    __table_args__ = (Index("idx_users_role_dept", "role_code", "dept_id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(64), nullable=False)
    role_code: Mapped[str] = mapped_column(String(32), nullable=False, default="employee")
    dept_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("departments.id"), nullable=True, default=None
    )
    data_scope: Mapped[str] = mapped_column(String(16), nullable=False, default="self")
    is_active: Mapped[int] = mapped_column(
        TINYINT(1).with_variant(Integer(), "sqlite"), nullable=False, default=1
    )
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        _mysql_dt3(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(_mysql_dt3(), nullable=True, default=None)


class KBDocument(MySQLBase):
    """3.4 企业人才制度知识库文档元数据表（kb_documents）."""

    __tablename__ = "kb_documents"
    __table_args__ = (Index("idx_kb_visibility_status", "visibility_level", "index_status", "deleted_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    doc_title: Mapped[str] = mapped_column(String(255), nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    file_ext: Mapped[str] = mapped_column(String(16), nullable=False)
    visibility_level: Mapped[str] = mapped_column(String(32), nullable=False, default="public")
    chunk_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    index_status: Mapped[str] = mapped_column(String(32), nullable=False, default="indexing")
    uploaded_by: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        _mysql_dt3(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(_mysql_dt3(), nullable=True, default=None)


class TrainingCourse(MySQLBase):
    """3.5 培训课程资源库表（training_courses）."""

    __tablename__ = "training_courses"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    course_title: Mapped[str] = mapped_column(String(255), nullable=False)
    target_dimension: Mapped[str] = mapped_column(String(64), nullable=False)
    target_level: Mapped[str] = mapped_column(String(16), nullable=False, default="L2")
    content_type: Mapped[str] = mapped_column(String(16), nullable=False, default="doc")
    resource_url: Mapped[str] = mapped_column(String(512), nullable=False)
    duration_hours: Mapped[Decimal] = mapped_column(Numeric(4, 1), nullable=False, default=Decimal("1.0"))
    course_summary: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        _mysql_dt3(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(_mysql_dt3(), nullable=True, default=None)


class SkillComponent(MySQLBase):
    """3.6 可编排技能组件与 Dify 扩展注册表（skill_components）."""

    __tablename__ = "skill_components"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    skill_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    skill_name: Mapped[str] = mapped_column(String(128), nullable=False)
    provider_type: Mapped[str] = mapped_column(String(16), nullable=False, default="builtin")
    is_enabled: Mapped[int] = mapped_column(
        TINYINT(1).with_variant(Integer(), "sqlite"), nullable=False, default=1
    )
    custom_preference_rule: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    config_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True, default=None)
    call_count: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        _mysql_dt3(), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class HITLApproval(MySQLBase):
    """3.7 HR 人工介入确认待办表（hitl_approvals）."""

    __tablename__ = "hitl_approvals"
    __table_args__ = (
        Index("idx_hitl_status_created", "status", "created_at"),
        Index("idx_hitl_thread", "thread_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    approval_type: Mapped[str] = mapped_column(String(32), nullable=False)
    thread_id: Mapped[str] = mapped_column(String(128), nullable=False)
    target_talent_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    ai_reason: Mapped[str] = mapped_column(Text, nullable=False)
    draft_payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    reviewer_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id"), nullable=True, default=None
    )
    review_comment: Mapped[str | None] = mapped_column(String(512), nullable=True, default=None)
    reviewed_at: Mapped[datetime | None] = mapped_column(_mysql_dt3(), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())


class Notification(MySQLBase):
    """3.8.1 站内小铃铛通知表（notifications）."""

    __tablename__ = "notifications"
    __table_args__ = (Index("idx_notify_user_unread", "receiver_user_id", "is_read", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    receiver_user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    notify_type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    link_path: Mapped[str | None] = mapped_column(String(255), nullable=True, default=None)
    is_read: Mapped[int] = mapped_column(
        TINYINT(1).with_variant(Integer(), "sqlite"), nullable=False, default=0
    )
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())


class AuditLog(MySQLBase):
    """3.8.2 业务安全审计表（audit_logs）."""

    __tablename__ = "audit_logs"
    __table_args__ = (Index("idx_audit_created", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None)
    username: Mapped[str] = mapped_column(String(64), nullable=False)
    role_code: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None)
    detail_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True, default=None)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())


class AICallLog(MySQLBase):
    """3.8.3 AI 调用耗时与 Token 监控表（ai_call_logs）."""

    __tablename__ = "ai_call_logs"
    __table_args__ = (Index("idx_aicall_agent_created", "agent_type", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None)
    user_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None)
    agent_type: Mapped[str] = mapped_column(String(64), nullable=False)
    skill_code: Mapped[str] = mapped_column(String(64), nullable=False)
    model_name: Mapped[str] = mapped_column(String(64), nullable=False)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="success")
    error_msg: Mapped[str | None] = mapped_column(String(512), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(_mysql_dt3(), nullable=False, server_default=func.now())

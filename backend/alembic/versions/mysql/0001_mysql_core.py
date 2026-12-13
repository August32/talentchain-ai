"""初始化 MySQL 8.0 核心业务交易主库 10 张表 (对齐 04 §3 Part A).

Revision ID: 0001_mysql_core
Revises: None
"""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op

revision: str = "0001_mysql_core"
down_revision: str | None = None
branch_labels: str | tuple[str, ...] | None = ("mysql",)
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    op.create_table(
        "ai_call_logs",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("request_id", sa.String(length=64), nullable=True),
        sa.Column("user_id", sa.BigInteger(), nullable=True),
        sa.Column("agent_type", sa.String(length=64), nullable=False),
        sa.Column("skill_code", sa.String(length=64), nullable=False),
        sa.Column("model_name", sa.String(length=64), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False),
        sa.Column("completion_tokens", sa.Integer(), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("error_msg", sa.String(length=512), nullable=True),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_aicall_agent_created", "ai_call_logs", ["agent_type", "created_at"], unique=False)
    op.create_table(
        "audit_logs",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=True),
        sa.Column("username", sa.String(length=64), nullable=False),
        sa.Column("role_code", sa.String(length=32), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("resource_type", sa.String(length=64), nullable=False),
        sa.Column("resource_id", sa.String(length=64), nullable=True),
        sa.Column("detail_json", sa.JSON(), nullable=True),
        sa.Column("ip_address", sa.String(length=64), nullable=True),
        sa.Column("request_id", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_audit_created", "audit_logs", ["created_at"], unique=False)
    op.create_table(
        "departments",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("parent_id", sa.BigInteger(), nullable=True),
        sa.Column("dept_code", sa.String(length=64), nullable=False),
        sa.Column("dept_name", sa.String(length=128), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("dept_code"),
    )
    op.create_index("idx_departments_parent", "departments", ["parent_id"], unique=False)
    op.create_table(
        "kb_documents",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("doc_title", sa.String(length=255), nullable=False),
        sa.Column("file_path", sa.String(length=512), nullable=False),
        sa.Column("file_ext", sa.String(length=16), nullable=False),
        sa.Column("visibility_level", sa.String(length=32), nullable=False),
        sa.Column("chunk_count", sa.Integer(), nullable=False),
        sa.Column("index_status", sa.String(length=32), nullable=False),
        sa.Column("uploaded_by", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "idx_kb_visibility_status",
        "kb_documents",
        ["visibility_level", "index_status", "deleted_at"],
        unique=False,
    )
    op.create_table(
        "notifications",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("receiver_user_id", sa.BigInteger(), nullable=False),
        sa.Column("notify_type", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("link_path", sa.String(length=255), nullable=True),
        sa.Column(
            "is_read", mysql.TINYINT(display_width=1).with_variant(sa.Integer(), "sqlite"), nullable=False
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "idx_notify_user_unread",
        "notifications",
        ["receiver_user_id", "is_read", "created_at"],
        unique=False,
    )
    op.create_table(
        "skill_components",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("skill_code", sa.String(length=64), nullable=False),
        sa.Column("skill_name", sa.String(length=128), nullable=False),
        sa.Column("provider_type", sa.String(length=16), nullable=False),
        sa.Column(
            "is_enabled",
            mysql.TINYINT(display_width=1).with_variant(sa.Integer(), "sqlite"),
            nullable=False,
        ),
        sa.Column("custom_preference_rule", sa.Text(), nullable=True),
        sa.Column("config_json", sa.JSON(), nullable=True),
        sa.Column("call_count", sa.BigInteger(), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("skill_code"),
    )
    op.create_table(
        "training_courses",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("course_title", sa.String(length=255), nullable=False),
        sa.Column("target_dimension", sa.String(length=64), nullable=False),
        sa.Column("target_level", sa.String(length=16), nullable=False),
        sa.Column("content_type", sa.String(length=16), nullable=False),
        sa.Column("resource_url", sa.String(length=512), nullable=False),
        sa.Column("duration_hours", sa.Numeric(precision=4, scale=1), nullable=False),
        sa.Column("course_summary", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "positions",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("dept_id", sa.BigInteger(), nullable=False),
        sa.Column("job_name", sa.String(length=128), nullable=False),
        sa.Column("job_category", sa.String(length=64), nullable=False),
        sa.Column("target_headcount", sa.Integer(), nullable=False),
        sa.Column("min_education", sa.String(length=32), nullable=False),
        sa.Column("min_work_years", sa.Numeric(precision=4, scale=1), nullable=False),
        sa.Column("jd_raw_text", sa.Text(), nullable=False),
        sa.Column("standard_radar_json", sa.JSON(), nullable=False),
        sa.Column("required_skills_json", sa.JSON(), nullable=False),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"), nullable=True),
        sa.ForeignKeyConstraint(
            ["dept_id"],
            ["departments.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_positions_dept", "positions", ["dept_id", "deleted_at"], unique=False)
    op.create_table(
        "users",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("username", sa.String(length=64), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("display_name", sa.String(length=64), nullable=False),
        sa.Column("role_code", sa.String(length=32), nullable=False),
        sa.Column("dept_id", sa.BigInteger(), nullable=True),
        sa.Column("data_scope", sa.String(length=16), nullable=False),
        sa.Column(
            "is_active", mysql.TINYINT(display_width=1).with_variant(sa.Integer(), "sqlite"), nullable=False
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"), nullable=True),
        sa.ForeignKeyConstraint(
            ["dept_id"],
            ["departments.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("username"),
    )
    op.create_index("idx_users_role_dept", "users", ["role_code", "dept_id"], unique=False)
    op.create_table(
        "hitl_approvals",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("approval_type", sa.String(length=32), nullable=False),
        sa.Column("thread_id", sa.String(length=128), nullable=False),
        sa.Column("target_talent_id", sa.BigInteger(), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("ai_reason", sa.Text(), nullable=False),
        sa.Column("draft_payload", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("reviewer_id", sa.BigInteger(), nullable=True),
        sa.Column("review_comment", sa.String(length=512), nullable=True),
        sa.Column(
            "reviewed_at", mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"), nullable=True
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=3).with_variant(sa.DateTime(), "sqlite"),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["reviewer_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_hitl_status_created", "hitl_approvals", ["status", "created_at"], unique=False)
    op.create_index("idx_hitl_thread", "hitl_approvals", ["thread_id"], unique=False)


def downgrade() -> None:
    op.drop_table("hitl_approvals")
    op.drop_table("users")
    op.drop_table("positions")
    op.drop_table("training_courses")
    op.drop_table("skill_components")
    op.drop_table("notifications")
    op.drop_table("kb_documents")
    op.drop_table("departments")
    op.drop_table("audit_logs")
    op.drop_table("ai_call_logs")

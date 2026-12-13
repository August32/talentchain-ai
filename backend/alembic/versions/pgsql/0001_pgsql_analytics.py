"""初始化 PostgreSQL 16 海量人才与分析库 8 张业务表及 vanna_readonly 5 表只读授权 (对齐 04 §3 Part B).

Revision ID: 0001_pgsql_analytics
Revises: None
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0001_pgsql_analytics"
down_revision: str | None = None
branch_labels: str | tuple[str, ...] | None = ("pgsql",)
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    op.create_table(
        "chat_sessions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("session_type", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column(
            "context_meta",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "idx_chat_user_type", "chat_sessions", ["user_id", "session_type", "updated_at"], unique=False
    )
    op.create_table(
        "exam_questions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("job_category", sa.String(length=64), nullable=False),
        sa.Column("capability_dim", sa.String(length=64), nullable=False),
        sa.Column("difficulty_level", sa.String(length=16), nullable=False),
        sa.Column("question_type", sa.String(length=16), nullable=False),
        sa.Column("stem", sa.Text(), nullable=False),
        sa.Column(
            "options_json",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column("reference_answer", sa.Text(), nullable=False),
        sa.Column("score_weight", sa.Integer(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "idx_exam_q_cat_dim", "exam_questions", ["job_category", "capability_dim"], unique=False
    )
    op.create_table(
        "talent_archives",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=True),
        sa.Column("person_status", sa.String(length=32), nullable=False),
        sa.Column("dept_id", sa.BigInteger(), nullable=True),
        sa.Column("dept_name", sa.String(length=128), nullable=True),
        sa.Column("job_id", sa.BigInteger(), nullable=True),
        sa.Column("job_name", sa.String(length=128), nullable=True),
        sa.Column("full_name", sa.String(length=64), nullable=False),
        sa.Column("gender", sa.String(length=16), nullable=True),
        sa.Column("birth_year", sa.Integer(), nullable=True),
        sa.Column("phone", sa.String(length=32), nullable=True),
        sa.Column("email", sa.String(length=128), nullable=True),
        sa.Column("highest_education", sa.String(length=32), nullable=False),
        sa.Column("school_name", sa.String(length=128), nullable=True),
        sa.Column("major", sa.String(length=128), nullable=True),
        sa.Column("work_years", sa.Numeric(precision=4, scale=1), nullable=False),
        sa.Column("talent_level", sa.String(length=16), nullable=False),
        sa.Column("potential_grade", sa.String(length=8), nullable=False),
        sa.Column(
            "work_experiences",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "project_experiences",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "profile_tags",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "radar_scores",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column("ai_summary", sa.Text(), nullable=True),
        sa.Column("resume_file_path", sa.String(length=512), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id"),
    )
    op.create_index(
        "idx_ta_dept_status",
        "talent_archives",
        ["dept_id", "person_status"],
        unique=False,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "idx_ta_edu_level",
        "talent_archives",
        ["highest_education", "talent_level"],
        unique=False,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "idx_ta_tags_gin", "talent_archives", ["profile_tags"], unique=False, postgresql_using="gin"
    )
    op.create_table(
        "assessment_tasks",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("job_id", sa.BigInteger(), nullable=False),
        sa.Column("paper_title", sa.String(length=255), nullable=False),
        sa.Column(
            "questions_snapshot",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "answers_json",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column("time_limit_minutes", sa.Integer(), nullable=False),
        sa.Column("tab_switch_count", sa.Integer(), nullable=False),
        sa.Column("total_score", sa.Numeric(precision=5, scale=2), nullable=True),
        sa.Column(
            "dimension_scores",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column("ai_evaluation_report", sa.Text(), nullable=True),
        sa.Column("suggested_level", sa.String(length=16), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_assess_talent_status", "assessment_tasks", ["talent_id", "status"], unique=False)
    op.create_table(
        "chat_messages",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("session_id", sa.BigInteger(), nullable=False),
        sa.Column("sender_role", sa.String(length=16), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column(
            "citations",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column("generated_sql", sa.Text(), nullable=True),
        sa.Column(
            "chart_payload",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["session_id"], ["chat_sessions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_msg_session_time", "chat_messages", ["session_id", "created_at"], unique=False)
    op.create_table(
        "growth_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("event_title", sa.String(length=255), nullable=False),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column(
            "snapshot_json",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column(
            "occurred_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_growth_talent_time", "growth_events", ["talent_id", "occurred_at"], unique=False)
    op.create_table(
        "job_match_results",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("job_id", sa.BigInteger(), nullable=False),
        sa.Column("job_name", sa.String(length=128), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("vector_score", sa.Numeric(precision=5, scale=2), nullable=False),
        sa.Column("total_score", sa.Numeric(precision=5, scale=2), nullable=False),
        sa.Column(
            "dimension_scores",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "explanation_json",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_match_job_score", "job_match_results", ["job_id", "total_score"], unique=False)
    op.create_index("idx_match_talent", "job_match_results", ["talent_id", "total_score"], unique=False)
    op.create_table(
        "training_plans",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("source_assessment_id", sa.BigInteger(), nullable=True),
        sa.Column("plan_title", sa.String(length=255), nullable=False),
        sa.Column(
            "weakness_diagnosis",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column(
            "course_items_json",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
        ),
        sa.Column("progress_pct", sa.Integer(), nullable=False),
        sa.Column(
            "quiz_questions_json",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=True,
        ),
        sa.Column("quiz_score", sa.Numeric(precision=5, scale=2), nullable=True),
        sa.Column("quiz_passed", sa.Boolean(), nullable=True),
        sa.Column("due_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("idx_tp_talent_status", "training_plans", ["talent_id", "status"], unique=False)
    bind = op.get_bind()
    # 严格按 04 §3 Part B：仅授予 vanna_readonly 五张业务分析表的 SELECT 权限（隔离 chat_* 与 checkpoints）
    if bind.dialect.name == "postgresql":
        op.execute(
            sa.text(
                """
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vanna_readonly') THEN
                        GRANT SELECT ON TABLE
                            talent_archives,
                            assessment_tasks,
                            job_match_results,
                            training_plans,
                            growth_events
                        TO vanna_readonly;
                        REVOKE ALL ON TABLE chat_sessions, chat_messages FROM vanna_readonly;
                    END IF;
                END
                $$;
                """
            )
        )


def downgrade() -> None:
    op.drop_table("training_plans")
    op.drop_table("job_match_results")
    op.drop_table("growth_events")
    op.drop_table("chat_messages")
    op.drop_table("assessment_tasks")
    op.drop_table("talent_archives")
    op.drop_table("exam_questions")
    op.drop_table("chat_sessions")

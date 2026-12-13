"""Standard pgsql models. Frozen incremental migration from 0001_pgsql_analytics."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002_pgsql_standard"
down_revision = "0001_pgsql_analytics"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("chat_sessions", sa.Column("page_tag", sa.String(length=64), nullable=True))
    op.add_column(
        "chat_sessions",
        sa.Column(
            "metric_definition",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
    )
    op.add_column(
        "chat_sessions", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.add_column(
        "exam_questions",
        sa.Column("current_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "exam_questions", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.create_table(
        "execution_receipts",
        sa.Column("execution_key", sa.String(length=128), nullable=False),
        sa.Column("task_id", sa.BigInteger(), nullable=False),
        sa.Column("approved_version", sa.Integer(), nullable=False),
        sa.Column("input_hash", sa.CHAR(length=64), nullable=False),
        sa.Column("result_ref", sa.String(length=512), nullable=False),
        sa.Column(
            "effective_at",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("execution_key", name="u_execution_receipts_0"),
    )
    op.create_table(
        "outbox_events",
        sa.Column("event_key", sa.String(length=128), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("object_type", sa.String(length=64), nullable=False),
        sa.Column("object_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column("payload_ref", sa.String(length=512), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "next_retry_at",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_key"),
    )
    op.create_table(
        "papers",
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("current_version_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["current_version_id"], ["paper_versions.id"], name="fk_paper_versions_current", use_alter=True
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", name="u_papers_0"),
    )
    op.create_table(
        "projects",
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", name="u_projects_0"),
    )
    op.create_table(
        "relation_evidence",
        sa.Column("relation_key", sa.CHAR(length=64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("start_type", sa.String(length=64), nullable=False),
        sa.Column("start_id", sa.BigInteger(), nullable=False),
        sa.Column("end_type", sa.String(length=64), nullable=False),
        sa.Column("end_id", sa.BigInteger(), nullable=False),
        sa.Column("relation_type", sa.String(length=64), nullable=False),
        sa.Column("source_type", sa.String(length=64), nullable=False),
        sa.Column("source_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column("nature", sa.String(length=64), nullable=False),
        sa.Column("confidence", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column(
            "valid_from",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "correction",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
        sa.Column("review_status", sa.String(length=64), nullable=False),
        sa.Column(
            "review_record",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("nature IN ('verified','inferred')", name="ck_relation_evidence_0"),
        sa.CheckConstraint("confidence BETWEEN 0 AND 1", name="ck_relation_evidence_1"),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_relation_evidence_2"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("relation_key", "version_no", name="u_relation_evidence_0"),
    )
    op.create_table(
        "skill_tags",
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("canonical_name", sa.String(length=128), nullable=False),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("category", "canonical_name", name="u_skill_tags_0"),
    )
    op.add_column(
        "talent_archives",
        sa.Column("current_archive_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "talent_archives",
        sa.Column("current_profile_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "talent_archives", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.create_table(
        "archive_merges",
        sa.Column("source_id", sa.BigInteger(), nullable=False),
        sa.Column("retained_id", sa.BigInteger(), nullable=False),
        sa.Column("approval_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("source_id <> retained_id", name="ck_archive_merges_0"),
        sa.ForeignKeyConstraint(
            ["retained_id"],
            ["talent_archives.id"],
        ),
        sa.ForeignKeyConstraint(
            ["source_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("source_id", name="u_archive_merges_0"),
    )
    op.create_table(
        "archive_versions",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_archive_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_archive_versions_0"),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["archive_versions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("talent_id", "version_no", name="u_archive_versions_0"),
    )
    op.create_table(
        "career_events",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column(
            "before_snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "after_snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "certificates",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("valid_from", sa.Date(), nullable=False),
        sa.Column("expires_on", sa.Date(), nullable=True),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("expires_on IS NULL OR valid_from < expires_on", name="ck_certificates_0"),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.add_column(
        "chat_messages",
        sa.Column("generation_status", sa.String(length=64), server_default="completed", nullable=True),
    )
    op.add_column(
        "chat_messages", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.add_column("growth_events", sa.Column("source_type", sa.String(length=64), nullable=True))
    op.add_column(
        "growth_events",
        sa.Column("source_id", sa.BigInteger(), nullable=True),
    )
    op.add_column("growth_events", sa.Column("source_version", sa.Integer(), nullable=True))
    op.create_table(
        "memory_items",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("session_id", sa.BigInteger(), nullable=True),
        sa.Column("layer", sa.String(length=64), nullable=False),
        sa.Column("content", sa.Text(), nullable=True),
        sa.Column("purpose", sa.String(length=64), nullable=False),
        sa.Column("auth_epoch", sa.Integer(), nullable=False),
        sa.Column(
            "expires_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column("disabled", sa.Boolean(), nullable=False),
        sa.Column("corrected", sa.Boolean(), nullable=False),
        sa.Column("task_id", sa.BigInteger(), nullable=True),
        sa.Column("checkpoint_ref", sa.String(length=512), nullable=True),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_id"],
            ["chat_sessions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "paper_versions",
        sa.Column("paper_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_paper_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_paper_versions_0"),
        sa.ForeignKeyConstraint(
            ["paper_id"],
            ["papers.id"],
        ),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["paper_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("paper_id", "version_no", name="u_paper_versions_0"),
    )
    op.create_table(
        "performance_records",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("period", sa.String(length=64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("performance", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column("potential", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column(
            "evidence",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("performance BETWEEN 0 AND 100", name="ck_performance_records_0"),
        sa.CheckConstraint("potential BETWEEN 0 AND 100", name="ck_performance_records_1"),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("talent_id", "period", "version_no", name="u_performance_records_0"),
    )
    op.create_table(
        "profile_versions",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "evidence",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_profile_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_profile_versions_0"),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["profile_versions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("talent_id", "version_no", name="u_profile_versions_0"),
    )
    op.create_table(
        "project_members",
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("responsibility", sa.Text(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("end_date IS NULL OR start_date < end_date", name="ck_project_members_0"),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "talent_id", "start_date", name="u_project_members_0"),
    )
    op.create_table(
        "question_versions",
        sa.Column("question_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column("difficulty", sa.Integer(), nullable=False),
        sa.Column("knowledge_point", sa.String(length=128), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column(
            "rubric",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_question_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_question_versions_0"),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["question_versions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["exam_questions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("question_id", "version_no", name="u_question_versions_0"),
    )
    op.create_table(
        "review_snapshots",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("period", sa.String(length=64), nullable=False),
        sa.Column("department_id", sa.BigInteger(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "before_snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "after_snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "evidence",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("position BETWEEN 1 AND 9", name="ck_review_snapshots_0"),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "succession_candidates",
        sa.Column("run_key", sa.String(length=128), nullable=False),
        sa.Column("job_id", sa.BigInteger(), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("tier", sa.String(length=64), nullable=False),
        sa.Column("expected_months", sa.Integer(), nullable=False),
        sa.Column("total_score", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column(
            "evidence",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("expected_months >= 0", name="ck_succession_candidates_1"),
        sa.CheckConstraint("total_score BETWEEN 0 AND 100", name="ck_succession_candidates_0"),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("run_key", "job_id", "talent_id", name="u_succession_candidates_0"),
    )
    op.create_table(
        "tag_aliases",
        sa.Column("tag_id", sa.BigInteger(), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("alias", sa.String(length=128), nullable=False),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["tag_id"],
            ["skill_tags.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("category", "alias", name="u_tag_aliases_0"),
    )
    op.create_table(
        "talent_skills",
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("tag_id", sa.BigInteger(), nullable=False),
        sa.Column("proficiency", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column("review_status", sa.String(length=64), nullable=False),
        sa.Column("source_type", sa.String(length=64), nullable=False),
        sa.Column("source_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("proficiency BETWEEN 0 AND 100", name="ck_talent_skills_0"),
        sa.ForeignKeyConstraint(
            ["tag_id"],
            ["skill_tags.id"],
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("talent_id", "tag_id", "source_version", name="u_talent_skills_0"),
    )
    op.add_column(
        "assessment_tasks",
        sa.Column("paper_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "assessment_tasks",
        sa.Column(
            "deadline_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
    )
    op.add_column("assessment_tasks", sa.Column("dispatch_key", sa.String(length=128), nullable=True))
    op.add_column(
        "assessment_tasks", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.add_column(
        "job_match_results",
        sa.Column("position_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "job_match_results",
        sa.Column("profile_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "job_match_results",
        sa.Column("weight_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "job_match_results",
        sa.Column(
            "hard_conditions",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
    )
    op.add_column(
        "job_match_results",
        sa.Column(
            "evidence",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
    )
    op.add_column("job_match_results", sa.Column("run_key", sa.String(length=128), nullable=True))
    op.create_table(
        "memory_sources",
        sa.Column("memory_id", sa.BigInteger(), nullable=False),
        sa.Column("source_type", sa.String(length=64), nullable=False),
        sa.Column("source_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["memory_id"],
            ["memory_items.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "message_sources",
        sa.Column("message_id", sa.BigInteger(), nullable=False),
        sa.Column("conclusion_no", sa.Integer(), nullable=False),
        sa.Column("evidence_no", sa.Integer(), nullable=False),
        sa.Column("source_type", sa.String(length=64), nullable=False),
        sa.Column("source_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column(
            "locator",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column("retrieval_round", sa.Integer(), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            ["chat_messages.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("message_id", "conclusion_no", "evidence_no", name="u_message_sources_0"),
    )
    op.create_table(
        "paper_items",
        sa.Column("paper_version_id", sa.BigInteger(), nullable=False),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("question_version_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["paper_version_id"],
            ["paper_versions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["question_version_id"],
            ["question_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("paper_version_id", "ordinal", name="u_paper_items_0"),
        sa.UniqueConstraint("paper_version_id", "question_version_id", name="u_paper_items_1"),
    )
    op.create_table(
        "score_reviews",
        sa.Column("assessment_id", sa.BigInteger(), nullable=False),
        sa.Column("report_version", sa.Integer(), nullable=False),
        sa.Column("original_score", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column("new_score", sa.Numeric(precision=6, scale=3), nullable=False),
        sa.Column("basis", sa.Text(), nullable=False),
        sa.Column("reviewer_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("new_score BETWEEN 0 AND 100", name="ck_score_reviews_1"),
        sa.CheckConstraint("original_score BETWEEN 0 AND 100", name="ck_score_reviews_0"),
        sa.ForeignKeyConstraint(
            ["assessment_id"],
            ["assessment_tasks.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("assessment_id", "report_version", name="u_score_reviews_0"),
    )
    op.add_column(
        "training_plans",
        sa.Column("baseline_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "training_plans",
        sa.Column("retest_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "training_plans",
        sa.Column(
            "comparable_dimensions",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
    )
    op.add_column(
        "training_plans",
        sa.Column(
            "differences",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
    )
    op.add_column(
        "training_plans", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.create_table(
        "plan_steps",
        sa.Column("plan_id", sa.BigInteger(), nullable=False),
        sa.Column("step_no", sa.Integer(), nullable=False),
        sa.Column("course_version_id", sa.BigInteger(), nullable=False),
        sa.Column("baseline_id", sa.BigInteger(), nullable=True),
        sa.Column("retest_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "dimensions",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "differences",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["baseline_id"],
            ["assessment_tasks.id"],
        ),
        sa.ForeignKeyConstraint(
            ["plan_id"],
            ["training_plans.id"],
        ),
        sa.ForeignKeyConstraint(
            ["retest_id"],
            ["assessment_tasks.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("plan_id", "step_no", name="u_plan_steps_0"),
    )
    op.create_table(
        "learning_records",
        sa.Column("step_id", sa.BigInteger(), nullable=False),
        sa.Column("event_key", sa.String(length=128), nullable=False),
        sa.Column("talent_id", sa.BigInteger(), nullable=False),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("quiz_score", sa.Numeric(precision=6, scale=3), nullable=True),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            sa.Identity(always=False),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("quiz_score BETWEEN 0 AND 100", name="ck_learning_records_0"),
        sa.ForeignKeyConstraint(
            ["step_id"],
            ["plan_steps.id"],
        ),
        sa.ForeignKeyConstraint(
            ["talent_id"],
            ["talent_archives.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("step_id", "event_key", name="u_learning_records_0"),
    )
    _backfill(op.get_bind())
    op.alter_column(
        "chat_sessions",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.alter_column(
        "exam_questions",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index(
        op.f("ix_exam_questions_current_version_id"), "exam_questions", ["current_version_id"], unique=False
    )
    op.create_index("i_execution_receipts_1", "execution_receipts", ["task_id"], unique=False)
    op.create_index("i_outbox_events_0", "outbox_events", ["status", "next_retry_at"], unique=False)
    op.create_index(op.f("ix_papers_current_version_id"), "papers", ["current_version_id"], unique=False)
    op.create_index(
        "i_relation_evidence_1",
        "relation_evidence",
        ["source_type", "source_id", "source_version"],
        unique=False,
    )
    op.create_index(
        "i_relation_evidence_2", "relation_evidence", ["review_status", "valid_from"], unique=False
    )
    op.alter_column(
        "talent_archives",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index(
        "idx_archive_assignment", "talent_archives", ["dept_id", "job_id", "person_status"], unique=False
    )
    op.create_index(
        op.f("ix_talent_archives_current_archive_id"),
        "talent_archives",
        ["current_archive_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_talent_archives_current_profile_id"),
        "talent_archives",
        ["current_profile_id"],
        unique=False,
    )
    op.create_index(op.f("ix_archive_merges_retained_id"), "archive_merges", ["retained_id"], unique=False)
    op.create_index(op.f("ix_archive_merges_source_id"), "archive_merges", ["source_id"], unique=False)
    op.create_index("i_archive_versions_1", "archive_versions", ["talent_id", "valid_from"], unique=False)
    op.create_index(
        op.f("ix_archive_versions_previous_id"), "archive_versions", ["previous_id"], unique=False
    )
    op.create_index(op.f("ix_archive_versions_talent_id"), "archive_versions", ["talent_id"], unique=False)
    op.create_index("i_career_events_0", "career_events", ["talent_id", "occurred_at"], unique=False)
    op.create_index(op.f("ix_career_events_talent_id"), "career_events", ["talent_id"], unique=False)
    op.create_index("i_certificates_0", "certificates", ["expires_on"], unique=False)
    op.create_index(op.f("ix_certificates_talent_id"), "certificates", ["talent_id"], unique=False)
    op.alter_column(
        "chat_messages",
        "generation_status",
        existing_type=sa.String(length=64),
        nullable=False,
        existing_server_default="completed",
    )
    op.alter_column(
        "chat_messages",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index("i_memory_items_0", "memory_items", ["user_id", "layer", "expires_at"], unique=False)
    op.create_index(op.f("ix_memory_items_session_id"), "memory_items", ["session_id"], unique=False)
    op.create_index("i_paper_versions_1", "paper_versions", ["paper_id", "valid_from"], unique=False)
    op.create_index(op.f("ix_paper_versions_paper_id"), "paper_versions", ["paper_id"], unique=False)
    op.create_index(op.f("ix_paper_versions_previous_id"), "paper_versions", ["previous_id"], unique=False)
    op.create_index(
        op.f("ix_performance_records_talent_id"), "performance_records", ["talent_id"], unique=False
    )
    op.create_index("i_profile_versions_1", "profile_versions", ["talent_id", "valid_from"], unique=False)
    op.create_index(
        op.f("ix_profile_versions_previous_id"), "profile_versions", ["previous_id"], unique=False
    )
    op.create_index(op.f("ix_profile_versions_talent_id"), "profile_versions", ["talent_id"], unique=False)
    op.create_index(op.f("ix_project_members_project_id"), "project_members", ["project_id"], unique=False)
    op.create_index(op.f("ix_project_members_talent_id"), "project_members", ["talent_id"], unique=False)
    op.create_index(
        "i_question_versions_1", "question_versions", ["question_id", "valid_from"], unique=False
    )
    op.create_index(
        op.f("ix_question_versions_previous_id"), "question_versions", ["previous_id"], unique=False
    )
    op.create_index(
        op.f("ix_question_versions_question_id"), "question_versions", ["question_id"], unique=False
    )
    op.create_index(
        "i_review_snapshots_0", "review_snapshots", ["period", "department_id", "position"], unique=False
    )
    op.create_index(op.f("ix_review_snapshots_talent_id"), "review_snapshots", ["talent_id"], unique=False)
    op.create_index(
        "i_succession_candidates_1",
        "succession_candidates",
        ["run_key", "job_id", "total_score"],
        unique=False,
    )
    op.create_index(
        "i_succession_candidates_2", "succession_candidates", ["talent_id", "run_key"], unique=False
    )
    op.create_index(
        op.f("ix_succession_candidates_talent_id"), "succession_candidates", ["talent_id"], unique=False
    )
    op.create_index(op.f("ix_tag_aliases_tag_id"), "tag_aliases", ["tag_id"], unique=False)
    op.create_index(op.f("ix_talent_skills_tag_id"), "talent_skills", ["tag_id"], unique=False)
    op.create_index(op.f("ix_talent_skills_talent_id"), "talent_skills", ["talent_id"], unique=False)
    op.alter_column("assessment_tasks", "dispatch_key", existing_type=sa.String(length=128), nullable=False)
    op.alter_column(
        "assessment_tasks",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_unique_constraint("uq_dispatch_recipient", "assessment_tasks", ["dispatch_key", "talent_id"])
    op.create_index(
        op.f("ix_assessment_tasks_paper_version_id"), "assessment_tasks", ["paper_version_id"], unique=False
    )
    op.alter_column("job_match_results", "run_key", existing_type=sa.String(length=128), nullable=False)
    op.create_unique_constraint("uq_run_match", "job_match_results", ["run_key", "job_id", "talent_id"])
    op.create_index(
        "idx_run_score", "job_match_results", ["run_key", "job_id", "total_score"], unique=False
    )
    op.create_index("idx_run_talent", "job_match_results", ["talent_id", "run_key"], unique=False)
    op.create_index(
        op.f("ix_job_match_results_profile_version_id"),
        "job_match_results",
        ["profile_version_id"],
        unique=False,
    )
    op.create_index(
        "i_memory_sources_0", "memory_sources", ["source_type", "source_id", "source_version"], unique=False
    )
    op.create_index(op.f("ix_memory_sources_memory_id"), "memory_sources", ["memory_id"], unique=False)
    op.create_index(
        "i_message_sources_1",
        "message_sources",
        ["source_type", "source_id", "source_version"],
        unique=False,
    )
    op.create_index(op.f("ix_message_sources_message_id"), "message_sources", ["message_id"], unique=False)
    op.create_index(
        op.f("ix_paper_items_paper_version_id"), "paper_items", ["paper_version_id"], unique=False
    )
    op.create_index(
        op.f("ix_paper_items_question_version_id"), "paper_items", ["question_version_id"], unique=False
    )
    op.create_index(
        op.f("ix_score_reviews_assessment_id"), "score_reviews", ["assessment_id"], unique=False
    )
    op.alter_column(
        "training_plans",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index(op.f("ix_training_plans_baseline_id"), "training_plans", ["baseline_id"], unique=False)
    op.create_index(op.f("ix_training_plans_retest_id"), "training_plans", ["retest_id"], unique=False)
    op.create_index(op.f("ix_plan_steps_baseline_id"), "plan_steps", ["baseline_id"], unique=False)
    op.create_index(op.f("ix_plan_steps_plan_id"), "plan_steps", ["plan_id"], unique=False)
    op.create_index(op.f("ix_plan_steps_retest_id"), "plan_steps", ["retest_id"], unique=False)
    op.create_index("i_learning_records_1", "learning_records", ["talent_id", "occurred_at"], unique=False)
    op.create_index(op.f("ix_learning_records_step_id"), "learning_records", ["step_id"], unique=False)
    op.create_index(op.f("ix_learning_records_talent_id"), "learning_records", ["talent_id"], unique=False)
    op.create_foreign_key(
        "fk_question_versions_current",
        "exam_questions",
        "question_versions",
        ["current_version_id"],
        ["id"],
    )
    op.create_foreign_key(
        "fk_paper_versions_current", "papers", "paper_versions", ["current_version_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_archive_versions_current", "talent_archives", "archive_versions", ["current_archive_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_profile_versions_current", "talent_archives", "profile_versions", ["current_profile_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_assessment_tasks_paper_version_id",
        "assessment_tasks",
        "paper_versions",
        ["paper_version_id"],
        ["id"],
    )
    op.create_foreign_key(
        "fk_job_match_results_profile_version_id",
        "job_match_results",
        "profile_versions",
        ["profile_version_id"],
        ["id"],
    )
    op.create_foreign_key(
        "fk_training_plans_baseline_id", "training_plans", "assessment_tasks", ["baseline_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_training_plans_retest_id", "training_plans", "assessment_tasks", ["retest_id"], ["id"]
    )


def downgrade():
    raise RuntimeError("Restore a verified isolated backup instead of deleting Standard history.")


def _backfill(bind):
    for name, key in (("assessment_tasks", "dispatch_key"), ("job_match_results", "run_key")):
        table = sa.table(name, sa.column("id"), sa.column(key))
        bind.execute(table.update().values({key: sa.func.concat("legacy:", table.c.id)}))
    # The reader gets aggregate inputs only, never answers, contact details or checkpoints.
    op.execute(
        sa.DDL(
            "GRANT SELECT (id,"
            "person_status,"
            "dept_id,"
            "dept_name,"
            "job_id,"
            "job_name,"
            "birth_year,"
            "highest_education,"
            "work_years,"
            "talent_level,"
            "potential_grade,"
            "deleted_at)"
            " ON talent_archives TO std_reader"
        )
    )
    op.execute(
        sa.DDL(
            "GRANT SELECT (id,"
            "talent_id,"
            "job_id,"
            "total_score,"
            "status,"
            "created_at)"
            " ON assessment_tasks TO std_reader"
        )
    )
    op.execute(
        sa.DDL(
            "GRANT SELECT (id,talent_id,job_id,total_score,created_at) ON job_match_results TO std_reader"
        )
    )
    op.execute(
        sa.DDL("GRANT SELECT (id,talent_id,progress_pct,status,created_at) ON training_plans TO std_reader")
    )
    op.execute(sa.DDL("GRANT SELECT (id,talent_id,event_type,occurred_at) ON growth_events TO std_reader"))

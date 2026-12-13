"""Standard mysql models. Frozen incremental migration from 0001_mysql_core."""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op

revision = "0002_mysql_standard"
down_revision = "0001_mysql_core"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "approval_templates",
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column(
            "nodes",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", "version_no", name="u_approval_templates_0"),
    )
    op.add_column("audit_logs", sa.Column("purpose", sa.String(length=64), nullable=True))
    op.add_column("audit_logs", sa.Column("access_decision", sa.String(length=64), nullable=True))
    op.add_column(
        "audit_logs",
        sa.Column(
            "masked_diff",
            sa.JSON(),
            nullable=True,
        ),
    )
    op.create_table(
        "backup_manifests",
        sa.Column("backup_key", sa.String(length=128), nullable=False),
        sa.Column(
            "snapshots",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "watermarks",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "checkpoints",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "pending_tasks",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "model_versions",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "template_versions",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "workflow_versions",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "files",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "index_sources",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("checksum", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "expires_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("backup_key", name="u_backup_manifests_0"),
    )
    op.create_table(
        "consumed_events",
        sa.Column("consumer", sa.String(length=64), nullable=False),
        sa.Column("event_key", sa.String(length=128), nullable=False),
        sa.Column(
            "processed_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("consumer", "event_key", name="u_consumed_events_0"),
    )
    op.add_column("departments", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True))
    op.create_table(
        "file_objects",
        sa.Column("backend", sa.String(length=64), nullable=False),
        sa.Column("object_key", sa.String(length=512), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("checksum", sa.CHAR(length=64), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("size_bytes >= 0", name="ck_file_objects_0"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("backend", "object_key", name="u_file_objects_0"),
    )
    op.add_column(
        "kb_documents",
        sa.Column("current_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column("kb_documents", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True))
    op.create_table(
        "model_routes",
        sa.Column("scenario", sa.String(length=64), nullable=False),
        sa.Column("data_class", sa.String(length=64), nullable=False),
        sa.Column("capability", sa.String(length=64), nullable=False),
        sa.Column("endpoint_ref", sa.String(length=128), nullable=False),
        sa.Column("model_name", sa.String(length=128), nullable=False),
        sa.Column("priority", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.add_column(
        "notifications",
        sa.Column(
            "read_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
    )
    op.add_column("notifications", sa.Column("target_type", sa.String(length=64), nullable=True))
    op.add_column(
        "notifications",
        sa.Column("target_id", sa.BigInteger(), nullable=True),
    )
    op.add_column("notifications", sa.Column("event_key", sa.String(length=128), nullable=True))
    op.add_column(
        "notifications", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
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
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_key"),
    )
    op.create_table(
        "prompt_versions",
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("template_hash", sa.CHAR(length=64), nullable=False),
        sa.Column("preference_slot", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", "version_no", name="u_prompt_versions_0"),
    )
    op.create_table(
        "quality_issues",
        sa.Column("rule_code", sa.String(length=64), nullable=False),
        sa.Column("object_type", sa.String(length=64), nullable=False),
        sa.Column("object_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column("issue", sa.Text(), nullable=False),
        sa.Column(
            "repair_draft",
            sa.JSON(),
            nullable=True,
        ),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "rule_code", "object_type", "object_id", "source_version", name="u_quality_issues_0"
        ),
    )
    op.create_table(
        "roles",
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("is_preset", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", name="u_roles_0"),
    )
    op.create_table(
        "simulation_runs",
        sa.Column("seed", sa.BigInteger(), nullable=False),
        sa.Column("generator_version", sa.String(length=64), nullable=False),
        sa.Column("dictionary_version", sa.String(length=64), nullable=False),
        sa.Column("base_date", sa.Date(), nullable=False),
        sa.Column(
            "scale",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "virtual_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column("cursor_no", sa.BigInteger(), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.add_column(
        "skill_components", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.create_table(
        "sync_states",
        sa.Column("target", sa.String(length=64), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("object_type", sa.String(length=64), nullable=False),
        sa.Column("object_id", sa.BigInteger(), nullable=False),
        sa.Column("source_version", sa.Integer(), nullable=False),
        sa.Column("watermark", sa.String(length=128), nullable=False),
        sa.Column("failures", sa.Integer(), nullable=False),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("target", "generation", "object_type", "object_id", name="u_sync_states_0"),
    )
    op.add_column(
        "training_courses", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.create_table(
        "workflow_versions",
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("workflow_ref", sa.String(length=128), nullable=False),
        sa.Column("test_status", sa.String(length=64), nullable=False),
        sa.Column("publish_status", sa.String(length=64), nullable=False),
        sa.Column(
            "snapshot",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code", "version_no", name="u_workflow_versions_0"),
    )
    op.create_table(
        "course_versions",
        sa.Column("course_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_course_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_course_versions_0"),
        sa.ForeignKeyConstraint(
            ["course_id"],
            ["training_courses.id"],
        ),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["course_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("course_id", "version_no", name="u_course_versions_0"),
    )
    op.create_table(
        "mask_rules",
        sa.Column("role_id", sa.BigInteger(), nullable=False),
        sa.Column("entity", sa.String(length=64), nullable=False),
        sa.Column("field_name", sa.String(length=64), nullable=False),
        sa.Column("scenario", sa.String(length=64), nullable=False),
        sa.Column("method", sa.String(length=64), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["role_id"],
            ["roles.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("role_id", "entity", "field_name", "scenario", name="u_mask_rules_0"),
    )
    op.create_table(
        "policy_versions",
        sa.Column("document_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column("file_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "scope",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("visibility", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "repealed_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column("replaces_id", sa.BigInteger(), nullable=True),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_policy_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_policy_versions_0"),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["kb_documents.id"],
        ),
        sa.ForeignKeyConstraint(
            ["file_id"],
            ["file_objects.id"],
        ),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["policy_versions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["replaces_id"],
            ["policy_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("document_id", "version_no", name="u_policy_versions_0"),
    )
    op.add_column(
        "positions",
        sa.Column("current_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "positions",
        sa.Column("current_weight_id", sa.BigInteger(), nullable=True),
    )
    op.add_column("positions", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True))
    op.create_table(
        "role_rules",
        sa.Column("role_id", sa.BigInteger(), nullable=False),
        sa.Column("resource", sa.String(length=64), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("effect", sa.String(length=64), nullable=False),
        sa.Column("scope_type", sa.String(length=64), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("effect IN ('allow','deny')", name="ck_role_rules_0"),
        sa.CheckConstraint(
            "scope_type IN ('self','dept','dept_tree','selected_depts','project','all')",
            name="ck_role_rules_1",
        ),
        sa.ForeignKeyConstraint(
            ["role_id"],
            ["roles.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.add_column("users", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True))
    op.create_table(
        "access_grants",
        sa.Column("applicant_id", sa.BigInteger(), nullable=False),
        sa.Column("approver_id", sa.BigInteger(), nullable=True),
        sa.Column("purpose", sa.Text(), nullable=False),
        sa.Column(
            "scope_snapshot",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "starts_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column(
            "expires_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "revoked_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("status <> 'approved' OR approver_id IS NOT NULL", name="ck_access_grants_2"),
        sa.CheckConstraint("applicant_id <> approver_id", name="ck_access_grants_0"),
        sa.CheckConstraint("starts_at < expires_at", name="ck_access_grants_1"),
        sa.ForeignKeyConstraint(
            ["applicant_id"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["approver_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "auth_epochs",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("epoch", sa.Integer(), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("epoch > 0", name="ck_auth_epochs_0"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", name="u_auth_epochs_0"),
    )
    op.create_table(
        "budget_batches",
        sa.Column("approver_id", sa.BigInteger(), nullable=False),
        sa.Column("unit_price", sa.Numeric(precision=18, scale=6), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("budget", sa.Numeric(precision=18, scale=6), nullable=False),
        sa.Column("reserved", sa.Numeric(precision=18, scale=6), nullable=False),
        sa.Column("spent", sa.Numeric(precision=18, scale=6), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("reserved + spent <= budget", name="ck_budget_batches_1"),
        sa.CheckConstraint("unit_price >= 0 AND reserved >= 0 AND spent >= 0", name="ck_budget_batches_0"),
        sa.ForeignKeyConstraint(
            ["approver_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.add_column(
        "training_courses",
        sa.Column("current_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "hitl_approvals",
        sa.Column("template_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "hitl_approvals",
        sa.Column("initiator_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "hitl_approvals",
        sa.Column(
            "before_snapshot",
            sa.JSON(),
            nullable=True,
        ),
    )
    op.add_column(
        "hitl_approvals",
        sa.Column(
            "after_snapshot",
            sa.JSON(),
            nullable=True,
        ),
    )
    op.add_column(
        "hitl_approvals",
        sa.Column(
            "evidence_refs",
            sa.JSON(),
            nullable=True,
        ),
    )
    op.add_column(
        "hitl_approvals", sa.Column("draft_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.add_column(
        "hitl_approvals", sa.Column("row_version", sa.Integer(), server_default="1", nullable=True)
    )
    op.create_table(
        "policy_chunks",
        sa.Column("policy_version_id", sa.BigInteger(), nullable=False),
        sa.Column("parent_id", sa.BigInteger(), nullable=True),
        sa.Column("depth", sa.Integer(), nullable=False),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("title_path", sa.Text(), nullable=False),
        sa.Column("clause", sa.Text(), nullable=False),
        sa.Column(
            "locator",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column("rule_version", sa.Integer(), nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["parent_id", "policy_version_id"],
            ["policy_chunks.id", "policy_chunks.policy_version_id"],
            name="fk_chunk_parent_version",
        ),
        sa.ForeignKeyConstraint(
            ["policy_version_id"],
            ["policy_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id", "policy_version_id", name="u_policy_chunks_2"),
        sa.UniqueConstraint(
            "policy_version_id", "rule_version", "depth", "ordinal", name="u_policy_chunks_0"
        ),
    )
    op.create_table(
        "position_versions",
        sa.Column("position_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column("headcount", sa.Integer(), nullable=False),
        sa.Column(
            "requirements",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "capability_template",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_position_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_position_versions_0"),
        sa.ForeignKeyConstraint(
            ["position_id"],
            ["positions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["position_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("position_id", "version_no", name="u_position_versions_0"),
    )
    op.create_table(
        "rule_targets",
        sa.Column("rule_id", sa.BigInteger(), nullable=False),
        sa.Column("object_type", sa.String(length=64), nullable=False),
        sa.Column("object_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["rule_id"],
            ["role_rules.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("rule_id", "object_type", "object_id", name="u_rule_targets_0"),
    )
    op.create_table(
        "user_roles",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("role_id", sa.BigInteger(), nullable=False),
        sa.Column("scope_type", sa.String(length=64), nullable=False),
        sa.Column(
            "deleted_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["role_id"],
            ["roles.id"],
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "role_id", name="u_user_roles_0"),
    )
    op.create_table(
        "weight_versions",
        sa.Column("position_id", sa.BigInteger(), nullable=False),
        sa.Column("previous_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "weights",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("operator_id", sa.BigInteger(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column(
            "changes",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column(
            "snapshot",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("content_hash", sa.CHAR(length=64), nullable=False),
        sa.Column(
            "valid_from",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column(
            "valid_to",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("valid_to IS NULL OR valid_from < valid_to", name="ck_weight_versions_1"),
        sa.CheckConstraint("version_no > 0", name="ck_weight_versions_0"),
        sa.ForeignKeyConstraint(
            ["position_id"],
            ["positions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["weight_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("position_id", "version_no", name="u_weight_versions_0"),
    )
    op.create_table(
        "approval_steps",
        sa.Column("approval_id", sa.BigInteger(), nullable=False),
        sa.Column("draft_version", sa.Integer(), nullable=False),
        sa.Column("step_no", sa.Integer(), nullable=False),
        sa.Column("approver_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column("decision", sa.String(length=64), nullable=True),
        sa.Column(
            "decided_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column(
            "expires_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["approval_id"],
            ["hitl_approvals.id"],
        ),
        sa.ForeignKeyConstraint(
            ["approver_id"],
            ["users.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "approval_id", "draft_version", "step_no", "approver_id", name="u_approval_steps_0"
        ),
    )
    op.create_table(
        "simulation_events",
        sa.Column("run_id", sa.BigInteger(), nullable=False),
        sa.Column("event_no", sa.BigInteger(), nullable=False),
        sa.Column(
            "scheduled_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
        ),
        sa.Column("business_key", sa.String(length=128), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("approval_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "result",
            sa.JSON(),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["approval_id"],
            ["hitl_approvals.id"],
        ),
        sa.ForeignKeyConstraint(
            ["run_id"],
            ["simulation_runs.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("run_id", "event_no", name="u_simulation_events_0"),
    )
    op.create_table(
        "tasks",
        sa.Column("task_key", sa.String(length=128), nullable=False),
        sa.Column("task_type", sa.String(length=64), nullable=False),
        sa.Column("actor_id", sa.BigInteger(), nullable=False),
        sa.Column("approval_id", sa.BigInteger(), nullable=True),
        sa.Column("auth_epoch", sa.Integer(), nullable=False),
        sa.Column(
            "plan",
            sa.JSON(),
            nullable=False,
        ),
        sa.Column("stage", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=64), nullable=False),
        sa.Column("progress", sa.Integer(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("lease_holder", sa.String(length=128), nullable=True),
        sa.Column("lease_no", sa.Integer(), nullable=False),
        sa.Column(
            "expires_at",
            mysql.DATETIME(fsp=6),
            nullable=True,
        ),
        sa.Column("checkpoint_ref", sa.String(length=512), nullable=True),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.Column("row_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('queued','running','waiting_approval','paused',"
            "'retrying','succeeded','failed','cancelled')",
            name="ck_tasks_2",
        ),
        sa.CheckConstraint("attempts >= 0 AND lease_no >= 0", name="ck_tasks_1"),
        sa.CheckConstraint("progress BETWEEN 0 AND 100", name="ck_tasks_0"),
        sa.ForeignKeyConstraint(
            ["actor_id"],
            ["users.id"],
        ),
        sa.ForeignKeyConstraint(
            ["approval_id"],
            ["hitl_approvals.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_key", name="u_tasks_0"),
    )
    op.add_column(
        "ai_call_logs",
        sa.Column("task_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "ai_call_logs",
        sa.Column("prompt_version_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "ai_call_logs",
        sa.Column("batch_id", sa.BigInteger(), nullable=True),
    )
    op.create_table(
        "call_steps",
        sa.Column("call_id", sa.BigInteger(), nullable=False),
        sa.Column("trace_key", sa.String(length=64), nullable=False),
        sa.Column("step_no", sa.Integer(), nullable=False),
        sa.Column("attempt_no", sa.Integer(), nullable=False),
        sa.Column("call_key", sa.String(length=128), nullable=False),
        sa.Column("model_name", sa.String(length=128), nullable=False),
        sa.Column("prompt_version_id", sa.BigInteger(), nullable=True),
        sa.Column("tool", sa.String(length=64), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("cost", sa.Numeric(precision=18, scale=6), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("retrieval_score", sa.Numeric(precision=6, scale=3), nullable=True),
        sa.Column("refusal", sa.Text(), nullable=True),
        sa.Column("error_reason", sa.Text(), nullable=True),
        sa.Column("batch_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
            nullable=False,
        ),
        sa.CheckConstraint("cost >= 0", name="ck_call_steps_1"),
        sa.CheckConstraint("retrieval_score BETWEEN 0 AND 1", name="ck_call_steps_0"),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["budget_batches.id"],
        ),
        sa.ForeignKeyConstraint(
            ["call_id"],
            ["ai_call_logs.id"],
        ),
        sa.ForeignKeyConstraint(
            ["prompt_version_id"],
            ["prompt_versions.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("call_key", name="u_call_steps_1"),
        sa.UniqueConstraint("trace_key", "step_no", "attempt_no", name="u_call_steps_0"),
    )
    _backfill(op.get_bind())
    op.create_index("idx_audit_actor", "audit_logs", ["user_id", "created_at"], unique=False)
    op.create_index("idx_audit_trace", "audit_logs", ["request_id"], unique=False)
    op.alter_column(
        "departments",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.alter_column(
        "kb_documents",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index(
        op.f("ix_kb_documents_current_version_id"), "kb_documents", ["current_version_id"], unique=False
    )
    op.create_index(
        "i_model_routes_0", "model_routes", ["scenario", "data_class", "status", "priority"], unique=False
    )
    op.alter_column("notifications", "event_key", existing_type=sa.String(length=128), nullable=False)
    op.alter_column(
        "notifications",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_unique_constraint(
        "uq_notify_event", "notifications", ["receiver_user_id", "event_key", "notify_type"]
    )
    op.create_index(
        "idx_notify_read", "notifications", ["receiver_user_id", "read_at", "created_at"], unique=False
    )
    op.create_index("i_outbox_events_0", "outbox_events", ["status", "next_retry_at"], unique=False)
    op.create_index("i_quality_issues_1", "quality_issues", ["status", "updated_at"], unique=False)
    op.alter_column(
        "skill_components",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index("i_sync_states_1", "sync_states", ["status", "updated_at"], unique=False)
    op.alter_column(
        "training_courses",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_index("i_course_versions_1", "course_versions", ["course_id", "valid_from"], unique=False)
    op.create_index(op.f("ix_course_versions_course_id"), "course_versions", ["course_id"], unique=False)
    op.create_index(
        op.f("ix_course_versions_previous_id"), "course_versions", ["previous_id"], unique=False
    )
    op.create_index(op.f("ix_mask_rules_role_id"), "mask_rules", ["role_id"], unique=False)
    op.create_index("i_policy_versions_1", "policy_versions", ["document_id", "valid_from"], unique=False)
    op.create_index(
        "i_policy_versions_2", "policy_versions", ["document_id", "status", "valid_from"], unique=False
    )
    op.create_index(
        op.f("ix_policy_versions_document_id"), "policy_versions", ["document_id"], unique=False
    )
    op.create_index(op.f("ix_policy_versions_file_id"), "policy_versions", ["file_id"], unique=False)
    op.create_index(
        op.f("ix_policy_versions_previous_id"), "policy_versions", ["previous_id"], unique=False
    )
    op.create_index(
        op.f("ix_policy_versions_replaces_id"), "policy_versions", ["replaces_id"], unique=False
    )
    op.alter_column(
        "positions", "row_version", existing_type=sa.Integer(), nullable=False, existing_server_default="1"
    )
    op.create_index(
        op.f("ix_positions_current_version_id"), "positions", ["current_version_id"], unique=False
    )
    op.create_index(
        op.f("ix_positions_current_weight_id"), "positions", ["current_weight_id"], unique=False
    )
    op.create_index("i_role_rules_0", "role_rules", ["role_id", "resource", "action"], unique=False)
    op.create_index(op.f("ix_role_rules_role_id"), "role_rules", ["role_id"], unique=False)
    op.alter_column(
        "users", "row_version", existing_type=sa.Integer(), nullable=False, existing_server_default="1"
    )
    op.create_index(
        "i_access_grants_0", "access_grants", ["applicant_id", "status", "expires_at"], unique=False
    )
    op.create_index(op.f("ix_access_grants_applicant_id"), "access_grants", ["applicant_id"], unique=False)
    op.create_index(op.f("ix_access_grants_approver_id"), "access_grants", ["approver_id"], unique=False)
    op.create_index(op.f("ix_auth_epochs_user_id"), "auth_epochs", ["user_id"], unique=False)
    op.create_index(op.f("ix_budget_batches_approver_id"), "budget_batches", ["approver_id"], unique=False)
    op.alter_column(
        "hitl_approvals",
        "draft_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.alter_column(
        "hitl_approvals",
        "row_version",
        existing_type=sa.Integer(),
        nullable=False,
        existing_server_default="1",
    )
    op.create_unique_constraint(
        "uq_approval_draft",
        "hitl_approvals",
        ["thread_id", "approval_type", "target_talent_id", "draft_version"],
    )
    op.create_index(
        op.f("ix_training_courses_current_version_id"),
        "training_courses",
        ["current_version_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_hitl_approvals_initiator_id"), "hitl_approvals", ["initiator_id"], unique=False
    )
    op.create_index(op.f("ix_hitl_approvals_template_id"), "hitl_approvals", ["template_id"], unique=False)
    op.create_index("i_policy_chunks_3", "policy_chunks", ["parent_id", "policy_version_id"], unique=False)
    op.create_index(
        op.f("ix_policy_chunks_policy_version_id"), "policy_chunks", ["policy_version_id"], unique=False
    )
    op.create_index(
        "i_position_versions_1", "position_versions", ["position_id", "valid_from"], unique=False
    )
    op.create_index(
        op.f("ix_position_versions_position_id"), "position_versions", ["position_id"], unique=False
    )
    op.create_index(
        op.f("ix_position_versions_previous_id"), "position_versions", ["previous_id"], unique=False
    )
    op.create_index(op.f("ix_rule_targets_rule_id"), "rule_targets", ["rule_id"], unique=False)
    op.create_index("i_user_roles_1", "user_roles", ["role_id", "user_id"], unique=False)
    op.create_index(op.f("ix_user_roles_role_id"), "user_roles", ["role_id"], unique=False)
    op.create_index(op.f("ix_user_roles_user_id"), "user_roles", ["user_id"], unique=False)
    op.create_index("i_weight_versions_1", "weight_versions", ["position_id", "valid_from"], unique=False)
    op.create_index(
        op.f("ix_weight_versions_position_id"), "weight_versions", ["position_id"], unique=False
    )
    op.create_index(
        op.f("ix_weight_versions_previous_id"), "weight_versions", ["previous_id"], unique=False
    )
    op.create_index(
        "i_approval_steps_1", "approval_steps", ["approver_id", "status", "expires_at"], unique=False
    )
    op.create_index(op.f("ix_approval_steps_approval_id"), "approval_steps", ["approval_id"], unique=False)
    op.create_index(op.f("ix_approval_steps_approver_id"), "approval_steps", ["approver_id"], unique=False)
    op.create_index(
        op.f("ix_simulation_events_approval_id"), "simulation_events", ["approval_id"], unique=False
    )
    op.create_index(op.f("ix_simulation_events_run_id"), "simulation_events", ["run_id"], unique=False)
    op.create_index("i_tasks_1", "tasks", ["status", "expires_at"], unique=False)
    op.create_index("i_tasks_2", "tasks", ["actor_id", "created_at"], unique=False)
    op.create_index(op.f("ix_tasks_actor_id"), "tasks", ["actor_id"], unique=False)
    op.create_index(op.f("ix_tasks_approval_id"), "tasks", ["approval_id"], unique=False)
    op.create_index("idx_call_model_time", "ai_call_logs", ["model_name", "created_at"], unique=False)
    op.create_index("idx_call_trace", "ai_call_logs", ["request_id"], unique=False)
    op.create_index(op.f("ix_ai_call_logs_batch_id"), "ai_call_logs", ["batch_id"], unique=False)
    op.create_index(
        op.f("ix_ai_call_logs_prompt_version_id"), "ai_call_logs", ["prompt_version_id"], unique=False
    )
    op.create_index(op.f("ix_ai_call_logs_task_id"), "ai_call_logs", ["task_id"], unique=False)
    op.create_index("i_call_steps_2", "call_steps", ["model_name", "created_at"], unique=False)
    op.create_index(op.f("ix_call_steps_batch_id"), "call_steps", ["batch_id"], unique=False)
    op.create_index(op.f("ix_call_steps_call_id"), "call_steps", ["call_id"], unique=False)
    op.create_index(
        op.f("ix_call_steps_prompt_version_id"), "call_steps", ["prompt_version_id"], unique=False
    )
    op.create_foreign_key(
        "fk_policy_versions_current", "kb_documents", "policy_versions", ["current_version_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_position_versions_current", "positions", "position_versions", ["current_version_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_weight_versions_current", "positions", "weight_versions", ["current_weight_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_course_versions_current", "training_courses", "course_versions", ["current_version_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_hitl_approvals_initiator_id", "hitl_approvals", "users", ["initiator_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_hitl_approvals_template_id", "hitl_approvals", "approval_templates", ["template_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_ai_call_logs_batch_id", "ai_call_logs", "budget_batches", ["batch_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_ai_call_logs_prompt_version_id",
        "ai_call_logs",
        "prompt_versions",
        ["prompt_version_id"],
        ["id"],
    )
    op.create_foreign_key("fk_ai_call_logs_task_id", "ai_call_logs", "tasks", ["task_id"], ["id"])


def downgrade():
    raise RuntimeError("Restore a verified isolated backup instead of deleting Standard history.")


def _backfill(bind):
    # Only retain the legacy scope on the assignment. Do not infer new allow rules.
    meta = sa.MetaData()
    users, roles, links, epochs, notes, drafts = [
        sa.Table(name, meta, autoload_with=bind)
        for name in ("users", "roles", "user_roles", "auth_epochs", "notifications", "hitl_approvals")
    ]
    presets = ("admin", "executive", "hr", "employee")
    bind.execute(roles.insert(), [dict(code=code, is_preset=True, status="active") for code in presets])
    role_ids = dict(bind.execute(sa.select(roles.c.code, roles.c.id)).all())
    last = None
    while True:
        query = sa.select(users.c.id, users.c.role_code, users.c.data_scope).order_by(users.c.id).limit(500)
        if last is not None:
            query = query.where(users.c.id > last)
        batch = bind.execute(query).all()
        if not batch:
            break
        if any(r.role_code not in role_ids or r.data_scope not in ("self", "dept", "all") for r in batch):
            raise RuntimeError("Unmapped legacy authorization. Refusing to expand access.")
        bind.execute(
            links.insert(),
            [dict(user_id=r.id, role_id=role_ids[r.role_code], scope_type=r.data_scope) for r in batch],
        )
        bind.execute(epochs.insert(), [dict(user_id=r.id, epoch=1) for r in batch])
        last = batch[-1].id
    bind.execute(notes.update().values(event_key=sa.func.concat("legacy:", notes.c.id)))
    # Duplicate historical drafts may share the same workflow, action and target.
    sequence = (
        sa.func.row_number()
        .over(
            partition_by=[drafts.c.thread_id, drafts.c.approval_type, drafts.c.target_talent_id],
            order_by=[drafts.c.created_at, drafts.c.id],
        )
        .label("seq")
    )
    ranked = sa.select(drafts.c.id, sequence).subquery()
    bind.execute(drafts.update().where(drafts.c.id == ranked.c.id).values(draft_version=ranked.c.seq))
    check = (
        sa.select(users.c.id)
        .select_from(
            users.outerjoin(links, users.c.id == links.c.user_id)
            .outerjoin(roles, roles.c.id == links.c.role_id)
            .outerjoin(epochs, epochs.c.user_id == users.c.id)
        )
        .where(
            sa.or_(
                roles.c.id.is_(None),
                epochs.c.id.is_(None),
                links.c.scope_type != users.c.data_scope,
                roles.c.code != users.c.role_code,
            )
        )
    )
    if bind.execute(check.limit(1)).first():
        raise RuntimeError("Authorization backfill mismatch")

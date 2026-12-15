"""Durable scope-change barrier for cross-database membership mutations."""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op

revision = "0004_mysql_scope_changes"
down_revision = "0003_mysql_access_receipts"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "access_scope_changes",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("row_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
        ),
        sa.Column(
            "updated_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
        ),
        sa.Column("change_key", sa.String(64), nullable=False, unique=True),
        sa.Column("actor_id", sa.BigInteger(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("resource_type", sa.String(64), nullable=False),
        sa.Column("object_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="pending"),
        sa.Column("payload", mysql.JSON(), nullable=False),
        sa.Column("affected_users", mysql.JSON(), nullable=False),
        sa.Column("error_type", sa.String(64), nullable=True),
    )
    op.add_column("auth_epochs", sa.Column("blocked_by", sa.BigInteger(), nullable=True))
    op.create_index("ix_access_scope_changes_actor_id", "access_scope_changes", ["actor_id"])
    op.create_index("ix_auth_epochs_blocked_by", "auth_epochs", ["blocked_by"])
    op.create_foreign_key(
        "fk_auth_epoch_scope_change", "auth_epochs", "access_scope_changes", ["blocked_by"], ["id"]
    )


def downgrade():
    raise RuntimeError("Restore a verified backup to reverse scope-change barriers")

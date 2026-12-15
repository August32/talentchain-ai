"""Persistent execution approval and dispatch claims."""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op

revision = "0006_mysql_model_scope"
down_revision = "0005_mysql_model_execution"
branch_labels = None
depends_on = None


def common():
    return [
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "created_at",
            mysql.DATETIME(fsp=6),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP(6)"),
        ),
    ]


def upgrade():
    op.create_table(
        "model_execution_approvals",
        sa.Column(
            "batch_id", sa.BigInteger(), sa.ForeignKey("budget_batches.id"), nullable=False, index=True
        ),
        sa.Column("actor_id", sa.BigInteger(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("payload_digest", sa.CHAR(64), nullable=False),
        sa.Column("scope", sa.JSON(), nullable=False),
        sa.Column("expires_at", mysql.DATETIME(fsp=6), nullable=False),
        *common(),
    )
    op.create_table(
        "model_dispatches",
        sa.Column("call_key", sa.String(128), nullable=False, unique=True),
        sa.Column(
            "approval_id",
            sa.BigInteger(),
            sa.ForeignKey("model_execution_approvals.id"),
            nullable=False,
            index=True,
        ),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("result", sa.JSON(), nullable=True),
        *common(),
    )


def downgrade():
    raise RuntimeError("Restore isolated backup; retain dispatch claims")

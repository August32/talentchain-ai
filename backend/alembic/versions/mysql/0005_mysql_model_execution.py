"""Model write receipts and durable budget reservation ledger."""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op

revision = "0005_mysql_model_execution"
down_revision = "0004_mysql_scope_changes"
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
        "model_mutation_receipts",
        sa.Column("intent_hash", sa.CHAR(64), nullable=False, unique=True),
        sa.Column("request_digest", sa.CHAR(64), nullable=False),
        sa.Column("actor_id", sa.BigInteger(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column(
            "route_id", sa.BigInteger(), sa.ForeignKey("model_routes.id"), nullable=False, index=True
        ),
        *common(),
    )
    op.create_table(
        "model_budget_reservations",
        sa.Column("call_key", sa.String(128), nullable=False),
        sa.Column(
            "batch_id", sa.BigInteger(), sa.ForeignKey("budget_batches.id"), nullable=False, index=True
        ),
        sa.Column("scope_digest", sa.CHAR(64), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("amount", sa.Numeric(18, 6), nullable=False),
        sa.Column("actual", sa.Numeric(18, 6), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        *common(),
        sa.UniqueConstraint("call_key", name="u_model_reservation_call"),
        sa.CheckConstraint(
            "amount >= 0 AND actual >= 0 AND actual <= amount", name="ck_model_reservation_amount"
        ),
        sa.CheckConstraint(
            "status IN ('reserved','settled','released')", name="ck_model_reservation_status"
        ),
    )


def downgrade():
    raise RuntimeError("Restore an isolated backup; do not discard financial receipts")

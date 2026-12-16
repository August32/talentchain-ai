"""Atomic PG talent mutation receipts."""

import sqlalchemy as sa

from alembic import op

revision = "0006_pgsql_talent_receipts"
down_revision = "0005_pgsql_policy_result"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "talent_mutation_receipts",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("intent_hash", sa.CHAR(64), nullable=False, unique=True),
        sa.Column("request_digest", sa.CHAR(64), nullable=False),
        sa.Column("result_id", sa.BigInteger(), nullable=False),
        sa.Column("result_version", sa.Integer(), nullable=False),
    )


def downgrade():
    raise RuntimeError("Restore isolated backup; preserve mutation receipts")

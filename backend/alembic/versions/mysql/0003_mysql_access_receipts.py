"""MySQL same-transaction idempotency receipts for S3 access mutations."""

import sqlalchemy as sa
from sqlalchemy.dialects import mysql

from alembic import op

revision = "0003_mysql_access_receipts"
down_revision = "0002_mysql_standard"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "access_mutation_receipts",
        sa.Column("intent_hash", sa.CHAR(64), nullable=False),
        sa.Column("request_digest", sa.CHAR(64), nullable=False),
        sa.Column("space_key", sa.String(128), nullable=False),
        sa.Column("actor_id", sa.BigInteger(), nullable=False),
        sa.Column("method", sa.String(8), nullable=False),
        sa.Column("canonical_path", sa.String(255), nullable=False),
        sa.Column("result_type", sa.String(32), nullable=False),
        sa.Column("result_id", sa.BigInteger(), nullable=False),
        sa.Column("result_version", sa.Integer(), nullable=False),
        sa.Column("expires_at", mysql.DATETIME(fsp=6), nullable=True),
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("created_at", mysql.DATETIME(fsp=6), nullable=False,
                  server_default=sa.text("CURRENT_TIMESTAMP(6)")),
        sa.ForeignKeyConstraint(["actor_id"], ["users.id"]),
        sa.UniqueConstraint("intent_hash", name="u_access_mutation_receipts_0"),
        sa.CheckConstraint("result_version > 0", name="ck_access_mutation_receipts_0"),
    )
    op.create_index("ix_access_mutation_receipts_actor_id", "access_mutation_receipts", ["actor_id"])
    op.create_index("i_access_mutation_receipts_expiry", "access_mutation_receipts", ["expires_at"])


def downgrade():
    raise RuntimeError("Restore an isolated backup instead of discarding authorization receipts")

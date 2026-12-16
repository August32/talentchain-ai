"""Immutable organization snapshots for repeatable period reviews."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0009_pgsql_org_review_cycles"
down_revision = "0008_pgsql_skill_sources"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "org_review_cycles",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("period", sa.String(64), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=False),
        sa.Column("snapshot", JSONB(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.UniqueConstraint("period", "version_no", name="u_org_review_cycle_version"),
    )


def downgrade():
    raise RuntimeError("Restore isolated backup; preserve historical organization snapshots")

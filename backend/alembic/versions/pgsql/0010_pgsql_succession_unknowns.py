"""Preserve missing preparation evidence without invented zeroes."""

import sqlalchemy as sa

from alembic import op

revision = "0010_pgsql_succession_unknowns"
down_revision = "0009_pgsql_org_review_cycles"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column("succession_candidates", "expected_months", existing_type=sa.Integer(), nullable=True)
    op.alter_column("succession_candidates", "total_score", existing_type=sa.Numeric(6, 3), nullable=True)


def downgrade():
    raise RuntimeError("Restore a verified isolated backup; unknown evidence must remain nullable")

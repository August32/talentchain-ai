"""Persist immutable assessment report versions and their complete evidence."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0011_pgsql_assessment_reports"
down_revision = "0010_pgsql_succession_unknowns"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "assessment_reports",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("assessment_id", sa.BigInteger(), sa.ForeignKey("assessment_tasks.id"), nullable=False),
        sa.Column("paper_version_id", sa.BigInteger(), sa.ForeignKey("paper_versions.id"), nullable=False),
        sa.Column("report_version", sa.Integer(), nullable=False),
        sa.Column("total_score", sa.Numeric(6, 3), nullable=False),
        sa.Column("dimension_scores", JSONB(), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("reviewer_id", sa.BigInteger(), nullable=True),
        sa.Column("basis", sa.Text(), nullable=False),
        sa.UniqueConstraint("assessment_id", "report_version", name="uq_assessment_report_version"),
        sa.CheckConstraint("report_version > 0", name="ck_assessment_report_version"),
        sa.CheckConstraint("total_score BETWEEN 0 AND 100", name="ck_assessment_report_score"),
    )
    for column in ("assessment_id", "paper_version_id"):
        op.create_index(f"ix_assessment_reports_{column}", "assessment_reports", [column])


def downgrade():
    raise RuntimeError("Restore verified isolated backup; preserve immutable scoring history")

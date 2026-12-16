"""Talent source conclusions and reviewed skill governance."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "0007_pgsql_talent_governance"
down_revision = "0006_pgsql_talent_receipts"
branch_labels = None
depends_on = None


def common(mutable=False):
    columns = [
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    ]
    if mutable:
        columns.extend([
            sa.Column("row_version", sa.Integer(), nullable=False, server_default="1"),
            sa.Column(
                "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now(),
            ),
        ])
    return columns


def upgrade():
    op.add_column("chat_messages", sa.Column("talent_result", JSONB(), nullable=True))
    op.alter_column("talent_skills", "proficiency", existing_type=sa.Numeric(6, 3), nullable=True)
    for column in (
        sa.Column("original_label", sa.String(255), nullable=False, server_default=""),
        sa.Column("source_locator", JSONB(), nullable=False, server_default="{}"),
        sa.Column("submitted_by", sa.BigInteger(), nullable=False, server_default="0"),
    ):
        op.add_column("talent_skills", column)
    op.create_table(
        "talent_skill_reviews",
        sa.Column(
            "skill_id", sa.BigInteger(), sa.ForeignKey("talent_skills.id"), nullable=False, index=True,
        ),
        sa.Column("reviewer_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("before_snapshot", JSONB(), nullable=False),
        sa.Column("after_snapshot", JSONB(), nullable=False),
        *common(),
    )
    op.create_table(
        "tag_graph_mappings",
        sa.Column("tag_id", sa.BigInteger(), sa.ForeignKey("skill_tags.id"), nullable=False, index=True),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("node_key", sa.String(255), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("review_status", sa.String(32), nullable=False),
        sa.Column("submitted_by", sa.BigInteger(), nullable=False),
        sa.Column("reviewer_id", sa.BigInteger(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_note", sa.Text(), nullable=True),
        *common(mutable=True),
        sa.UniqueConstraint("tag_id", "version_no", name="u_tag_graph_mapping_version"),
    )


def downgrade():
    raise RuntimeError("Restore isolated backup; preserve talent governance evidence")

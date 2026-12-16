"""Distinct assessment/training/archive sources may share a version number."""

from alembic import op

revision = "0008_pgsql_skill_sources"
down_revision = "0007_pgsql_talent_governance"
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint("u_talent_skills_0", "talent_skills", type_="unique")
    op.create_unique_constraint(
        "u_talent_skills_0", "talent_skills",
        ["talent_id", "tag_id", "source_type", "source_id", "source_version"],
    )


def downgrade():
    raise RuntimeError("Restore isolated backup; preserve distinct skill sources")

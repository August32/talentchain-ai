"""Explicit mandatory job qualifications; retain previous position snapshots."""

import sqlalchemy as sa

from alembic import op

revision = "0007_mysql_job_qualifications"
down_revision = "0006_mysql_model_scope"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "positions",
        sa.Column(
            "required_qualifications_json",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("(JSON_ARRAY())"),
        ),
    )
    op.alter_column("positions", "required_qualifications_json", server_default=None)


def downgrade():
    raise RuntimeError("Restore a verified isolated backup; do not delete job qualification history")

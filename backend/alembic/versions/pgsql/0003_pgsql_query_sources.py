"""Server-only provenance for re-authorized analytics exports."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0003_pgsql_query_sources"
down_revision = "0002_pgsql_standard"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("chat_messages", sa.Column("source_query", postgresql.JSONB(), nullable=True))


def downgrade():
    raise RuntimeError("Restore a verified backup to reverse this provenance migration")

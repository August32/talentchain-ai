"""Persist policy conclusion support and bounded retrieval trace independently of citations."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision = "0005_pgsql_policy_result"
down_revision = "0004_pgsql_assistant"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("chat_messages", sa.Column("policy_result", pg.JSONB(), nullable=True))


def downgrade():
    raise RuntimeError("Restore isolated backup; preserve policy verification history")

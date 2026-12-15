"""Owner-bound assistant runs and memory generation fence."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision = "0004_pgsql_assistant"
down_revision = "0003_pgsql_query_sources"
branch_labels = None
depends_on = None


def common():
    return [
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("row_version", sa.Integer(), nullable=False, server_default="1"),
    ]


def upgrade():
    op.create_table(
        "assistant_states",
        sa.Column("user_id", sa.BigInteger(), nullable=False, unique=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("preferences", pg.JSONB(), nullable=False),
        *common(),
    )
    op.create_table(
        "assistant_runs",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("request_key", sa.String(128), nullable=False),
        sa.Column("auth_epoch", sa.Integer(), nullable=False),
        sa.Column("memory_generation", sa.Integer(), nullable=False),
        sa.Column("session_id", sa.BigInteger(), nullable=False),
        sa.Column("task_id", sa.BigInteger(), nullable=True),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("tags", pg.JSONB(), nullable=False),
        sa.Column("plan", pg.JSONB(), nullable=False),
        sa.Column("cursor", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("results", pg.JSONB(), nullable=False),
        sa.Column("checks", pg.JSONB(), nullable=False),
        sa.Column("stop_reason", sa.String(512), nullable=True),
        *common(),
        sa.UniqueConstraint("user_id", "request_key", name="u_assistant_run_request"),
    )


def downgrade():
    raise RuntimeError("Restore isolated backup; preserve assistant ownership and memory fences")

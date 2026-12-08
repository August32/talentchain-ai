"""初始化 PostgreSQL 16 海量人才与分析库 8 张业务表及 vanna_readonly 5 表只读授权 (对齐 04 §3 Part B).

Revision ID: 0001_pgsql_analytics
Revises: None
"""

from collections.abc import Sequence

import sqlalchemy as sa

import app.models.pgsql_models  # noqa: F401
from alembic import op
from app.models.base import PgSQLBase

revision: str = "0001_pgsql_analytics"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = ("pgsql",)
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    PgSQLBase.metadata.create_all(bind=bind)

    # 严格按 04 §3 Part B：仅授予 vanna_readonly 五张业务分析表的 SELECT 权限（隔离 chat_* 与 checkpoints）
    if bind.dialect.name == "postgresql":
        op.execute(
            sa.text(
                """
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vanna_readonly') THEN
                        GRANT SELECT ON TABLE
                            talent_archives,
                            assessment_tasks,
                            job_match_results,
                            training_plans,
                            growth_events
                        TO vanna_readonly;
                        REVOKE ALL ON TABLE chat_sessions, chat_messages FROM vanna_readonly;
                    END IF;
                END
                $$;
                """
            )
        )


def downgrade() -> None:
    bind = op.get_bind()
    PgSQLBase.metadata.drop_all(bind=bind)

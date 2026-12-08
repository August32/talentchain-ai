"""初始化 MySQL 8.0 核心业务交易主库 10 张表 (对齐 04 §3 Part A).

Revision ID: 0001_mysql_core
Revises: None
"""

from collections.abc import Sequence

import app.models.mysql_models  # noqa: F401
from alembic import op
from app.models.base import MySQLBase

revision: str = "0001_mysql_core"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = ("mysql",)
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    MySQLBase.metadata.create_all(bind=bind)


def downgrade() -> None:
    bind = op.get_bind()
    MySQLBase.metadata.drop_all(bind=bind)

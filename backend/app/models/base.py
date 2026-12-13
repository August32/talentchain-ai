"""SQLAlchemy 2.0 异步双引擎 DeclarativeBase（MySQL 与 PostgreSQL 元数据物理隔离）."""

from sqlalchemy.ext.asyncio import AsyncAttrs
from sqlalchemy.orm import DeclarativeBase


class MySQLBase(AsyncAttrs, DeclarativeBase):
    """MySQL 8.0 核心业务交易库（talent_core）基类."""


class PgSQLBase(AsyncAttrs, DeclarativeBase):
    """PostgreSQL 16 海量人才与统计分析库（talent_analytics）基类."""


class EvaluationBase(AsyncAttrs, DeclarativeBase):
    """Evaluation only. Never register these tables in a business database."""

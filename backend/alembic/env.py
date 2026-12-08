"""支持 MySQL (talent_core) 与 PostgreSQL (talent_analytics) 异步双引擎的 Alembic 环境配置.

用法：
- 迁移 MySQL 主库：uv run alembic -x db=mysql upgrade mysql@head
- 迁移 PgSQL 分析库：uv run alembic -x db=pgsql upgrade pgsql@head
"""

import asyncio
import os
from logging.config import fileConfig
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context
from app.models import MySQLBase, PgSQLBase

# 自动加载根目录 .env
_root_env = Path(__file__).resolve().parents[2] / ".env"
if _root_env.exists():
    load_dotenv(_root_env)

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

x_args = context.get_x_argument(as_dictionary=True)
target_db = x_args.get("db", "mysql").lower()

if target_db == "pgsql":
    target_dsn = os.getenv(
        "PG_DSN",
        "postgresql+asyncpg://talent_pg_admin:talent_pg_2026@127.0.0.1:5432/talent_analytics",
    )
    target_metadata = PgSQLBase.metadata
    version_table = "alembic_version_pgsql"
elif target_db == "mysql":
    target_dsn = os.getenv(
        "MYSQL_DSN",
        "mysql+asyncmy://talent_app:talent_mysql_2026@127.0.0.1:3306/talent_core?charset=utf8mb4",
    )
    target_metadata = MySQLBase.metadata
    version_table = "alembic_version_mysql"
else:
    raise ValueError(f"未知的 -x db={target_db}，仅支持 mysql 或 pgsql")

config.set_main_option("sqlalchemy.url", target_dsn)


def run_migrations_offline() -> None:
    context.configure(
        url=target_dsn,
        target_metadata=target_metadata,
        version_table=version_table,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        version_table=version_table,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()

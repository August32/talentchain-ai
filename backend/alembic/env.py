"""支持 MySQL (talent_core) 与 PostgreSQL (talent_analytics) 异步双引擎的 Alembic 环境配置.

用法：
- 迁移 MySQL 主库：uv run alembic -x db=mysql upgrade mysql@head
- 迁移 PgSQL 分析库：uv run alembic -x db=pgsql upgrade pgsql@head
"""

import asyncio
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context
from app.core.config import get_settings
from app.core.standard import check
from app.models import MySQLBase, PgSQLBase

settings = get_settings()
asyncio.run(check(settings))

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

x_args = context.get_x_argument(as_dictionary=True)
target_db = x_args.get("db", "mysql").lower()

if target_db == "pgsql":
    target_dsn = settings.pg_dsn
    target_metadata = PgSQLBase.metadata
    version_table = "alembic_version_pgsql"
elif target_db == "mysql":
    target_dsn = settings.mysql_dsn
    target_metadata = MySQLBase.metadata
    version_table = "alembic_version_mysql"
else:
    raise ValueError(f"未知的 -x db={target_db}，仅支持 mysql 或 pgsql")

# Each branch owns one database. Reject ambiguous heads before Alembic emits any DDL.
requested = getattr(config.cmd_opts, "revision", None)
if isinstance(requested, str) and requested not in (
    f"{target_db}@head",
    "0001_mysql_core" if target_db == "mysql" else "0001_pgsql_analytics",
    f"0002_{target_db}_standard",
):
    raise ValueError(f"Use -x db={target_db} upgrade {target_db}@head")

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

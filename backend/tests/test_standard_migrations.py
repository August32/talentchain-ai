"""Run with TC_MIGRATION_DRILL=1. Uses only disposable, loopback-bound Docker instances."""

import asyncio
import os
import secrets
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
import sqlalchemy as sa
import yaml
from alembic.config import Config
from alembic.runtime.environment import EnvironmentContext
from alembic.script import ScriptDirectory
from sqlalchemy.ext.asyncio import create_async_engine

from app.models import MySQLBase, PgSQLBase

ROOT = Path(__file__).resolve().parents[1]


def docker(*args, env=None):
    return subprocess.check_output(["docker", *args], env=env, text=True, timeout=90).strip()


@asynccontextmanager
async def disposable(branch):
    mysql = branch == "mysql"
    assert not os.getenv("DOCKER_HOST") and docker("context", "show") in ("desktop-linux", "default")
    spec = yaml.safe_load((ROOT.parent / "docker/standard.yml").read_text())
    image = spec["services"]["mysql" if mysql else "pg"]["image"]
    port = 3306 if mysql else 5432
    secret = secrets.token_hex(24)
    env = (
        {"MYSQL_ROOT_PASSWORD": secret, "MYSQL_DATABASE": "drill"}
        if mysql
        else {"POSTGRES_PASSWORD": secret, "POSTGRES_DB": "drill"}
    )
    keys = [arg for key in env for arg in ("-e", key)]
    cid = docker(
        "run",
        "--pull=never",
        "--rm",
        "-d",
        "-p",
        f"127.0.0.1::{port}",
        *keys,
        image,
        env={**os.environ, **env},
    )
    try:
        host, external = docker("port", cid, str(port)).split(":")
        assert host == "127.0.0.1"
        url = sa.URL.create(
            "mysql+asyncmy" if mysql else "postgresql+asyncpg",
            username="root" if mysql else "postgres",
            password=secret,
            host=host,
            port=int(external),
            database="drill",
        )
        engine = create_async_engine(url)
        try:
            for attempt in range(75):
                try:
                    async with engine.connect() as conn:
                        await conn.execute(sa.select(1))
                    break
                except (OSError, sa.exc.DBAPIError, ConnectionError):
                    if attempt == 74:
                        raise
                    await asyncio.sleep(1)
            async with engine.begin() as conn:
                if not mysql:
                    await conn.execute(sa.DDL("CREATE ROLE std_reader"))
                yield conn
        finally:
            await engine.dispose()
    finally:
        docker("stop", "-t", "2", cid)


def migrate(conn, branch, revision):
    cfg = Config(str(ROOT / "alembic.ini"))
    script = ScriptDirectory.from_config(cfg)

    def plan(current, context):
        return script._upgrade_revs(revision, current)

    with EnvironmentContext(cfg, script, fn=plan) as context:
        context.configure(connection=conn, version_table="alembic_version_" + branch)
        context.run_migrations()
        assert context.get_context().get_current_revision() == script.get_revision(revision).revision


def seed(conn, branch):
    def insert(table, **values):
        t = sa.Table(table, sa.MetaData(), autoload_with=conn)
        for c in t.c:
            if c.nullable or c.primary_key or c.server_default is not None or c.name in values:
                continue
            if isinstance(c.type, sa.JSON):
                values[c.name] = {}
            elif isinstance(c.type, sa.String):
                values[c.name] = "sample"
            else:
                values[c.name] = 1
        return conn.execute(t.insert().values(**values)).inserted_primary_key[0]

    if branch == "mysql":
        for code, scope in [("admin", "self"), ("employee", "self"), ("executive", "all"), ("hr", "dept")]:
            insert("users", username=code, role_code=code, data_scope=scope)
        for _ in range(2):
            insert("notifications", receiver_user_id=2)
            insert("hitl_approvals", thread_id="workflow", target_talent_id=1)
    else:
        id_ = insert("talent_archives", full_name="Synthetic", potential_grade="A")
        insert("assessment_tasks", talent_id=id_)
        insert("job_match_results", talent_id=id_)


def verify_backfill(conn, branch):
    def rows(table, *cols):
        t = sa.Table(table, sa.MetaData(), autoload_with=conn)
        return conn.execute(sa.select(*(t.c[k] for k in cols)).order_by(t.c.id)).all()

    if branch == "mysql":
        codes = dict(rows("roles", "id", "code"))
        assert [
            (u, codes[r], s) for u, r, s in sorted(rows("user_roles", "user_id", "role_id", "scope_type"))
        ] == rows("users", "id", "role_code", "data_scope")
        assert sorted(rows("hitl_approvals", "draft_version")) == [(1,), (2,)]
        assert rows("notifications", "event_key") == [("legacy:1",), ("legacy:2",)]
    else:
        assert rows("talent_archives", "full_name") == [("Synthetic",)]
        assert rows("assessment_tasks", "dispatch_key") == [("legacy:1",)]
        assert rows("job_match_results", "run_key") == [("legacy:1",)]


def fingerprint(conn, base):
    inspector = sa.inspect(conn)
    names = sorted(base.metadata.tables)
    assert set(inspector.get_table_names()) == set(names) | {
        "alembic_version_" + ("mysql" if base == MySQLBase else "pgsql")
    }
    result = {}
    for n in names:
        t = base.metadata.tables[n]
        columns = inspector.get_columns(n)
        assert {c["name"]: c["nullable"] for c in columns} == {c.name: c.nullable for c in t.c}, n
        # Reflected TypeEngine instances compare by object identity. Compare the actual DDL type.
        for column in columns:
            column["type"] = column["type"].compile(dialect=conn.dialect)
        keys = inspector.get_foreign_keys(n)
        assert {
            (tuple(x["constrained_columns"]), x["referred_table"], tuple(x["referred_columns"]))
            for x in keys
        } == {
            (tuple(f.column_keys), f.referred_table.name, tuple(e.column.name for e in f.elements))
            for f in t.foreign_key_constraints
        }, n
        indexes = inspector.get_indexes(n)
        assert {i.name for i in t.indexes} <= {i["name"] for i in indexes}, n
        unique = inspector.get_unique_constraints(n)
        assert {tuple(u["column_names"]) for u in unique} == {
            tuple(c.columns.keys()) for c in t.constraints if isinstance(c, sa.UniqueConstraint)
        }, n
        result[n] = [
            columns,
            inspector.get_pk_constraint(n),
            indexes,
            unique,
            keys,
            inspector.get_check_constraints(n),
        ]
    if base == PgSQLBase:
        result["sequences"] = sorted(inspector.get_sequence_names())
        assert len(result["sequences"]) == len(names)
    return result


@pytest.mark.skipif(os.getenv("TC_MIGRATION_DRILL") != "1", reason="requires disposable Docker instances")
@pytest.mark.parametrize(
    "branch,base,first,count",
    [("mysql", MySQLBase, "0001_mysql_core", 10), ("pgsql", PgSQLBase, "0001_pgsql_analytics", 8)],
)
async def test_two_paths(branch, base, first, count):
    results = []
    for populated in (False, True):
        async with disposable(branch) as conn:
            if populated:
                await conn.run_sync(migrate, branch, first)
                assert len(await conn.run_sync(lambda c: sa.inspect(c).get_table_names())) == count + 1
                await conn.run_sync(seed, branch)
            await conn.run_sync(migrate, branch, f"{branch}@head")
            if populated:
                await conn.run_sync(verify_backfill, branch)
            results.append(await conn.run_sync(fingerprint, base))
    assert results[0] == results[1]

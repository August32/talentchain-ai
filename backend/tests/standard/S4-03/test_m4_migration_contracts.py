"""Lightweight migration/ORM equivalence; no infrastructure or SQL execution."""

import importlib.util
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import UniqueConstraint

from app.models import MySQLBase, PgSQLBase


@pytest.mark.parametrize(
    "dialect,base,filename,table_count",
    [
        ("mysql", MySQLBase, "mysql/0006_mysql_model_scope.py", 2),
        ("postgresql", PgSQLBase, "pgsql/0004_pgsql_assistant.py", 2),
        ("postgresql", PgSQLBase, "pgsql/0006_pgsql_talent_receipts.py", 1),
        ("postgresql", PgSQLBase, "pgsql/0007_pgsql_talent_governance.py", 2),
        ("postgresql", PgSQLBase, "pgsql/0009_pgsql_org_review_cycles.py", 1),
    ],
)
def test_m4_additive_migrations_match_hardened_models(dialect, base, filename, table_count):
    root = Path(__file__).resolve().parents[3]
    spec = importlib.util.spec_from_file_location("m4_migration", root / "alembic/versions" / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    context = MigrationContext.configure(dialect_name=dialect, opts={"as_sql": True})
    tables = []
    context.impl.create_table = lambda table, **kwargs: tables.append(table)
    context.impl.create_index = lambda *args, **kwargs: None
    with Operations.context(context):
        module.upgrade()
    assert len(tables) == table_count
    for actual in tables:
        expected = base.metadata.tables[actual.name]
        assert {c.name: (c.type.compile(dialect=context.dialect), c.nullable) for c in actual.c} == {
            c.name: (c.type.compile(dialect=context.dialect), c.nullable) for c in expected.c
        }

        def unique(table):
            return {tuple(c.columns.keys()) for c in table.constraints if isinstance(c, UniqueConstraint)}

        assert unique(actual) == unique(expected)
        assert {f.target_fullname for f in actual.foreign_keys} == {
            f.target_fullname for f in expected.foreign_keys
        }

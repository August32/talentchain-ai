import pytest
from sqlalchemy import text

from app.ai.vanna_engine.guard import guard_sql
from app.core.exceptions import AppException


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT COUNT(*) AS n FROM talent_archives",
        "WITH visible AS (SELECT id FROM talent_archives) SELECT COUNT(*) AS n FROM visible",
        "SELECT COUNT(*) AS n FROM talent_archives UNION ALL SELECT COUNT(*) AS n FROM talent_archives",
        "SELECT COUNT(*) AS n FROM talent_archives a JOIN talent_archives b ON a.id=b.id",
    ],
)
async def test_authoritative_objects_scope_every_base_occurrence_before_aggregation(world, sql):
    async with world.pg() as db:
        for ids, expected in [([1], 1), ([], 0), ([1, 3], 2)]:
            result = await db.execute(text(guard_sql(sql, talent_ids=ids)))
            assert all(row[0] == expected for row in result)
    guarded = guard_sql(sql, talent_ids=[1])
    assert "deleted_at IS NULL" in guarded


@pytest.mark.parametrize("value", [[True], ["1"], [0], [-1], [2**53]])
def test_invalid_authoritative_objects_are_not_coerced(value):
    with pytest.raises(AppException):
        guard_sql("SELECT count(*) FROM talent_archives", talent_ids=value)


@pytest.mark.parametrize(
    "table", ["assessment_tasks", "training_plans", "job_match_results", "growth_events"]
)
def test_related_tables_are_bound_to_current_owner_set(table):
    scoped = guard_sql("SELECT count(*) FROM " + table, talent_ids=[41])
    assert "id IN (41)" in scoped
    assert "talent_id IN (SELECT id FROM talent_archives" in scoped
    assert "FALSE" in guard_sql("SELECT count(*) FROM " + table, talent_ids=[])

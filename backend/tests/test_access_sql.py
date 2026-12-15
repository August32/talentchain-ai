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


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT birth_year AS permitted_name FROM talent_archives",
        "SELECT AVG(birth_year) FROM talent_archives",
        "WITH x AS (SELECT birth_year FROM talent_archives) SELECT COUNT(*) FROM x",
        "SELECT COUNT(*) FROM talent_archives WHERE birth_year>1990",
        "SELECT dimension_scores AS safe FROM assessment_tasks",
    ],
)
def test_field_restrictions_precede_aliases_aggregates_and_ctes(sql):
    with pytest.raises(AppException):
        guard_sql(sql, talent_ids=[1], forbidden_columns={"birth_year", "dimension_scores"})


def test_wildcard_cannot_restore_hidden_source_columns():
    scoped = guard_sql("SELECT * FROM talent_archives", talent_ids=[1], forbidden_columns={"birth_year"})
    assert "birth_year" not in scoped


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT full_name FROM talent_archives",
        "SELECT * FROM talent_archives",
        "SELECT id,COUNT(*) FROM talent_archives GROUP BY id",
        "SELECT MAX(id) FROM talent_archives",
        "WITH x AS (SELECT id AS dept_name FROM talent_archives) "
        "SELECT dept_name,COUNT(*) FROM x GROUP BY dept_name",
        "SELECT COUNT(*) FROM talent_archives WHERE id=1",
    ],
)
def test_summary_authority_does_not_grant_named_or_identifier_drilldown(sql):
    with pytest.raises(AppException):
        guard_sql(sql, talent_ids=[1, 2], detail_ids={"talent_archives": []})


async def test_summary_only_authority_retains_correct_aggregates(world):
    async with world.pg() as db:
        sql = guard_sql(
            "SELECT dept_name,COUNT(id) AS n FROM talent_archives GROUP BY dept_name",
            talent_ids=[1, 2, 3],
            detail_ids={"talent_archives": []},
        )
        result = await db.execute(text(sql))
        assert sum(row[1] for row in result) == 3


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT MAX(total_score) FROM assessment_tasks GROUP BY talent_id",
        "SELECT COUNT(*) FROM talent_archives GROUP BY user_id",
        "SELECT COUNT(*) FROM talent_archives ORDER BY id",
        "SELECT COUNT(*) FROM talent_archives GROUP BY dept_name HAVING MAX(id)>0",
    ],
)
def test_summary_scope_rejects_identity_groups_having_and_order(sql):
    with pytest.raises(AppException):
        guard_sql(sql, talent_ids=[1], detail_ids={})

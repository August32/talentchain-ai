"""Version, isolation, and optional real-service projection checks."""

import os
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from neo4j import AsyncGraphDatabase
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.ai.graph import ensure_graph, entity_key, relation_key
from app.ai.milvus_init import (
    ALL_COLLECTIONS,
    COL_TALENT_RESUMES,
    STANDARD_SPACE,
    ensure_projections,
    normalized_embedding,
    physical_collection,
)
from app.core import standard as st
from app.core.config import get_settings
from app.core.readiness import migration_status
from app.models import MySQLBase, PgSQLBase, TalentArchive, evaluation


def test_identifiers_and_vector_validation():
    assert len({physical_collection(name, g) for g in (1, 2) for name in ALL_COLLECTIONS}) == 10
    assert entity_key("talent", 1) != entity_key("job", 1)
    with pytest.raises(ValueError):
        entity_key("other:talent", 1)
    with pytest.raises(ValueError):
        physical_collection("unknown", 1)
    for vector in ([1.0], [0.0] * 1024, [float("nan")] * 1024):
        with pytest.raises(ValueError):
            normalized_embedding(vector)
    assert normalized_embedding([3.0, 4.0] + [0.0] * 1022)[:2] == [0.6, 0.8]


def test_judge_data_outside_business_metadata():
    tables = set(evaluation.EvaluationBase.metadata.tables)
    assert tables == {"dataset_versions", "eval_cases", "eval_runs", "eval_results"}
    assert tables.isdisjoint(MySQLBase.metadata.tables)
    assert tables.isdisjoint(PgSQLBase.metadata.tables)


live = pytest.mark.skipif(
    os.getenv("TC_PROJECTION_DRILL") != "1", reason="requires migrated Standard Graph"
)


@live
async def test_reader_scope():
    settings = get_settings()
    await st.check(settings)
    reader = create_async_engine(settings.pg_readonly_dsn)
    try:
        async with reader.connect() as db:
            assert await db.scalar(select(func.current_user())) == "std_reader"
            for table, column, allowed in [
                ("talent_archives", "dept_name", True),
                ("talent_archives", "phone", False),
                ("assessment_tasks", "answers_json", False),
                ("memory_items", "content", False),
                ("execution_receipts", "input_hash", False),
                ("chat_messages", "content", False),
                ("question_versions", "answer", False),
            ]:
                assert (
                    await db.scalar(select(func.has_column_privilege(table, column, "SELECT"))) is allowed
                )
                assert not await db.scalar(select(func.has_table_privilege(table, "UPDATE")))
    finally:
        await reader.dispose()


@live
async def test_source_lookup():
    settings = get_settings()
    await st.check(settings)
    assert all(v["ready"] for v in (await migration_status(settings)).values())
    await ensure_graph()
    engine = create_async_engine(settings.pg_dsn)
    client = st.vector(settings)
    try:
        assert len(ensure_projections(client)) == 5
        name = physical_collection(COL_TALENT_RESUMES, 1)
        async with AsyncSession(engine) as db:
            label = uuid4().hex
            record = TalentArchive(full_name=label)
            db.add(record)
            await db.flush()
            pk = record.id
            assert not client.get(name, ids=[pk], consistency_level="Strong")
            row = dict(
                id=pk,
                source_id=pk,
                source_version=record.row_version,
                scope_key=label,
                chunk_version=1,
                model_version="synthetic",
                dept_id=0,
                person_status="candidate_pool",
                highest_education="sample",
                work_years=0.0,
                talent_level="L2",
                embedding=normalized_embedding([1.0] * 1024),
            )
            try:
                client.insert(name, row)
                result = client.search(
                    name,
                    data=[row["embedding"]],
                    filter=f'scope_key == "{label}"',
                    output_fields=["source_id", "source_version"],
                    limit=1,
                    consistency_level="Strong",
                )
                source = result[0][0]["entity"]
                assert await lookup(db, source) == label
                await graph_lookup(db, pk, label)
            finally:
                client.delete(name, ids=[pk])
            assert not client.get(name, ids=[pk], consistency_level="Strong")
            await db.rollback()
            assert await db.get(TalentArchive, pk) is None
    finally:
        client.close()
        await engine.dispose()


async def lookup(db, source):
    return await db.scalar(
        select(TalentArchive.full_name).where(
            TalentArchive.id == source["source_id"],
            TalentArchive.row_version == source["source_version"],
            TalentArchive.deleted_at.is_(None),
        )
    )


async def graph_lookup(db, pk, label):
    start, end = entity_key("talent", pk), entity_key("test_skill", pk)
    instant = datetime.now(UTC)
    key = relation_key(start, end, "skill", start, instant)
    async with (
        AsyncGraphDatabase.driver(
            "bolt://127.0.0.1:27687", auth=("neo4j", st.secrets()["STD_GRAPH"])
        ) as driver,
        driver.session(database="neo4j") as session,
    ):
        async with await session.begin_transaction() as tx:
            await (
                await tx.run(
                    "CREATE (:Entity {entity_key:$start}), (:Entity {entity_key:$end})",
                    start=start,
                    end=end,
                )
            ).consume()
            for _ in range(2):
                await (
                    await tx.run(
                        "MATCH (a:Entity {entity_key:$start}), (b:Entity {entity_key:$end}) "
                        "MERGE (a)-[r:RELATES {relation_key:$key}]->(b) "
                        "SET r.space=$space,r.source_type='talent',r.source_id=$pk,r.source_version=1,"
                        "r.nature='verified',r.valid_from=$instant",
                        start=start,
                        end=end,
                        key=key,
                        space=STANDARD_SPACE,
                        pk=pk,
                        instant=instant,
                    )
                ).consume()
            edge = await (
                await tx.run(
                    "MATCH ()-[r:RELATES {relation_key:$key}]->() "
                    "RETURN r.source_id AS source_id, r.source_version AS source_version",
                    key=key,
                )
            ).single(strict=True)
            assert await lookup(db, edge) == label
            await tx.rollback()

"""Actual Neo4j controlled adapter, isolated synthetic keys with exact cleanup."""

import hashlib
import os
import secrets

import pytest


@pytest.mark.skipif(os.getenv("TC_GRAPH_LIVE") != "1", reason="requires coordinator-started Graph")
async def test_live_graph_three_hops_and_projection_delete():
    from neo4j import AsyncGraphDatabase

    from app.ai.graph.adapter import GraphAdapter
    from app.ai.milvus_init import STANDARD_SPACE
    from app.core import standard as st

    adapter = GraphAdapter()
    base = 10**12 + secrets.randbelow(10**12)
    nodes = [f"{STANDARD_SPACE}:test_graph:{base+i}" for i in range(4)]
    keys = [hashlib.sha256(f"synthetic:{base}:{i}".encode()).hexdigest() for i in range(3)]
    async with AsyncGraphDatabase.driver(
        "bolt://127.0.0.1:27687", auth=("neo4j", st.secrets()["STD_GRAPH"])
    ) as driver, driver.session(database="neo4j") as session:
        existing = await (await session.run(
            "MATCH (n:Entity) WHERE n.entity_key IN $keys RETURN n.entity_key AS key", keys=nodes
        )).data()
        assert existing == []
        try:
            for i, key in enumerate(keys):
                record = dict(key=key, version=1, start=nodes[i], end=nodes[i+1],
                              start_type="test_graph", start_id=base+i, start_version=1,
                              end_type="test_graph", end_id=base+i+1, end_version=1,
                              source_type="test_graph", source_id=base, source_version=1,
                              kind="synthetic_link")
                await adapter.publish(record)
                await adapter.publish(record)
            for hops in (1, 2, 3):
                paths = await adapter.paths(nodes[0], hops, ["synthetic_link"])
                assert {len(p["edges"]) for p in paths} == set(range(1, hops+1))
            await adapter.delete(keys[1])
            paths = await adapter.paths(nodes[0], 3, [])
            assert {len(p["edges"]) for p in paths} == {1}
        finally:
            for key in keys:
                await adapter.delete(key)
            await (await session.run(
                "MATCH (n:Entity) WHERE n.entity_key IN $keys AND NOT (n)--() DELETE n", keys=nodes
            )).consume()
            assert await (await session.run(
                "MATCH (n:Entity) WHERE n.entity_key IN $keys RETURN n.entity_key AS key", keys=nodes
            )).data() == []

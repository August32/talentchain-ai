"""Neo4j projection keys and schema, restricted to the Standard Bolt instance."""

import hashlib
import json
import re
from datetime import UTC, datetime

from neo4j import AsyncGraphDatabase

from app.ai.milvus_init import STANDARD_SPACE
from app.core import standard as st
from app.core.readiness import check_graph

SCHEMA = (
    "CREATE CONSTRAINT entity_key IF NOT EXISTS FOR (n:Entity) REQUIRE n.entity_key IS UNIQUE",
    "CREATE CONSTRAINT relation_key IF NOT EXISTS FOR ()-[r:RELATES]-() REQUIRE r.relation_key IS UNIQUE",
    "CREATE INDEX entity_origin IF NOT EXISTS FOR (n:Entity) "
    "ON (n.space,n.source_type,n.source_id,n.source_version)",
    "CREATE INDEX relation_origin IF NOT EXISTS FOR ()-[r:RELATES]-() "
    "ON (r.space,r.source_type,r.source_id,r.source_version)",
)


def entity_key(kind: str, source_id: int) -> str:
    if not re.fullmatch("[a-z][a-z0-9_]{0,63}", kind) or type(source_id) is not int or source_id <= 0:
        raise ValueError("Invalid entity reference")
    return f"{STANDARD_SPACE}:{kind}:{source_id}"


def relation_key(start: str, end: str, kind: str, source: str, valid_from: datetime) -> str:
    if valid_from.utcoffset() is None or not all(
        k.startswith(STANDARD_SPACE + ":") for k in (start, end, source)
    ):
        raise ValueError("Invalid relation scope or timestamp")
    parts = [start, end, kind, source, valid_from.astimezone(UTC).isoformat()]
    return hashlib.sha256(json.dumps(parts, separators=(",", ":")).encode()).hexdigest()


async def ensure_graph(*, initialize=False):
    await check_graph()
    credentials = st.secrets()
    marker = hashlib.sha256(credentials["STD_MARK"].encode()).hexdigest()
    async with (
        AsyncGraphDatabase.driver(
            "bolt://127.0.0.1:27687", auth=("neo4j", credentials["STD_GRAPH"])
        ) as driver,
        driver.session(database="neo4j") as session,
    ):
        rows = await (await session.run("MATCH (s:StandardSpace) RETURN s.marker AS marker")).values()
        if initialize and not rows:
            existing = await (await session.run("MATCH (n) RETURN n LIMIT 1")).single()
            st.require(existing is None, "refusing to initialize a populated graph")
            await (
                await session.run(
                    "CREATE (:StandardSpace {marker:$marker,space:$space})",
                    marker=marker,
                    space=STANDARD_SPACE,
                )
            ).consume()
            rows = [[marker]]
        st.require(rows == [[marker]], "unexpected graph marker")
        for statement in SCHEMA:
            await (await session.run(statement)).consume()
        await (await session.run("CALL db.awaitIndexes(60)")).consume()
        indexes = await (
            await session.run("SHOW INDEXES YIELD name,state WHERE state='ONLINE' RETURN name")
        ).value()
        st.require(
            {"entity_key", "relation_key", "entity_origin", "relation_origin"} <= set(indexes),
            "missing graph indexes",
        )

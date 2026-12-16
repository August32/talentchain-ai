"""Parameterized Standard graph transport; projection data never grants access."""

import hashlib

from neo4j import AsyncGraphDatabase

from app.ai.milvus_init import STANDARD_SPACE
from app.core import standard as st
from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode


class GraphAdapter:
    async def run(self, operation, parameters):
        statements = {
            "publish": """MERGE (a:Entity {entity_key:$start})
                SET a.space=$space,a.kind=$start_type,a.source_id=$start_id,a.source_version=$start_version
                MERGE (b:Entity {entity_key:$end})
                SET b.space=$space,b.kind=$end_type,b.source_id=$end_id,b.source_version=$end_version
                MERGE (a)-[r:RELATES {relation_key:$key}]->(b)
                SET r.space=$space,r.version_no=$version,r.source_type=$source_type,
                    r.source_id=$source_id,r.source_version=$source_version,r.kind=$kind
                RETURN r.relation_key AS key""",
            "delete": "MATCH ()-[r:RELATES {relation_key:$key,space:$space}]->() DELETE r",
        }
        for hops in (1, 2, 3):
            statements[f"paths{hops}"] = (
                "MATCH p=(a:Entity {entity_key:$key,space:$space})-[r:RELATES*1.."
                + str(hops)
                + "]-(b:Entity) "
                "WHERE all(n IN nodes(p) WHERE n.space=$space) "
                "AND all(e IN relationships(p) WHERE e.space=$space "
                "AND (size($kinds)=0 OR e.kind IN $kinds)) "
                "RETURN [n IN nodes(p) | {key:n.entity_key,kind:n.kind,id:n.source_id}] AS nodes,"
                "[e IN relationships(p) | {key:e.relation_key,version:e.version_no}] AS edges LIMIT 200"
            )
        if operation not in statements:
            raise ValueError("Unknown controlled graph operation")
        st.validate(get_settings())
        credentials = st.secrets()
        marker = hashlib.sha256(credentials["STD_MARK"].encode()).hexdigest()
        async with AsyncGraphDatabase.driver(
            "bolt://127.0.0.1:27687",
            auth=("neo4j", credentials["STD_GRAPH"]),
            connection_timeout=3,
            max_transaction_retry_time=0,
        ) as driver:
            async with driver.session(database="neo4j") as session:
                found = await (
                    await session.run("MATCH (s:StandardSpace) RETURN s.marker AS marker")
                ).values()
                if found != [[marker]]:
                    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "图谱空间不可用")

                async def execute(tx):
                    return await (await tx.run(statements[operation], **parameters)).data()

                return await (
                    session.execute_read(execute)
                    if operation.startswith("paths")
                    else session.execute_write(execute)
                )

    async def publish(self, record):
        return await self.run("publish", {"space": STANDARD_SPACE, **record})

    async def delete(self, key):
        return await self.run("delete", {"space": STANDARD_SPACE, "key": key})

    async def paths(self, key, hops, kinds):
        if type(hops) is not int or hops not in (1, 2, 3):
            raise ValueError("Unsupported path depth")
        return await self.run(f"paths{hops}", {"space": STANDARD_SPACE, "key": key, "kinds": kinds})

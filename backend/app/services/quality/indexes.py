"""Read-only source-version inventories from isolated Standard Milvus collections."""

import asyncio
import re

from app.ai.milvus_init import (
    COL_EXAM_QUESTIONS,
    COL_JOB_MODELS,
    COL_POLICY_CHUNKS,
    COL_TALENT_RESUMES,
    physical_collection,
)
from app.core import standard as st
from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode

TABLES = {
    "talent_archives": COL_TALENT_RESUMES,
    "positions": COL_JOB_MODELS,
    "policy_chunks": COL_POLICY_CHUNKS,
    "exam_questions": COL_EXAM_QUESTIONS,
}


def namespace(marker):
    if not re.fullmatch(r"demo-[1-9][0-9]*:[a-f0-9]{40}", marker):
        raise ValueError("Invalid simulation marker")
    return "standard_m0_demo_" + marker.split(":")[1]


def inventory(client, marker, generation=1):
    result = {}
    for table, logical in TABLES.items():
        name = physical_collection(logical, generation, namespace(marker))
        versions = {}
        # A confirmed absent collection has no projections. A transport error must propagate.
        if client.has_collection(name, timeout=15):
            iterator = client.query_iterator(
                name,
                batch_size=1000,
                limit=-1,
                output_fields=["source_id", "source_version"],
                consistency_level="Strong",
                timeout=30,
            )
            try:
                while rows := iterator.next():
                    for row in rows:
                        source, version = row["source_id"], row["source_version"]
                        if type(source) is not int or type(version) is not int or source < 1 or version < 1:
                            raise RuntimeError("Invalid projection source metadata")
                        versions.setdefault(source, set()).add(version)
            finally:
                iterator.close()
        result[table] = {
            source: next(iter(found)) if len(found) == 1 else sorted(found)
            for source, found in versions.items()
        }
    return result


class ProjectionInventory:
    def __init__(self, marker):
        self.marker = marker
        namespace(marker)

    async def __call__(self, space):
        if space != self.marker.split(":")[0]:
            raise AppException(ErrorCode.FORBIDDEN)

        def read():
            client = st.vector(get_settings())
            try:
                return inventory(client, self.marker)
            finally:
                client.close()

        try:
            return await asyncio.to_thread(read)
        except AppException:
            raise
        except Exception as exc:
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "无法核验索引清单，请稍后重试") from exc

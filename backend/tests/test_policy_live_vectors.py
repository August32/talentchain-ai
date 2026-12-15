"""Real Standard Milvus adapter exercise; synthetic reserved IDs, exact cleanup."""

import os
import secrets

import pytest

from app.ai.milvus_init import STANDARD_SPACE, deterministic_text_vector, physical_collection
from app.ai.rag.index import SYNTHETIC_MODEL, PolicyVectorIndex


@pytest.mark.skipif(os.getenv("TC_POLICY_VECTOR") != "1", reason="requires coordinator-started Standard")
async def test_real_policy_projection_publish_verify_search_delete():
    adapter = PolicyVectorIndex()
    collection = physical_collection("col_policy_chunks", 1)
    key = 10**12 + secrets.randbelow(10**12)
    filter_ = f"policy_version_id == {key} or id == {key}"
    assert await adapter.call("query", collection_name=collection, filter=filter_,
                              output_fields=["id"], consistency_level="Strong") == []
    row = dict(id=key, source_id=key, source_version=1, scope_key=STANDARD_SPACE,
               model_version=SYNTHETIC_MODEL, chunk_version=1, document_id=key,
               policy_version_id=key, visibility="public", valid_from=1577836800,
               valid_to=0, embedding=deterministic_text_vector("合成制度培训十小时"))
    try:
        await adapter.publish(collection, key, [row])
        await adapter.verify(collection, key, [key], SYNTHETIC_MODEL)
        assert await adapter.search(collection, row["embedding"], [key]) == [key]
        await adapter.publish(collection, key, [row])
        await adapter.verify(collection, key, [key], SYNTHETIC_MODEL)
    finally:
        await adapter.call("delete", collection_name=collection, filter=f"policy_version_id == {key}")
        assert await adapter.call("query", collection_name=collection, filter=filter_,
                                  output_fields=["id"], consistency_level="Strong") == []

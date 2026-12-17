"""Run blocking Milvus operations off the ASGI event loop."""

import asyncio

from app.ai.milvus_init import get_milvus_client
from app.core.config import get_settings


class VectorStore:
    async def call(self, method, **kwargs):
        def run():
            from app.services.model_routes.indexes import collection

            if "collection_name" in kwargs:
                kwargs["collection_name"] = collection(kwargs["collection_name"])
            s = get_settings()
            client = get_milvus_client(s.milvus_host, s.milvus_port, s.milvus_db_name)
            try:
                return getattr(client, method)(**kwargs, timeout=15)
            finally:
                client.close()

        return await asyncio.to_thread(run)

    async def search(self, collection, vector, *, filter="", limit=15, fields=None):
        hits = await self.call(
            "search",
            collection_name=collection,
            data=[vector],
            filter=filter,
            limit=limit,
            output_fields=fields or ["*"],
            search_params={"metric_type": "COSINE", "params": {"ef": max(64, limit)}},
        )
        return [{"score": float(h["distance"]), **h["entity"]} for h in hits[0]]

    async def query(self, collection, filter="", fields=None):
        return await self.call(
            "query", collection_name=collection, filter=filter, output_fields=fields or ["*"], limit=10000
        )

    async def upsert(self, collection, rows, *, auto_id=False):
        if rows:
            await self.call("insert" if auto_id else "upsert", collection_name=collection, data=rows)

    async def delete(self, collection, filter):
        await self.call("delete", collection_name=collection, filter=filter)


def get_vectors():
    return VectorStore()

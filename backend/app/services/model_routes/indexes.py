"""Separate real vector collections; never relabel or overwrite synthetic vectors."""

import asyncio
import hashlib

from app.core.model_runtime_config import MODELS, mode


def collection(name):
    suffix = "_real_" + hashlib.sha256(MODELS["embedding"].encode()).hexdigest()[:8]
    if mode() == "real" and (name.startswith("col_") or name.startswith("standard_m0_")):
        return name if name.endswith(suffix) else name + suffix
    return name


async def initialize():
    from app.ai.milvus_init import ensure_projections, init_milvus_collections
    from app.core.config import get_settings
    from app.core.standard import vector

    def run():
        client = vector(get_settings())

        class Namespaced:
            def __getattr__(self, name):
                method = getattr(client, name)
                if name not in (
                    "has_collection",
                    "load_collection",
                    "create_collection",
                    "describe_collection",
                    "list_indexes",
                    "create_index",
                    "get_load_state",
                ):
                    return method

                def invoke(*args, **kwargs):
                    if args:
                        args = (collection(args[0]), *args[1:])
                    if "collection_name" in kwargs:
                        kwargs["collection_name"] = collection(kwargs["collection_name"])
                    return method(*args, **kwargs)

                return invoke

        try:
            wrapped = Namespaced()
            init_milvus_collections(wrapped)
            ensure_projections(wrapped)
        finally:
            client.close()

    await asyncio.to_thread(run)

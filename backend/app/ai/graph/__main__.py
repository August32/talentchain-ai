"""Provision Standard projections after both Alembic upgrades."""

import argparse
import asyncio

from app.ai.graph import ensure_graph
from app.ai.milvus_init import ensure_projections
from app.core import standard as st
from app.core.config import get_settings
from app.core.readiness import migration_status


async def provision(*, initialize: bool):
    settings = get_settings()
    await st.check(settings)
    versions = await migration_status(settings)
    st.require(all(item["ready"] for item in versions.values()), "pending migrations")
    await ensure_graph(initialize=initialize)
    print("Graph constraints and indexes online")
    client = st.vector(settings)
    try:
        print("Ready:", ensure_projections(client))
    finally:
        client.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--initialize-empty-graph", action="store_true")
    asyncio.run(provision(initialize=parser.parse_args().initialize_empty_graph))

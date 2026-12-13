"""Run from backend with scripts/standard.ps1. Only fingerprints leave the process."""

import asyncio
import hashlib
import json
import socket
import sys
import time
import uuid
from pathlib import Path

from dotenv import dotenv_values
from pymilvus import MilvusClient
from redis import Redis
from sqlalchemy import MetaData, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.ai.milvus_init import ALL_COLLECTIONS, init_milvus_collections, physical_collection
from app.core import standard as st
from app.core.config import get_settings


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(rows):
    return digest(json.dumps(rows, sort_keys=True, default=str, ensure_ascii=False).encode())


async def lite():
    # Fixed local read targets, never reused by Standard connections.
    cfg = dotenv_values(st.ROOT / ".env")
    results = {}
    for name, port, db in [("MYSQL_DSN", 13306, "talent_core"), ("PG_DSN", 15432, "talent_analytics")]:
        url = make_url(cfg[name])
        st.require((url.host, url.port, url.database) == ("127.0.0.1", port, db), "Lite target changed")
        engine = create_async_engine(url)
        try:
            async with engine.connect() as conn:
                meta = MetaData()
                await conn.run_sync(meta.reflect)
                rows = {}
                for table in meta.tables.values():
                    data = await conn.stream(select(table))
                    rows[table.name] = sorted([fingerprint(tuple(row)) async for row in data])
                results[db] = [len(rows), fingerprint(rows)]
        finally:
            await engine.dispose()
    with Redis.from_url("redis://127.0.0.1:16379/0", socket_timeout=5) as cache:
        keys = {k.hex(): [digest(cache.dump(k) or b""), cache.pexpiretime(k)] for k in cache.scan_iter()}
        results["redis"] = [len(keys), fingerprint(keys)]
    m = MilvusClient(uri="http://127.0.0.1:19530", db_name="talentchain_2026", timeout=15)
    try:
        collections = {}
        for name in m.list_collections():
            opts = dict(filter="", consistency_level="Strong")
            rows = m.query(name, output_fields=["*"], limit=16384, **opts)
            count = m.query(name, output_fields=["count(*)"], **opts)[0]["count(*)"]
            st.require(count == len(rows), "incomplete vector snapshot")
            collections[name] = sorted(
                fingerprint({k: v.tolist() if hasattr(v, "tolist") else v for k, v in r.items()})
                for r in rows
            )
        results["milvus"] = [
            len(collections),
            sum(map(len, collections.values())),
            fingerprint(collections),
        ]
    finally:
        m.close()
    files = {p.as_posix(): digest(p.read_bytes()) for p in (st.ROOT / "storage").rglob("*") if p.is_file()}
    results["storage"] = [len(files), fingerprint(files)]
    return results


async def probe(s):
    run = "probe_" + uuid.uuid4().hex
    for dsn in (s.mysql_dsn, s.pg_dsn):
        engine = create_async_engine(dsn)
        table = st.marks
        query = select(table.c.key_id).where(table.c.key_id == run)
        try:
            async with engine.begin() as conn:
                await conn.execute(table.insert().values(key_id=run))
                st.require(await conn.scalar(query) == run, "row readback")
                await conn.execute(table.delete().where(table.c.key_id == run))
            async with engine.connect() as conn:
                st.require(await conn.scalar(query) is None, "row cleanup")
        finally:
            await engine.dispose()
    with Redis.from_url(s.redis_url, decode_responses=True) as cache:
        key, queue = st.PREFIX + run, st.PREFIX + "queue:" + run
        try:
            st.require(cache.set(key, run, nx=True, ex=120) and cache.get(key) == run, "cache readback")
            cache.rpush(queue, run)
            st.require(cache.lpop(queue) == run, "queue readback")
        finally:
            cache.delete(key, queue)
        st.require(cache.exists(key, queue) == 0, "cache cleanup")
    m = st.vector(s)
    try:
        init_milvus_collections(m)
        legacy = set(ALL_COLLECTIONS)
        projections = {physical_collection(name, 1) for name in legacy}
        st.require(set(m.list_collections()) in (legacy, legacy | projections), "collections")
        m.create_database(run)
        try:
            m.use_database(run)
            m.create_collection(collection_name=run, dimension=1024, metric_type="COSINE")
            try:
                row = {"id": 1, "vector": [1.0] + [0.0] * 1023}
                st.require(m.list_indexes(run), "missing vector index")
                for cycle in ("initial", "restored"):
                    m.insert(run, row)
                    hits = m.search(run, data=[row["vector"]], limit=1, consistency_level="Strong")
                    st.require(hits[0][0]["id"] == 1, f"vector search {cycle}")
                    m.delete(run, ids=[1])
                    st.require(not m.get(run, ids=[1], consistency_level="Strong"), "vector deletion")
            finally:
                m.drop_collection(run)
        finally:
            m.use_database(s.milvus_db_name)
            m.drop_database(run)
        st.require(run not in m.list_databases(), "vector cleanup")
    finally:
        m.close()
    path = st.STORE / run
    with path.open("x") as f:
        f.write(run)
    try:
        st.require(path.read_text() == run, "file readback")
    finally:
        path.unlink()
    st.require(not path.exists(), "file cleanup")
    return run


async def main():
    s = get_settings()
    action = sys.argv[1]
    mode = sys.argv[2].lower() if len(sys.argv) > 2 else "core"
    if action in ("up", "init"):
        for port in (23306, 25432, 26379, 29530):
            for attempt in range(60):
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=1):
                        break
                except OSError:
                    if attempt == 59:
                        raise
                    time.sleep(1)
    if action == "init":
        await st.check(s, initial=True)
    await st.check(s)
    from app.core.readiness import check_graph, check_queue, migration_status

    versions = await migration_status(s)
    print("Migration status:", json.dumps(versions))
    if not all(item["ready"] for item in versions.values()):
        print("Business services unavailable until both database branches are migrated.")
    await check_queue(s)
    print("Redis Streams delivery, reclaim and acknowledgement OK")
    if mode in ("graph", "full"):
        await check_graph(60 if action == "up" else 0)
        print("Neo4j authenticated Bolt connection OK")
    if mode in ("workflow", "full"):
        from workflow import verify
        verify(wait=action == "up")
    if action == "probe":
        before = await lite()
        run = await probe(s)
        await st.check(s)
        after = await lite()
        print(json.dumps(dict(run=run, before=before, after=after)))
        st.require(before == after, "Lite changed during probe")
    print("Standard isolation OK")


if __name__ == "__main__":
    asyncio.run(main())

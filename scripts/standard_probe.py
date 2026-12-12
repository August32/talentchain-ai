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
from app.ai.milvus_init import ALL_COLLECTIONS, init_milvus_collections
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
        st.require(set(m.list_collections()) == set(ALL_COLLECTIONS), "collections")
        m.create_collection(collection_name=run, dimension=1024, metric_type="COSINE")
        try:
            m.insert(run, {"id": 1, "vector": [1.0] + [0.0] * 1023})
            st.require(len(m.get(run, ids=[1], consistency_level="Strong")) == 1, "vector readback")
        finally:
            m.drop_collection(run)
        st.require(not m.has_collection(run), "vector cleanup")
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

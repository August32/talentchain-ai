"""Opt-in local integration drills. Do not write real Standard business records."""

import os
import secrets
import time
from datetime import timedelta
from types import SimpleNamespace

import boto3
import pytest
from botocore.config import Config
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core import standard as st
from app.core.config import get_settings
from app.core.exceptions import AppException
from app.models.records import utc_now
from app.services.storage_service import get_storage_provider
from app.services.tasks import backup
from app.services.tasks.drill import docker, local_only

pytestmark = pytest.mark.skipif(os.getenv("TC_BACKUP_DRILL") != "1", reason="isolated Docker drill")


async def test_restore_and_corruption():
    cfg = get_settings()
    await st.check(cfg)
    engines = [create_async_engine(d) for d in (cfg.mysql_dsn, cfg.pg_dsn)]
    key = secrets.token_hex(32)
    store = get_storage_provider()
    probe = store.save_bytes("resumes", "synthetic.txt", b"synthetic")
    path = backup.folder(key)
    try:
        async with AsyncSession(engines[0]) as db, AsyncSession(engines[1]) as pg:
            data = await backup.snapshot(db, pg, key, 1)
        assert data["files"]["storage/" + probe] == backup.checksum(store.resolve_safe_path(probe))
        entry = path / "storage" / probe
        entry.write_bytes(b"bad")
        with pytest.raises(RuntimeError, match="damaged"):
            await backup.restore(path, data["checksum"])
        entry.write_bytes(b"synthetic")
        assert await backup.restore(path, data["checksum"]) == data
        b = SimpleNamespace(
            backup_key=key,
            checksum=data["checksum"],
            snapshots={},
            expires_at=utc_now() + timedelta(days=1),
        )
        with pytest.raises(RuntimeError, match="not due"):
            backup.expire(b)
        b.expires_at = utc_now()
        backup.expire(b)
        assert not path.exists() and b.snapshots["expired"]
    finally:
        store.resolve_safe_path(probe).unlink(missing_ok=True)
        for engine in engines:
            await engine.dispose()


def test_s3(monkeypatch):
    local_only()
    st.validate(get_settings())
    access, secret = secrets.token_hex(10), secrets.token_hex(20)
    image = "sha256:648817f3b321ec7a2f86c594ba468fa19eff8ee3ac17a07c03acf7a8a35fda33"
    cid = docker(
        "run",
        "--pull=never",
        "--rm",
        "-d",
        "-p",
        "127.0.0.1::9000",
        "-e",
        "MINIO_ROOT_USER",
        "-e",
        "MINIO_ROOT_PASSWORD",
        image,
        "server",
        "/data",
        env={**os.environ, "MINIO_ROOT_USER": access, "MINIO_ROOT_PASSWORD": secret},
    )
    try:
        endpoint = "http://" + docker("port", cid, "9000")
        assert endpoint.startswith("http://127.0.0.1:")
        for k, v in dict(
            TC_STORAGE="s3", TC_S3_ENDPOINT=endpoint, TC_S3_ACCESS=access, TC_S3_SECRET=secret
        ).items():
            monkeypatch.setenv(k, v)
        c = boto3.client(
            "s3",
            endpoint_url=endpoint,
            aws_access_key_id=access,
            aws_secret_access_key=secret,
            region_name="us-east-1",
            config=Config(proxies={}, request_checksum_calculation="when_required"),
        )
        bucket = "tc-standard-m0"
        time.sleep(2)
        c.create_bucket(Bucket=bucket)
        marker = dict(Bucket=bucket, Key="tc/standard/m0/.space")
        c.put_object(**marker, Body=b"other")
        with pytest.raises(AppException):
            get_storage_provider()
        c.put_object(**marker, Body=st.secrets()["STD_MARK"].encode())
        storage = get_storage_provider()
        key = storage.save_bytes("policies", "synthetic.txt", b"hello")
        assert list(storage.keys()) == [key] and storage.read_bytes(key) == b"hello"
        with pytest.raises(AppException):
            storage.read_bytes("../.space")
        c.put_object(Bucket=bucket, Key=storage.object_key(key), Body=b"bad")
        with pytest.raises(AppException):
            storage.read_bytes(key)
        c.delete_object(Bucket=bucket, Key=storage.object_key(key))
        assert not list(storage.keys())
    finally:
        docker("stop", "-t", "2", cid)

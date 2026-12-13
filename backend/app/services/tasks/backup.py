"""Standard-only logical snapshots. No caller-supplied paths or restore targets."""

import asyncio
import hashlib
import hmac
import json
import re
import shutil
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import column, func, select, table
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import standard as st
from app.core.config import get_settings
from app.models import MySQLBase, PgSQLBase
from app.models.governance import BackupManifest, ModelRoute, PromptVersion, Task, WorkflowVersion
from app.models.mysql_models import User
from app.models.pgsql_models import ChatSession
from app.models.records import utc_now
from app.models.talent_history import ExecutionReceipt
from app.services.storage_service import get_storage_provider

from .drill import disposable, docker, local_only
from .ledger import due

ROOT = st.STORE.parent / "backups"
PROMPTS = st.ROOT / "backend/app/ai/prompts"
SOURCES = {"mysql": ("tcstd_m0-mysql-1", MySQLBase), "pgsql": ("tcstd_m0-pg-1", PgSQLBase)}


def folder(key):
    st.require(re.fullmatch("[a-f0-9]{64}", key) and ROOT.resolve(strict=True) == ROOT, "backup root")
    path = ROOT / key
    st.require(path.resolve() == path, "redirected backup")
    return path


def signature(data):
    return hmac.new(st.secrets()["STD_JWT"].encode(), b"backup-v1:" + data, "sha256").hexdigest()


def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def inventory(path):
    entries = {}
    for p in path.rglob("*"):
        st.require(p.resolve() == p, "redirected backup entry")
        if p.is_file() and p != path / "manifest.json":
            entries[p.relative_to(path).as_posix()] = checksum(p)
    return entries


def verify(path, expected=None):
    st.require(path.resolve() == path, "redirected directory")
    index = path / "manifest.json"
    st.require(index.resolve() == index, "redirected manifest")
    data = json.loads(index.read_bytes())
    sig = data.pop("checksum")
    raw = json.dumps(data, sort_keys=True).encode()
    st.require(
        hmac.compare_digest(signature(raw), sig) and (expected is None or sig == expected),
        "manifest mismatch",
    )
    st.require(data["backup_key"] == path.name and data["files"] == inventory(path), "damaged backup")
    return dict(data, checksum=sig)


def transfer(branch, cid, path, restore=False):
    local_only()
    if not restore:
        project = docker("inspect", "-f", '{{index .Config.Labels "com.docker.compose.project"}}', cid)
        st.require(project == "tcstd_m0" and cid == SOURCES[branch][0], "wrong source")
    if branch == "mysql":
        args = [
            "sh",
            "-ec",
            'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot drill'
            if restore
            else 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump --single-transaction '
            "--skip-lock-tables --no-tablespaces --set-gtid-purged=OFF --hex-blob -ustd_app std_core",
        ]
    elif restore:
        args = [
            "pg_restore",
            "-U",
            "postgres",
            "-d",
            "drill",
            "--no-owner",
            "--no-privileges",
            "--exit-on-error",
        ]
    else:
        args = ["pg_dump", "-U", "std_owner", "-Fc", "-d", "std_analytics"]
    with path.open("rb" if restore else "xb") as f:
        subprocess.run(
            ["docker", "exec", "-i", cid, *args],
            stdin=f if restore else subprocess.DEVNULL,
            stdout=subprocess.DEVNULL if restore else f,
            check=True,
            timeout=240,
        )


async def stats(db, base, check_sequences=False):
    rows = {}
    for name, t in base.metadata.tables.items():
        count, maximum = (await db.execute(select(func.count(), func.max(t.c.id)))).one()
        rows[name] = [count, maximum]
        if check_sequences and maximum:
            if base is PgSQLBase:
                seq = table("pg_sequences", column("sequencename"), column("last_value"))
                value = await db.scalar(
                    select(seq.c.last_value).where(seq.c.sequencename == name + "_id_seq")
                )
                st.require(value is not None and value >= maximum, "sequence " + name)
            else:
                meta = table(
                    "TABLES",
                    column("AUTO_INCREMENT"),
                    column("TABLE_SCHEMA"),
                    column("TABLE_NAME"),
                    schema="information_schema",
                )
                value = await db.scalar(
                    select(meta.c.AUTO_INCREMENT).where(
                        meta.c.TABLE_SCHEMA == "drill", meta.c.TABLE_NAME == name
                    )
                )
                st.require(value and value > maximum, "auto increment " + name)
    return rows


async def versions(db, model, field):
    return {str(r.id): getattr(r, field) for r in (await db.scalars(select(model))).all()}


def files(path):
    storage = get_storage_provider()
    for name in storage.keys():
        target = path / "storage" / name
        st.require(target.resolve().is_relative_to(path / "storage"), "file key")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(storage.read_bytes(name))
    (path / "prompts").mkdir()
    for p in PROMPTS.glob("*.yaml"):
        shutil.copyfile(p, path / "prompts" / p.name)
    shutil.copyfile(PROMPTS.parent / "vanna_engine/seed_samples.json", path / "seed_samples.json")
    return inventory(path)


async def snapshot(db, pg, key, retention):
    settings = get_settings()
    st.validate(settings)
    path = folder(key)
    if path.exists():
        return await asyncio.to_thread(verify, path)
    with TemporaryDirectory(dir=ROOT) as staging:
        work = Path(staging) / key
        work.mkdir()
        times = {"consistent_across_databases": False, "version": 1}
        watermarks = {}
        for branch, (cid, base) in SOURCES.items():
            times[branch] = utc_now().isoformat()
            await asyncio.to_thread(transfer, branch, cid, work / branch)
            watermarks[branch] = await stats(db if branch == "mysql" else pg, base)
        pending = (
            await db.scalars(select(Task).where(Task.status.not_in(["cancelled", "succeeded"])))
        ).all()
        data = dict(
            backup_key=key,
            snapshots=times,
            watermarks=watermarks,
            checkpoints={str(t.id): t.checkpoint_ref for t in pending},
            pending_tasks={str(t.id): t.status for t in pending},
            model_versions={
                "routes": await versions(db, ModelRoute, "model_name"),
                "defaults": {k: v for k, v in settings.model_dump().items() if k.endswith("_model")},
            },
            template_versions=await versions(db, PromptVersion, "version_no"),
            workflow_versions=await versions(db, WorkflowVersion, "version_no"),
            index_sources={
                "vector": "policy_chunks,talent_archives,positions,exam_questions,seed_samples.json",
                "graph": "relation_evidence,sync_states",
                "rebuild_required": True,
            },
            expires_at=(utc_now() + timedelta(days=retention)).isoformat(),
            files=await asyncio.to_thread(files, work),
        )
        data["checksum"] = signature(json.dumps(data, sort_keys=True).encode())
        (work / "manifest.json").write_text(json.dumps(data), encoding="utf8")
        await asyncio.to_thread(verify, work)
        work.rename(path)
        return data


async def restore(path, expected):
    """Import only a verified private copy into newly allocated disposable containers."""
    with TemporaryDirectory(dir=ROOT) as tmp:
        copy = Path(tmp) / path.name
        await asyncio.to_thread(shutil.copytree, path, copy, symlinks=True)
        data = await asyncio.to_thread(verify, copy, expected)
        for branch, (_, base) in SOURCES.items():
            async with disposable(branch) as (cid, engine):
                await asyncio.to_thread(transfer, branch, cid, copy / branch, True)
                async with AsyncSession(engine) as db:
                    marker = await db.scalar(select(st.marks.c.key_id))
                    st.require(marker == st.secrets()["STD_MARK"], "snapshot space mismatch")
                    actual = await stats(db, base, True)
                    st.require(actual == data["watermarks"][branch], "row count or watermark mismatch")
                    if branch == "mysql":
                        users = set(await db.scalars(select(User.id)))
                        st.require(set(await db.scalars(select(Task.actor_id))) <= users, "task owners")
                        tasks = set(await db.scalars(select(Task.id)))
                        pending = {
                            str(t.id): t.status
                            for t in (
                                await db.scalars(
                                    select(Task).where(Task.status.not_in(["cancelled", "succeeded"]))
                                )
                            ).all()
                        }
                        st.require(pending == data["pending_tasks"], "pending tasks")
                        points = {
                            str(t.id): t.checkpoint_ref
                            for t in (await db.scalars(select(Task))).all()
                            if str(t.id) in pending
                        }
                        st.require(points == data["checkpoints"], "checkpoints")
                    else:
                        st.require(
                            set(await db.scalars(select(ChatSession.user_id))) <= users, "chat owners"
                        )
                        refs = set(await db.scalars(select(ExecutionReceipt.task_id)))
                        st.require(refs <= tasks, "unmatched execution receipts")
        return data


def expire(b):
    st.require(b.expires_at and due(b.expires_at), "not due")
    path = folder(b.backup_key)
    if path.exists():
        verify(path, b.checksum)
        shutil.rmtree(path)
    b.snapshots = {**b.snapshots, "expired": True}


def handler(mysql):
    async def apply(pg, task, item, key):
        async with mysql() as db:
            if task.task_type == "backup":
                b = await db.scalar(select(BackupManifest).where(BackupManifest.backup_key == key))
                if not b:
                    data = await snapshot(db, pg, key, item["retention_days"])
                    data["expires_at"] = datetime.fromisoformat(data["expires_at"])
                    b = BackupManifest(**data)
                    db.add(b)
                    await db.commit()
                else:
                    await asyncio.to_thread(verify, folder(key), b.checksum)
            else:
                b = await db.get(BackupManifest, item["backup_id"], with_for_update=True)
                st.require(b and b.checksum == item["checksum"], "backup mismatch")
                path = folder(b.backup_key)
                if task.task_type == "expire":
                    if not b.snapshots.get("expired"):
                        await asyncio.to_thread(expire, b)
                        await db.commit()
                else:
                    await asyncio.to_thread(verify, path, b.checksum)
                    if task.task_type == "restore_drill":
                        await restore(path, b.checksum)
            return f"backup:{b.id}:{task.task_type}"

    return apply

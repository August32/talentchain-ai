"""Durable per-file resume imports; Redis is never the source of truth."""

import asyncio
import hashlib
import json

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import ControlEvent, Task
from app.models.pgsql_models import GrowthEvent, TalentArchive
from app.models.records import utc_now
from app.models.talent_history import AnalyticsEvent, ExecutionReceipt
from app.services.tasks.ledger import digest


async def authorize_import(ctx, defaults):
    from app.models.governance import AuthEpoch
    from app.models.mysql_models import User
    from app.services.access.engine import ObjectRef

    actor = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    epoch = await ctx.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == ctx.user.user_id))
    if not actor or actor.deleted_at or not actor.is_active or epoch != ctx.user.auth_epoch:
        raise AppException(ErrorCode.FORBIDDEN)
    if ctx.access is not None:
        # Shared actor/epoch barrier permits recheck_access on its independent
        # connection; the import task/receipt rows provide mutation serialization.
        await ctx.access.refresh()
        if ctx.access.admin:
            raise AppException(ErrorCode.FORBIDDEN)
        await ctx.access.authorize("talent_archive", "edit", ObjectRef(dept_id=defaults.get("dept_id")))
    else:
        if actor.role_code not in ("hr", "admin"):
            raise AppException(ErrorCode.FORBIDDEN)
        ctx.check_dept(defaults.get("dept_id"))
    await ctx.recheck_access()


async def create_import(ctx, task_key, files, defaults, preference, explicit_fields=()):
    await authorize_import(ctx, defaults)
    from app.services.storage_service import get_storage_provider

    sources = []
    for name, path in files:
        raw = await asyncio.to_thread(get_storage_provider().read_bytes, path)
        sources.append({"filename": name, "path": path, "sha256": hashlib.sha256(raw).hexdigest()})
    task = Task(
        task_key=task_key,
        task_type="talent_import",
        actor_id=ctx.user.user_id,
        auth_epoch=ctx.user.auth_epoch,
        status="queued",
        stage="uploaded",
        progress=0,
        attempts=0,
        lease_no=0,
        plan={
            "space": ctx.access.space if ctx.access else "legacy",
            "files": sources,
            "defaults": defaults,
            "preference": preference,
            "explicit_fields": sorted(explicit_fields),
            "items": [],
        },
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    ctx.mysql.add(
        ControlEvent(
            event_key="talent-import:" + str(task.id),
            action="talent_import",
            object_type="task",
            object_id=task.id,
            source_version=1,
            payload_ref=f"task:{task.id}",
        )
    )
    await ctx.mysql.commit()
    return task


async def get_import(ctx, task_key, *, lock=False):
    stmt = select(Task).where(Task.task_key == task_key, Task.task_type == "talent_import")
    if lock:
        stmt = stmt.with_for_update()
    task = await ctx.mysql.scalar(stmt.execution_options(populate_existing=True))
    if task is None:
        raise AppException(ErrorCode.NOT_FOUND)
    if task.actor_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN)
    if task.auth_epoch != ctx.user.auth_epoch:
        raise AppException(ErrorCode.FORBIDDEN, "导入授权已失效")
    if task.plan["space"] != (ctx.access.space if ctx.access else "legacy"):
        raise AppException(ErrorCode.FORBIDDEN)
    await authorize_import(ctx, task.plan["defaults"])
    for item in task.plan.get("items", []):
        if item.get("talent_id"):
            await ctx.talent(item["talent_id"])
    return task


async def import_progress(ctx, task_key):
    task = await get_import(ctx, task_key)
    items = task.plan.get("items", [])
    # Check current visibility before disclosing filenames/results from old tasks.
    for item in items:
        if item.get("talent_id"):
            await ctx.talent(item["talent_id"])
    return {
        "task_id": task.task_key,
        "total": len(task.plan["files"]),
        "done": sum(i["result_status"] != "failed" for i in items),
        "failed": sum(i["result_status"] == "failed" for i in items),
        "hitl_count": sum(i["result_status"] == "awaiting_approval" for i in items),
        "status": "completed" if task.status == "succeeded" else "processing",
        "items": items,
    }


async def _file(ctx, task, index):
    from app.services.access.engine import ObjectRef
    from app.services.talent_service import (
        archive_before_snapshot,
        extract_text,
        parse_archive,
        snapshots,
    )

    file = task.plan["files"][index]
    key = f"talent-import:{task.id}:{index}"
    from app.services.storage_service import get_storage_provider

    raw = await asyncio.to_thread(get_storage_provider().read_bytes, file["path"])
    if hashlib.sha256(raw).hexdigest() != file["sha256"]:
        raise AppException(ErrorCode.VERSION_CONFLICT, "导入原件已改变，拒绝复用旧任务")
    stamp = digest({"file": file, "defaults": task.plan["defaults"]})
    receipt = await ctx.pg.scalar(select(ExecutionReceipt).where(ExecutionReceipt.execution_key == key))
    if receipt:
        if receipt.input_hash != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        item = json.loads(receipt.result_ref)
        await ctx.talent(item["talent_id"])
        return {"filename": file["filename"], **item}
    defaults = dict(task.plan["defaults"])
    if ctx.access is not None:
        # Shared actor/epoch barrier permits recheck_access on its independent
        # connection; the import task/receipt rows provide mutation serialization.
        await ctx.access.refresh()
        await ctx.access.authorize("talent_archive", "edit", ObjectRef(dept_id=defaults.get("dept_id")))
    prepared = task.plan.get("prepared", {}).get(str(index))
    if prepared is None:
        text = await extract_text(file["path"], ctx.gateway("skill_resume_parse", "archive_parser"))
        state = await parse_archive(ctx, text, task.plan["preference"])
        await ctx.recheck_access()
        prepared = {"state": state, "provenance": getattr(text, "provenance", {})}
        task.plan = {**task.plan, "prepared": {**task.plan.get("prepared", {}), str(index): prepared}}
        await ctx.mysql.commit()
        task = await get_import(ctx, task.task_key, lock=True)
    state = prepared["state"]
    extracted = state["extracted"]
    data = {
        **extracted["basic_info"],
        **defaults,
        "profile_tags": {**extracted["profile_tags"], "import_source": prepared["provenance"]},
        "work_experiences": extracted["work_experiences"],
        "project_experiences": extracted["project_experiences"],
        "ai_summary": extracted["ai_summary"],
        "resume_file_path": file["path"],
    }
    await snapshots(ctx, data)
    if ctx.access is not None:
        await ctx.access.authorize("talent_archive", "edit", ObjectRef(dept_id=data.get("dept_id")))
    if state["duplicate_id"]:
        existing = await ctx.talent(state["duplicate_id"], lock=True)
        for field in ("person_status", "dept_id", "job_id"):
            if field not in task.plan["explicit_fields"]:
                data.pop(field, None)
                if field.endswith("_id"):
                    data.pop(field.replace("_id", "_name"), None)
        data = {k: v for k, v in data.items() if v is not None}
        from app.services import workflow_service

        frozen = prepared.get("approval")
        if frozen is None:
            frozen = {
                "talent_id": existing.id,
                "payload": {
                    "primary_talent_id": existing.id,
                    "duplicate_talent_id": None,
                    "before": archive_before_snapshot(existing, data),
                    "after": data,
                },
                "title": f"疑似重复人才档案合并确认：{existing.full_name}",
                "reason": "持久导入检测到疑似重复，须HR核对后审批",
            }
            prepared = {**prepared, "approval": frozen}
            task.plan = {**task.plan, "prepared": {**task.plan.get("prepared", {}), str(index): prepared}}
            await ctx.mysql.commit()
            task = await get_import(ctx, task.task_key, lock=True)
        approval = await workflow_service.create_approval(
            ctx,
            "archive_merge",
            frozen["talent_id"],
            frozen["payload"],
            frozen["title"],
            frozen["reason"],
            idempotency_key=key,
        )
        # The deterministic approval key lets recovery find the same committed approval.
        await ctx.mysql.commit()
        item = {"result_status": "awaiting_approval", "approval_id": approval.id, "talent_id": existing.id}
    else:
        row = TalentArchive(**data)
        ctx.pg.add(row)
        await ctx.pg.flush()
        ctx.pg.add(
            GrowthEvent(
                talent_id=row.id,
                event_type="archive_created",
                event_title="人才档案创建",
                snapshot_json={"import_key": key},
            )
        )
        from app.services.talents.profile_versions import capture_profile
        from app.services.versions import capture

        await capture(ctx.pg, "archive", row, ctx.user.user_id, "持久导入")
        await capture_profile(ctx, row)
        ctx.pg.add(
            AnalyticsEvent(
                event_key=key + ":index",
                action="talent_index",
                object_type="archive",
                object_id=row.id,
                source_version=row.row_version,
                payload_ref=f"archive:{row.id}",
            )
        )
        item = {"result_status": "completed", "talent_id": row.id}
    await ctx.recheck_access()
    ctx.pg.add(
        ExecutionReceipt(
            execution_key=key,
            task_id=task.id,
            approved_version=1,
            input_hash=stamp,
            result_ref=json.dumps(item),
            effective_at=utc_now(),
        )
    )
    await ctx.pg.commit()
    return {"filename": file["filename"], **item}


async def run_import(ctx, task_key):
    """Caller owns fresh sessions and identity; safe to call after process restart."""
    task = await get_import(ctx, task_key, lock=True)
    if task.status in ("succeeded", "cancelled"):
        return
    await ctx.skill("skill_resume_parse")
    for index in range(len(task.plan["files"])):
        task = await get_import(ctx, task_key, lock=True)
        if index < len(task.plan.get("items", [])):
            continue
        # Keep the task row lock until the PG result exists. Replay uses the PG receipt
        # if interruption occurs before this MySQL checkpoint commits.
        try:
            item = await _file(ctx, task, index)
        except AppException as error:
            if error.code not in (
                ErrorCode.INVALID_PARAMS,
                ErrorCode.FILE_LIMIT_EXCEEDED,
                ErrorCode.UNSUPPORTED_FILE_TYPE,
            ):
                raise
            await ctx.pg.rollback()
            await ctx.mysql.rollback()
            task = await get_import(ctx, task_key, lock=True)
            item = {
                "filename": task.plan["files"][index]["filename"],
                "result_status": "failed",
                "error_msg": "材料无法解析，请核验原件后重新上传",
            }
        task = await get_import(ctx, task_key, lock=True)
        task.plan = {**task.plan, "items": [*task.plan.get("items", [])[:index], item]}
        task.progress = int((index + 1) * 100 / len(task.plan["files"]))
        task.status, task.stage = "running", "importing"
        await ctx.mysql.commit()
    task = await get_import(ctx, task_key, lock=True)
    task.status, task.stage, task.progress = "succeeded", "completed", 100
    await ctx.mysql.commit()

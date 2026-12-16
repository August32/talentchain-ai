"""Append-only business snapshots. Restores are new drafts, never history edits."""

import hashlib
from datetime import timedelta

import anyio
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import (
    AccessMutationReceipt,
    CourseVersion,
    FileObject,
    PolicyVersion,
    PositionVersion,
    Task,
    WeightVersion,
)
from app.models.mysql_models import KBDocument, Position, TrainingCourse
from app.models.pgsql_models import TalentArchive
from app.models.records import utc_now
from app.models.talent_history import ArchiveVersion
from app.services.access.engine import ObjectRef
from app.services.storage_service import get_storage_provider
from app.services.tasks.ledger import digest

REGISTRY = {
    "archive": (TalentArchive, ArchiveVersion, "talent_id", "current_archive_id", "talent_archive"),
    "position": (Position, PositionVersion, "position_id", "current_version_id", "position_matching"),
    "weights": (Position, WeightVersion, "position_id", "current_weight_id", "position_matching"),
    "course": (TrainingCourse, CourseVersion, "course_id", "current_version_id", "training"),
    "policy": (KBDocument, PolicyVersion, "document_id", "current_version_id", "policy_kb"),
}
FIELDS = {
    "archive": (
        "full_name",
        "gender",
        "birth_year",
        "phone",
        "email",
        "highest_education",
        "school_name",
        "major",
        "work_years",
        "talent_level",
        "potential_grade",
        "person_status",
        "dept_id",
        "dept_name",
        "job_id",
        "job_name",
        "user_id",
        "profile_tags",
        "work_experiences",
        "project_experiences",
        "ai_summary",
        "resume_file_path",
        "radar_scores",
    ),
    "position": (
        "job_name",
        "job_category",
        "dept_id",
        "target_headcount",
        "min_education",
        "min_work_years",
        "jd_raw_text",
        "standard_radar_json",
        "required_skills_json",
        "required_qualifications_json",
    ),
    "course": (
        "course_title",
        "target_dimension",
        "target_level",
        "content_type",
        "resource_url",
        "duration_hours",
        "course_summary",
    ),
    "policy": ("doc_title", "file_path", "file_ext", "visibility_level"),
}
DEFAULT_WEIGHTS = {"skill_fit": 0.4, "experience_fit": 0.2, "assessment_fit": 0.2, "vector_score": 0.2}


def fail(message="版本已变化，请刷新后重试", code=ErrorCode.VERSION_CONFLICT):
    raise AppException(code, message)


def registry(kind):
    if kind not in REGISTRY:
        fail("不支持的版本对象类型", ErrorCode.INVALID_PARAMS)
    return REGISTRY[kind]


async def read_policy_file(path):
    return await anyio.to_thread.run_sync(get_storage_provider().read_bytes, path)


async def capture(db, kind, row, actor, reason="业务更新", *, weights=None, source="business"):
    _, model, foreign, pointer, _ = registry(kind)
    await db.flush()
    previous = await db.scalar(
        select(model)
        .where(getattr(model, foreign) == row.id)
        .order_by(model.version_no.desc())
        .with_for_update()
    )
    if kind == "weights":
        snapshot = weights or (previous.snapshot if previous else DEFAULT_WEIGHTS)
    else:
        snapshot = jsonable_encoder({field: getattr(row, field) for field in FIELDS[kind]})
    checksum = digest(snapshot)
    if previous and previous.content_hash == checksum:
        return previous
    now = utc_now()
    if previous:
        start = previous.valid_from
        if start.tzinfo is None:
            start = start.replace(tzinfo=now.tzinfo)
        now = max(now, start + timedelta(microseconds=1))
        previous.valid_to = now
    data = {
        foreign: row.id,
        "previous_id": previous.id if previous else None,
        "version_no": previous.version_no + 1 if previous else 1,
        "operator_id": actor,
        "reason": reason,
        "source": source,
        "changes": {
            key: {"before": previous.snapshot.get(key) if previous else None, "after": value}
            for key, value in snapshot.items()
            if not previous or previous.snapshot.get(key) != value
        },
        "snapshot": snapshot,
        "content_hash": checksum,
        "valid_from": now,
        "valid_to": None,
    }
    if kind == "position":
        data.update(
            headcount=row.target_headcount,
            requirements={
                "min_education": row.min_education,
                "min_work_years": float(row.min_work_years),
                "skills": row.required_skills_json,
                "qualifications": row.required_qualifications_json,
            },
            capability_template=row.standard_radar_json,
        )
    elif kind == "weights":
        data["weights"] = snapshot
    elif kind == "policy":
        content = await read_policy_file(row.file_path)
        file = await db.scalar(
            select(FileObject).where(FileObject.backend == "local", FileObject.object_key == row.file_path)
        )
        if file is None:
            file = FileObject(
                backend="local",
                object_key=row.file_path,
                size_bytes=len(content),
                checksum=hashlib.sha256(content).hexdigest(),
                status="ready",
            )
            db.add(file)
            await db.flush()
        elif file.checksum != hashlib.sha256(content).hexdigest():
            fail("制度源文件内容已改变，请重新上传")
        data.update(
            file_id=file.id, scope={"type": "all"}, visibility=row.visibility_level, status="active"
        )
    version = model(**data)
    db.add(version)
    await db.flush()
    setattr(row, pointer, version.id)
    return version


async def authorize(ctx, kind, row, action="read"):
    resource = registry(kind)[4]
    if ctx.access is None:
        fail("版本功能需要当前授权策略", ErrorCode.DEPENDENCY_UNAVAILABLE)
    if kind == "archive":
        if ctx.access.admin:
            fail("运维身份不能读取人才版本", ErrorCode.FORBIDDEN)
        obj = ctx.access.ref(row)
    elif kind in ("position", "weights"):
        obj = ObjectRef(dept_id=row.dept_id)
    else:
        obj = ObjectRef()
    if kind == "policy":
        from app.services.kb_service import authorize_policy

        levels = await authorize_policy(ctx, action)
        if row.visibility_level not in levels:
            fail("制度不可见", ErrorCode.FORBIDDEN)
    else:
        await ctx.access.authorize(resource, action, obj)


async def current(ctx, kind, object_id, action="read", lock=False):
    model, _, _, _, _ = registry(kind)
    db = ctx.pg if kind == "archive" else ctx.mysql
    row = await db.get(model, object_id, with_for_update=lock, populate_existing=True)
    if row is None or row.deleted_at:
        fail("对象不存在", ErrorCode.NOT_FOUND)
    await authorize(ctx, kind, row, action)
    return db, row


async def visible_snapshot(ctx, kind, row, snapshot):
    if kind == "archive":
        data = {k: v for k, v in snapshot.items() if k in FIELDS[kind] and k != "user_id"}
        data.update(await ctx.access.mask_values("talent_archive", "page", ctx.access.ref(row), data))
        return data
    if kind == "policy":
        return {k: v for k, v in snapshot.items() if k != "file_path"}
    return snapshot


async def list_versions(ctx, kind, object_id):
    db, row = await current(ctx, kind, object_id)
    _, model, foreign, pointer, _ = registry(kind)
    versions = (
        await db.scalars(
            select(model)
            .where(getattr(model, foreign) == row.id)
            .order_by(model.version_no.desc())
            .limit(100)
        )
    ).all()
    resource = registry(kind)[4]
    obj = (
        ctx.access.ref(row)
        if kind == "archive"
        else ObjectRef(dept_id=row.dept_id)
        if kind in ("position", "weights")
        else ObjectRef()
    )
    editable, _ = await ctx.access.effects(resource, "edit", obj)
    return {
        "object_type": kind,
        "object_id": row.id,
        "row_version": row.row_version,
        "can_restore": editable == {"allow"},
        "current_version_id": getattr(row, pointer),
        "items": [
            {
                "id": v.id,
                "version_no": v.version_no,
                "operator_id": v.operator_id,
                "source": v.source,
                "valid_from": v.valid_from,
                "valid_to": v.valid_to,
                "snapshot": await visible_snapshot(ctx, kind, row, v.snapshot),
            }
            for v in versions
        ],
    }


async def version_pair(ctx, kind, object_id, before_id, after_id):
    db, row = await current(ctx, kind, object_id)
    _, model, foreign, _, _ = registry(kind)
    result = []
    for vid in (before_id, after_id):
        v = await db.get(model, vid)
        if not v or getattr(v, foreign) != row.id:
            fail("版本不属于同一业务对象", ErrorCode.INVALID_PARAMS)
        result.append(await visible_snapshot(ctx, kind, row, v.snapshot))
    return {
        "object_type": kind,
        "object_id": row.id,
        "changes": [
            {"field": key, "before": result[0].get(key), "after": result[1].get(key)}
            for key in sorted(set(result[0]) | set(result[1]))
            if result[0].get(key) != result[1].get(key)
        ],
    }


async def restore_draft(ctx, kind, version_id, reason, if_match, key, path):
    _, model, foreign, _, _ = registry(kind)
    db = ctx.pg if kind == "archive" else ctx.mysql
    version = await db.get(model, version_id)
    if version is None:
        fail("版本不存在", ErrorCode.NOT_FOUND)
    _, row = await current(ctx, kind, getattr(version, foreign), "edit", True)
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", path, key or "")
    token, stamp = intent.fingerprint([kind, version_id, reason, if_match])
    old = await ctx.mysql.scalar(
        select(AccessMutationReceipt).where(AccessMutationReceipt.intent_hash == token).with_for_update()
    )
    if old:
        if old.request_digest != stamp:
            fail()
        task = await ctx.mysql.get(Task, old.result_id)
        return {
            "task_id": task.id,
            "status": task.status,
            "approval_ids": task.plan.get("approval_ids", []),
        }
    check_version(if_match, row.row_version)
    task = Task(
        task_key="restore:" + token,
        task_type="version_restore",
        actor_id=ctx.user.user_id,
        auth_epoch=ctx.user.auth_epoch,
        stage="restore_draft",
        status="paused",
        progress=0,
        attempts=0,
        lease_no=0,
        plan={
            "space": ctx.access.space,
            "object_type": kind,
            "object_id": row.id,
            "version_id": version_id,
            "snapshot": version.snapshot,
            "expected_version": row.row_version,
            "reason": reason,
            "approval_ids": [],
        },
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    if kind == "archive":
        from app.schemas.access import MASK_FIELDS
        from app.services.workflow_service import create_approval

        methods = await ctx.access.field_methods("talent_archive", "page", ctx.access.ref(row))
        if any(
            version.snapshot.get(field) != getattr(row, field) and methods.get(field) != "reveal"
            for field in MASK_FIELDS["talent_archive"]
        ):
            fail("恢复包含当前无权核对的敏感字段，请先取得相应权限", ErrorCode.FORBIDDEN)

        # Restoration cannot silently reassign an account, department or job.
        if any(version.snapshot.get(f) != getattr(row, f) for f in ("user_id", "dept_id", "job_id")):
            fail("历史归属与当前不同，请先通过组织治理核实归属")
        allowed = {
            "full_name",
            "phone",
            "email",
            "birth_year",
            "highest_education",
            "work_years",
            "potential_grade",
            "profile_tags",
            "work_experiences",
            "project_experiences",
            "ai_summary",
            "person_status",
        }
        after = {k: v for k, v in version.snapshot.items() if k in allowed}
        approval = await create_approval(
            ctx,
            "archive_merge",
            row.id,
            {"primary_talent_id": row.id, "duplicate_talent_id": None, "after": after},
            "恢复档案历史版本确认",
            "恢复草稿，请核对当前对象与历史差异",
        )
        approval.evidence_refs = {"restore_task_id": task.id, "expected_version": row.row_version}
        ids = [approval.id]
        if version.snapshot.get("talent_level") != row.talent_level:
            level = await create_approval(
                ctx,
                "level_change",
                row.id,
                {"talent_id": row.id, "new_level": version.snapshot["talent_level"]},
                "恢复历史能力等级确认",
                "恢复历史等级，需独立 HR 节点复核",
            )
            level.evidence_refs = {"restore_task_id": task.id}
            ids.append(level.id)
        task.plan = {**task.plan, "approval_ids": ids}
        task.status = "waiting_approval"
    ctx.mysql.add(
        AccessMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            space_key=ctx.access.space,
            actor_id=ctx.user.user_id,
            method="POST",
            canonical_path=path,
            result_type="version_restore",
            result_id=task.id,
            result_version=1,
        )
    )
    ctx.audit("restore_draft", kind, row.id, {})
    await ctx.save()
    return {"task_id": task.id, "status": task.status, "approval_ids": task.plan.get("approval_ids", [])}


async def apply_restore(ctx, task_id, if_match, key, path):
    task = await ctx.mysql.get(Task, task_id, with_for_update=True, populate_existing=True)
    if not task or task.task_type != "version_restore" or task.actor_id != ctx.user.user_id:
        fail("恢复草稿不存在", ErrorCode.NOT_FOUND)
    kind = task.plan["object_type"]
    if kind == "archive":
        fail("档案恢复必须完成审批", ErrorCode.WORKFLOW_REQUIRED)
    if task.auth_epoch != ctx.user.auth_epoch:
        fail("授权已变化，请重新创建恢复草稿", ErrorCode.FORBIDDEN)
    db, row = await current(ctx, kind, task.plan["object_id"], "edit", True)
    intent = Intent(ctx.access.space, ctx.user.user_id, "POST", path, key or "")
    token, stamp = intent.fingerprint([task_id, if_match])
    old = await ctx.mysql.scalar(
        select(AccessMutationReceipt).where(AccessMutationReceipt.intent_hash == token).with_for_update()
    )
    if old:
        if old.request_digest != stamp:
            fail()
        return {"task_id": task.id, "status": task.status}
    if task.status == "succeeded":
        return {"task_id": task.id, "status": task.status}
    check_version(if_match, row.row_version)
    if task.plan["expected_version"] != row.row_version:
        fail()
    await capture(db, kind, row, ctx.user.user_id, "恢复前基线")
    snapshot = task.plan["snapshot"]
    if kind == "weights":
        await capture(
            db, kind, row, ctx.user.user_id, task.plan["reason"], weights=snapshot, source="restore"
        )
    elif kind == "policy":
        from app.services.kb_service import restore_policy_index

        await restore_policy_index(ctx, row, snapshot)
        await capture(db, kind, row, ctx.user.user_id, task.plan["reason"], source="restore")
    else:
        if kind == "position" and snapshot.get("dept_id") != row.dept_id:
            fail("岗位历史归属不同，请先完成组织治理")
        for field in FIELDS[kind]:
            setattr(row, field, snapshot[field])
        if kind == "position":
            from app.services.match_service import index_job

            await index_job(ctx, row)
        await capture(db, kind, row, ctx.user.user_id, task.plan["reason"], source="restore")
    task.status, task.stage, task.progress = "succeeded", "restored_as_new_version", 100
    await ctx.mysql.flush()
    ctx.mysql.add(
        AccessMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            space_key=ctx.access.space,
            actor_id=ctx.user.user_id,
            method="POST",
            canonical_path=path,
            result_type="version_restore_apply",
            result_id=task.id,
            result_version=task.row_version,
        )
    )
    ctx.audit("restore_applied", kind, row.id, {})
    await ctx.save()
    return {"task_id": task.id, "status": task.status}

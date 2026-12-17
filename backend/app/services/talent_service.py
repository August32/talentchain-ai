import json
import logging
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.agents.archive_parser import parse_archive
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Department, HITLApproval, Notification, Position, User
from app.models.pgsql_models import GrowthEvent, TalentArchive
from app.schemas.talent import TalentDetailOut, TalentListItemOut, mask_phone
from app.services.context import Context, out
from app.services.privacy_service import redact_private
from app.services.talents.extraction import extract_text
from app.services.workflow_service import create_approval


def talent_out(row, detail=False, private=False):
    data = out(row, TalentDetailOut if detail else TalentListItemOut)
    if not private:
        data["phone"] = mask_phone(row.phone)
        data["email"] = (row.email[:1] + "***@" + row.email.split("@")[-1]) if row.email else None
        data.pop("resume_file_path", None)
    return data if private else redact_private(data)


def _snapshot_field(row: TalentArchive, field: str):
    if field == "work_years":
        return float(row.work_years) if row.work_years is not None else 0.0
    if field == "skills":
        return list((row.profile_tags or {}).get("skills") or [])
    return getattr(row, field, None)


def archive_before_snapshot(row: TalentArchive | None, after: dict | None = None) -> dict:
    if not row:
        return {}
    default_fields = (
        "full_name",
        "phone",
        "email",
        "birth_year",
        "highest_education",
        "work_years",
        "dept_name",
        "job_name",
        "profile_tags",
        "work_experiences",
        "project_experiences",
        "ai_summary",
    )
    keys = list(after.keys()) if after else list(default_fields)
    snapshot: dict = {}
    for field in keys:
        if field in ("dept_id", "job_id", "resume_file_path"):
            continue
        if field == "skills" or hasattr(row, field):
            snapshot[field] = _snapshot_field(row, field)
    return snapshot


async def model_digest(ctx, row):
    if ctx.access is None:
        return digest(row)
    obj = ctx.access.ref(row)
    await ctx.access.authorize("position_matching", "read", obj)
    safe = {
        "talent_id": row.id,
        "highest_education": row.highest_education,
        "work_years": float(row.work_years),
        "talent_level": row.talent_level,
    }
    effects, _ = await ctx.access.effects("talent_archive", "read", obj)
    if effects == {"allow"}:
        safe.update(await ctx.access.mask_values("talent_archive", "model", obj, vars(row)))
    return json.dumps(safe, ensure_ascii=False, default=str)


def digest(row):
    return " ".join(
        [
            row.full_name,
            row.ai_summary or "",
            json.dumps(row.profile_tags, ensure_ascii=False),
            json.dumps(row.work_experiences, ensure_ascii=False),
        ]
    )[:1300]


async def index_talent(ctx, row, embedding=None):
    from app.services.talents.profile_versions import capture_profile

    await capture_profile(ctx, row)
    if ctx.access is not None:
        from app.services.versions import capture

        await capture(ctx.pg, "archive", row, ctx.user.user_id)
    vector = (
        embedding or (await ctx.gateway("skill_resume_parse", "archive_parser").embed([digest(row)]))[0]
    )
    await ctx.vectors.upsert(
        "col_talent_resumes",
        [
            {
                "talent_id": row.id,
                "dept_id": row.dept_id or 0,
                "person_status": row.person_status,
                "highest_education": row.highest_education,
                "work_years": float(row.work_years),
                "talent_level": row.talent_level,
                "resume_digest": digest(row),
                "embedding": vector,
            }
        ],
    )


async def snapshots(ctx, data):
    if data.get("dept_id"):
        ctx.check_dept(data["dept_id"])
        dept = await ctx.mysql.get(Department, data["dept_id"])
        if not dept or dept.deleted_at:
            raise AppException(ErrorCode.INVALID_PARAMS, "部门不存在")
        data["dept_name"] = dept.dept_name
    elif "dept_id" in data:
        data["dept_name"] = None
    if data.get("job_id"):
        job = await ctx.mysql.get(Position, data["job_id"])
        if not job or job.deleted_at:
            raise AppException(ErrorCode.INVALID_PARAMS, "岗位不存在")
        ctx.check_dept(job.dept_id)
        if data.get("dept_id") and job.dept_id != data["dept_id"]:
            raise AppException(ErrorCode.INVALID_PARAMS, "岗位与部门不一致")
        data.update(job_name=job.job_name, dept_id=job.dept_id)
        dept = await ctx.mysql.get(Department, job.dept_id)
        data["dept_name"] = dept.dept_name
    elif "job_id" in data:
        data["job_name"] = None
    return data


async def update_talent(ctx, id, body):
    row = await ctx.talent(id, lock=True)
    if ctx.access is not None:
        from app.services.versions import capture

        await capture(ctx.pg, "archive", row, ctx.user.user_id, "更新前基线")
    data = await snapshots(ctx, body.model_dump(exclude_unset=True))
    if data.get("user_id"):
        account = await ctx.mysql.get(User, data["user_id"])
        if not account or account.deleted_at or not account.is_active:
            raise AppException(ErrorCode.INVALID_PARAMS, "绑定账号不存在或停用")
        ctx.check_dept(account.dept_id)
        existing = await ctx.pg.scalar(
            select(TalentArchive.id).where(TalentArchive.user_id == account.id, TalentArchive.id != row.id)
        )
        if existing:
            raise AppException(ErrorCode.INVALID_PARAMS, "账号已绑定其他人才")
        if data.get("person_status") == "candidate_pool":
            raise AppException(ErrorCode.INVALID_PARAMS, "绑定账号时须转为在职员工")
        data["person_status"] = "in_service"
    if data.get("person_status") == "candidate_pool" and (data.get("user_id") or row.user_id):
        raise AppException(ErrorCode.INVALID_PARAMS, "储备人才不能绑定员工账号")
    level = data.pop("talent_level", None)
    if level and level != row.talent_level:
        await create_approval(
            ctx,
            "level_change",
            id,
            {"talent_id": id, "new_level": level},
            f"{row.full_name}等级调整确认（{row.talent_level} → {level}）",
            (
                f"由 {ctx.user.display_name}（{ctx.user.username}, uid={ctx.user.user_id}）"
                f"人工发起职级调整（{row.talent_level} → {level}）；"
                "按政企经办复核分离原则，须由管理决策层或系统管理员（非发起人本人）复核批准"
            ),
        )
    for key, value in data.items():
        if key in (
            "full_name",
            "person_status",
            "highest_education",
            "work_years",
            "potential_grade",
            "profile_tags",
        ):
            if value is None or (key == "work_years" and not 0 <= value < 100):
                raise AppException(ErrorCode.INVALID_PARAMS)
        setattr(row, key, value)
    await ctx.pg.flush()
    await index_talent(ctx, row)
    await ctx.save()
    return row


async def process_upload(parent, task_id, files, defaults, preference, explicit_fields=()):
    from app.models.governance import Task

    durable = await parent.mysql.scalar(
        select(Task.id).where(Task.task_key == task_id, Task.task_type == "talent_import")
    )
    await parent.mysql.rollback()
    if durable:
        from app.services.talents.imports import run_import

        async with (
            AsyncSession(bind=parent.mysql.bind, expire_on_commit=False) as mysql,
            AsyncSession(bind=parent.pg.bind, expire_on_commit=False) as pg,
        ):
            ctx = Context(mysql, pg, parent.user)
            ctx.model_execution_factory = parent.model_execution_factory
            ctx.model_task_key = task_id
            ctx.request_id = parent.request_id
            if parent.access is not None:
                from app.services.access.engine import AccessService

                ctx.access = AccessService(mysql, pg, parent.user, parent.access.space)
            try:
                await run_import(ctx, task_id)
            except Exception:
                await mysql.rollback()
                await pg.rollback()
                logging.getLogger(__name__).exception("Durable import pending recovery: %s", task_id)
            finally:
                await ctx.flush_ai_audit()
        return
    logging.getLogger(__name__).info("Starting resume task %s", task_id)
    items, hitl_count, failed = [], 0, 0
    key = "tc:task_prog:" + task_id
    for filename, path in files:
        async with (
            AsyncSession(bind=parent.mysql.bind, expire_on_commit=False) as mysql,
            AsyncSession(bind=parent.pg.bind, expire_on_commit=False) as pg,
        ):
            ctx = Context(mysql, pg, parent.user)
            try:
                if parent.access is not None:
                    from app.services.access.engine import AccessService, ObjectRef

                    ctx.access = AccessService(mysql, pg, parent.user, parent.access.space)
                    await ctx.access.refresh()
                    await ctx.access.authorize(
                        "talent_archive",
                        "edit",
                        ObjectRef(owner_id=defaults.get("user_id"), dept_id=defaults.get("dept_id")),
                    )
                    await mysql.commit()
                    await ctx.recheck_access()
                text = await extract_text(path, ctx.gateway("skill_resume_parse", "archive_parser"))
                state = await parse_archive(ctx, text, preference)
                await ctx.recheck_access()
                extracted = state["extracted"]
                data = {
                    **extracted["basic_info"],
                    **defaults,
                    "profile_tags": {
                        **extracted["profile_tags"],
                        "import_source": getattr(text, "provenance", {}),
                    },
                    "work_experiences": extracted["work_experiences"],
                    "project_experiences": extracted["project_experiences"],
                    "ai_summary": extracted["ai_summary"],
                    "resume_file_path": path,
                }
                await snapshots(ctx, data)
                if ctx.access is not None:
                    await ctx.access.authorize(
                        "talent_archive",
                        "edit",
                        ObjectRef(owner_id=data.get("user_id"), dept_id=data.get("dept_id")),
                    )
                    await mysql.commit()
                    await ctx.recheck_access()
                if state["duplicate_id"]:
                    existing = await ctx.pg.get(TalentArchive, state["duplicate_id"])
                    for field in ("person_status", "dept_id", "job_id"):
                        if field not in explicit_fields:
                            data.pop(field, None)
                            if field.endswith("_id"):
                                data.pop(field.replace("_id", "_name"), None)
                    data = {k: v for k, v in data.items() if v is not None}
                    before = archive_before_snapshot(existing, data)
                    display_name = existing.full_name if existing else data.get("full_name", "待核实姓名")
                    row = await create_approval(
                        ctx,
                        "archive_merge",
                        state["duplicate_id"],
                        {
                            "primary_talent_id": state["duplicate_id"],
                            "duplicate_talent_id": None,
                            "before": before,
                            "after": data,
                        },
                        f"疑似重复人才档案合并确认：{display_name}（{filename}）",
                        f"新上传简历《{filename}》与在库档案【{display_name}】姓名/联系方式一致或履历高度相似，请核对前后差异后决定是否合并更新。",
                    )
                    item = {
                        "filename": filename,
                        "result_status": "awaiting_approval",
                        "approval_id": row.id,
                        "talent_id": state["duplicate_id"],
                    }
                else:
                    row = TalentArchive(**data)
                    ctx.pg.add(row)
                    await ctx.pg.flush()
                    ctx.pg.add(
                        GrowthEvent(
                            talent_id=row.id,
                            event_type="archive_created",
                            event_title="人才档案创建",
                            snapshot_json={"talent_level": row.talent_level},
                        )
                    )
                    await index_talent(ctx, row, state["embedding"])
                    item = {"filename": filename, "result_status": "completed", "talent_id": row.id}
                await ctx.recheck_access()
                await ctx.save()
                items.append(item)
                hitl_count += int(item["result_status"] == "awaiting_approval")
            except Exception as error:
                logging.getLogger(__name__).warning(
                    "Resume task %s failed (%s): %s - %s",
                    task_id,
                    filename,
                    type(error).__name__,
                    getattr(error, "message", None) if isinstance(error, AppException) else "解析失败",
                )
                await ctx.mysql.rollback()
                await ctx.pg.rollback()
                failed += 1
                error_msg = (
                    error.message
                    if isinstance(error, AppException) and error.message
                    else "解析失败，请检查原件后重试"
                )
                items.append(
                    {
                        "filename": filename,
                        "result_status": "failed",
                        "error_msg": error_msg,
                    }
                )
            finally:
                await ctx.mysql.rollback()
                await ctx.pg.rollback()
                await ctx.flush_ai_audit()
        await parent.redis.hset(
            key,
            mapping={
                "done": len(items) - failed,
                "failed": failed,
                "hitl_count": hitl_count,
                "status": "processing",
                "items_json": json.dumps(items, ensure_ascii=False),
            },
        )
    await parent.redis.hset(key, mapping={"status": "completed"})
    await parent.redis.expire(key, 86400)


async def delete_talent(ctx, row):
    now = datetime.now(UTC)
    row.deleted_at = now
    await ctx.vectors.delete("col_talent_resumes", f"talent_id == {row.id}")
    pending_ids = (
        await ctx.mysql.scalars(
            select(HITLApproval.id).where(
                HITLApproval.target_talent_id == row.id,
                HITLApproval.status == "pending",
            )
        )
    ).all()
    if pending_ids:
        await ctx.mysql.execute(
            update(HITLApproval)
            .where(HITLApproval.id.in_(pending_ids))
            .values(
                status="superseded",
                review_comment="关联人才档案已删除，系统自动作废",
                reviewed_at=now.replace(tzinfo=None),
            )
        )
        link_paths = [f"/approvals?approval_id={aid}" for aid in pending_ids]
        await ctx.mysql.execute(
            update(Notification)
            .where(
                Notification.notify_type == "hitl_pending",
                Notification.link_path.in_(link_paths),
            )
            .values(is_read=1)
        )
    ctx.audit("delete_archive", "talent", row.id)
    await ctx.save()

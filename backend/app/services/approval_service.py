import re
from datetime import UTC, datetime, timedelta

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import select, update

from app.core.exceptions import AppException, ErrorCode
from app.models.enums import EducationLevel, PersonStatus, PotentialGrade, TalentLevel
from app.models.mysql_models import HITLApproval, Notification, TrainingCourse
from app.models.pgsql_models import AssessmentTask, GrowthEvent, JobMatchResult, TalentArchive, TrainingPlan
from app.models.talent_history import ArchiveMerge
from app.schemas.talent import ProjectExperienceItem, TalentUpdateRequest, WorkExperienceItem
from app.services.context import out
from app.services.talent_service import index_talent, snapshots
from app.services.workflow_service import decision, resume, terminate


class MergeAfter(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str | None = Field(default=None, min_length=1, max_length=64)
    phone: str | None = Field(default=None, max_length=32)
    email: str | None = Field(default=None, max_length=128)
    birth_year: int | None = Field(default=None, ge=1900, le=2100)
    highest_education: EducationLevel | None = None
    work_years: float | None = Field(default=None, ge=0, le=99)
    potential_grade: PotentialGrade | None = None
    person_status: PersonStatus | None = None
    profile_tags: dict | None = None
    work_experiences: list[WorkExperienceItem] | None = None
    project_experiences: list[ProjectExperienceItem] | None = None
    skills: list[str] | None = None
    ai_summary: str | None = None
    resume_file_path: str | None = Field(default=None, max_length=512)
    dept_id: int | None = None
    dept_name: str | None = Field(default=None, max_length=128)
    job_id: int | None = None
    job_name: str | None = Field(default=None, max_length=128)

    @field_validator(
        "full_name",
        "highest_education",
        "work_years",
        "potential_grade",
        "person_status",
        "profile_tags",
        "work_experiences",
        "project_experiences",
    )
    @classmethod
    def non_null_when_provided(cls, value):
        if value is None:
            raise ValueError("required archive field cannot be null")
        return value


class LevelPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    talent_id: int
    new_level: TalentLevel
    source_assessment_id: int | None = None
    source_report_version: int | None = Field(default=None, ge=1)


class DispatchPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    talent_id: int
    dispatch_kind: str
    assessment_id: int | None = None
    source_assessment_id: int | None = None
    source_report_version: int | None = Field(default=None, ge=1)
    paper_version_id: int | None = Field(default=None, ge=1)
    paper_content_hash: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    plan_id: int | None = None
    training_manifest_hash: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    paper_title: str | None = Field(default=None, max_length=255)
    plan_title: str | None = Field(default=None, max_length=255)
    time_limit_minutes: int | None = Field(default=None, ge=5, le=120)
    recommended_course_ids: list[int] = Field(default_factory=list, max_length=20)
    recommended_courses: list[str] | None = None
    due_days: int = Field(default=21, ge=1, le=365)


def validate_payload(row, modified, *, trusted=False):
    original = row.draft_payload
    merged = {**original, **(modified or {})}
    for key in (
        "talent_id",
        "primary_talent_id",
        "duplicate_talent_id",
        "assessment_id",
        "plan_id",
        "dispatch_kind",
        "source_assessment_id",
        "source_report_version",
        "paper_version_id",
        "paper_content_hash",
        "training_manifest_hash",
    ):
        if trusted and key == "plan_id" and not original.get(key):
            continue
        if key in merged and merged.get(key) != original.get(key):
            raise AppException(ErrorCode.INVALID_PARAMS, "审批目标与任务类型不能变更")
    try:
        if row.approval_type == "level_change":
            return LevelPayload.model_validate(merged).model_dump(mode="json")
        if row.approval_type == "task_dispatch":
            result = DispatchPayload.model_validate(merged)
            if result.dispatch_kind not in ("assessment", "training_plan"):
                raise ValueError("dispatch kind")
            return result.model_dump(mode="json")
        if set(merged) - {"primary_talent_id", "duplicate_talent_id", "before", "after"}:
            raise ValueError("merge field")
        if merged["primary_talent_id"] != row.target_talent_id:
            raise ValueError("merge target")
        after = merged.get("after", {})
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
            "skills",
            "resume_file_path",
            "person_status",
            "dept_id",
            "dept_name",
            "job_id",
            "job_name",
        }
        if set(after) - allowed:
            raise ValueError("merge fields")
        if (
            modified
            and "after" in modified
            and modified["after"].get("resume_file_path")
            != original.get("after", {}).get("resume_file_path")
            and "resume_file_path" in modified["after"]
        ):
            raise ValueError("file path")
        merged["after"] = MergeAfter.model_validate(after).model_dump(mode="json", exclude_unset=True)
        return merged
    except (ValidationError, ValueError, KeyError):
        raise AppException(ErrorCode.INVALID_PARAMS, "审批微调字段或取值无效") from None


async def approval(ctx, id, *, allow_missing_talent=False):
    # Match create_approval: PostgreSQL talent lock, then MySQL approval lock.
    existing = await ctx.mysql.get(HITLApproval, id)
    if not existing:
        raise AppException(ErrorCode.NOT_FOUND)
    try:
        await ctx.talent(existing.target_talent_id, lock=True, resource="approval")
    except AppException as exc:
        if exc.code != ErrorCode.NOT_FOUND:
            raise
        if not allow_missing_talent:
            raise AppException(
                ErrorCode.INVALID_PARAMS,
                "该审批关联的人才档案已被删除，无法批准生效，请点击「驳回并取消变更」清理该待办",
            ) from None
        deleted_talent = await ctx.pg.get(TalentArchive, existing.target_talent_id)
        if deleted_talent is not None and (
            (ctx.user.data_scope == "dept" and deleted_talent.dept_id != ctx.user.dept_id)
            or (ctx.user.data_scope == "self" and deleted_talent.user_id != ctx.user.user_id)
        ):
            raise AppException(ErrorCode.FORBIDDEN) from None
    row = await ctx.mysql.scalar(
        select(HITLApproval)
        .where(HITLApproval.id == id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    if row.status != "pending":
        raise AppException(ErrorCode.APPROVAL_ALREADY_PROCESSED)
    return row


async def merge_archives(ctx, row, data):
    primary = await ctx.talent(row.target_talent_id, lock=True, resource="approval")
    from app.services.versions import capture

    await capture(ctx.pg, "archive", primary, ctx.user.user_id, "审批应用前基线")
    duplicate_id = data.get("duplicate_talent_id")
    if duplicate_id == primary.id:
        raise AppException(ErrorCode.INVALID_PARAMS, "不能合并同一档案")
    if duplicate_id:
        previous = await ctx.pg.scalar(
            select(ArchiveMerge).where(ArchiveMerge.source_id == duplicate_id).with_for_update()
        )
        if previous:
            if previous.retained_id != primary.id or previous.approval_id != row.id:
                raise AppException(ErrorCode.VERSION_CONFLICT, "来源档案已被其他合并使用，请重新核对")
            return
        duplicate = await ctx.talent(duplicate_id, lock=True, resource="approval")
        if duplicate is not None:
            # Keep source versions under their original IDs. Moving version numbers
            # would collide with the retained archive and destroy provenance.
            await capture(ctx.pg, "archive", duplicate, ctx.user.user_id, "合并来源基线")
            ctx.pg.add(ArchiveMerge(source_id=duplicate.id, retained_id=primary.id, approval_id=row.id))
            if primary.user_id and duplicate.user_id and primary.user_id != duplicate.user_id:
                raise AppException(ErrorCode.INVALID_PARAMS, "两个档案绑定不同账号，请先核实绑定关系")
            if duplicate.user_id and not primary.user_id:
                user_id = duplicate.user_id
                duplicate.user_id = None
                await ctx.pg.flush()
                primary.user_id = user_id
                primary.person_status = "in_service"
            for model in (AssessmentTask, JobMatchResult, TrainingPlan, GrowthEvent):
                await ctx.pg.execute(
                    update(model).where(model.talent_id == duplicate_id).values(talent_id=primary.id)
                )
            duplicate.deleted_at = datetime.now(UTC)
            await ctx.vectors.delete("col_talent_resumes", f"talent_id == {duplicate_id}")
            await ctx.mysql.execute(
                update(HITLApproval)
                .where(HITLApproval.target_talent_id == duplicate_id, HITLApproval.status == "pending")
                .values(status="superseded")
            )
    changes = dict(data.get("after", {}))
    skills = changes.pop("skills", None)
    if skills is not None:
        changes["profile_tags"] = {**primary.profile_tags, "skills": skills}
    basic_keys = set(TalentUpdateRequest.model_fields) - {"talent_level", "user_id"}
    basic = TalentUpdateRequest.model_validate({k: v for k, v in changes.items() if k in basic_keys})
    changes.update(basic.model_dump(exclude_unset=True))
    await snapshots(ctx, changes)
    for key, value in changes.items():
        if (
            key in ("full_name", "highest_education", "work_years", "profile_tags", "person_status")
            and value is None
        ):
            raise AppException(ErrorCode.INVALID_PARAMS)
        setattr(primary, key, value)
    await ctx.pg.flush()
    await index_talent(ctx, primary)
    await capture(ctx.pg, "archive", primary, ctx.user.user_id, "档案合并生效", source="approval")
    ctx.pg.add(
        GrowthEvent(
            talent_id=primary.id,
            event_type="archive_created",
            event_title="HR确认档案合并更新",
            snapshot_json={
                "approval_id": row.id, "talent_level": primary.talent_level,
                "merged_source_id": duplicate_id,
            },
        )
    )


async def validate_frozen_assessment(ctx, task, data):
    from app.models.talent_history import Paper, PaperVersion

    if not task.paper_version_id or data.get("paper_version_id") != task.paper_version_id:
        raise AppException(ErrorCode.VERSION_CONFLICT, "请重新生成并审批已冻结的试卷")
    version = await ctx.pg.get(PaperVersion, task.paper_version_id)
    paper = await ctx.pg.get(Paper, version.paper_id) if version else None
    if (
        not version or not paper or paper.deleted_at is not None
        or data.get("paper_content_hash") != version.content_hash
        or data.get("time_limit_minutes") != task.time_limit_minutes
        or version.snapshot.get("questions") != task.questions_snapshot
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT, "试卷版本或限时已变化，请重新审批")


async def dispatch(ctx, row, data, replay=False):
    talent = await ctx.talent(row.target_talent_id, resource="approval")
    if data["talent_id"] != talent.id:
        raise AppException(ErrorCode.INVALID_PARAMS)
    if data["dispatch_kind"] == "assessment":
        task = await ctx.pg.get(AssessmentTask, data.get("assessment_id"))
        if not task or task.talent_id != talent.id or (task.status != "draft" and not replay):
            raise AppException(ErrorCode.INVALID_PARAMS, "试卷草稿已失效")
        await validate_frozen_assessment(ctx, task, data)
        if task.status == "draft":
            task.status, task.assigned_at = "assigned", datetime.now(UTC)
            task.time_limit_minutes = data.get("time_limit_minutes") or task.time_limit_minutes
            task.paper_title = data.get("paper_title") or task.paper_title
        notify_type, title, link = "exam_assigned", task.paper_title, "/assessments"
    else:
        from app.services.training.evidence import approved_plan

        frozen_plan = await approved_plan(ctx, data)
        ids = list(dict.fromkeys(data["recommended_course_ids"]))
        courses = (
            await ctx.mysql.scalars(
                select(TrainingCourse).where(
                    TrainingCourse.id.in_(ids), TrainingCourse.deleted_at.is_(None)
                )
            )
        ).all()
        if len(courses) != len(ids) or not ids:
            raise AppException(ErrorCode.INVALID_PARAMS, "请至少选择一门有效培训课程")
        task = frozen_plan
        if task and (task.talent_id != talent.id or (task.status != "draft" and not replay)):
            raise AppException(ErrorCode.INVALID_PARAMS, "培训草稿已失效")
        if not task:
            task = TrainingPlan(
                id=data.get("plan_id"),
                talent_id=talent.id,
                plan_title=data.get("plan_title") or "岗位能力提升计划",
                weakness_diagnosis=[],
            )
            ctx.pg.add(task)
        if task.status in (None, "draft"):
            task.plan_title = data.get("plan_title") or task.plan_title
            task.status, task.due_date = "active", datetime.now(UTC) + timedelta(days=data["due_days"])
            from app.services.training.learning import ensure_steps

            await ensure_steps(ctx, task)
        notify_type, title, link = "training_assigned", task.plan_title, "/training"
    if talent.user_id:
        ctx.mysql.add(
            Notification(
                receiver_user_id=talent.user_id,
                notify_type=notify_type,
                title=title,
                content="HR已确认下发，请及时完成",
                link_path=link,
            )
        )


async def validate_effect(ctx, row, data, replay):
    talent = await ctx.talent(row.target_talent_id, resource="approval")
    await validate_source_report(ctx, row.target_talent_id, data)
    if row.approval_type == "task_dispatch":
        if data["talent_id"] != talent.id:
            raise AppException(ErrorCode.INVALID_PARAMS)
        if data["dispatch_kind"] == "assessment":
            task = await ctx.pg.get(AssessmentTask, data.get("assessment_id"))
            if not task or task.talent_id != talent.id or (task.status != "draft" and not replay):
                raise AppException(ErrorCode.INVALID_PARAMS, "试卷草稿无效")
            await validate_frozen_assessment(ctx, task, data)
        else:
            from app.services.training.evidence import approved_plan

            await approved_plan(ctx, data)
            ids = set(data["recommended_course_ids"])
            courses = (
                await ctx.mysql.scalars(
                    select(TrainingCourse.id).where(
                        TrainingCourse.id.in_(ids), TrainingCourse.deleted_at.is_(None)
                    )
                )
            ).all()
            if not ids or set(courses) != ids:
                raise AppException(ErrorCode.INVALID_PARAMS, "请选择有效课程")
            if data.get("plan_id"):
                task = await ctx.pg.get(TrainingPlan, data["plan_id"])
                if task and (task.talent_id != talent.id or (task.status != "draft" and not replay)):
                    raise AppException(ErrorCode.INVALID_PARAMS, "培训草稿无效")
                if not task and not replay:
                    raise AppException(ErrorCode.INVALID_PARAMS, "培训草稿不存在")
            else:
                task = TrainingPlan(
                    talent_id=talent.id,
                    plan_title=data.get("plan_title") or "岗位能力提升计划",
                    weakness_diagnosis=[],
                )
                ctx.pg.add(task)
                await ctx.pg.flush()
                data["plan_id"] = task.id
    elif row.approval_type == "archive_merge":
        duplicate_id = data.get("duplicate_talent_id")
        if duplicate_id == talent.id:
            raise AppException(ErrorCode.INVALID_PARAMS)
        duplicate = None
        if duplicate_id:
            duplicate = await ctx.talent(duplicate_id, lock=True, resource="approval")
            if (
                duplicate is not None
                and talent.user_id
                and duplicate.user_id
                and talent.user_id != duplicate.user_id
            ):
                raise AppException(ErrorCode.INVALID_PARAMS, "绑定账号冲突")
        changes = data.get("after", {})
        bound = talent.user_id or (duplicate.user_id if duplicate is not None else None)
        if bound and changes.get("person_status") == "candidate_pool":
            raise AppException(ErrorCode.INVALID_PARAMS, "已绑定账号的档案须保持在职身份")
        if "dept_name" in changes and "dept_id" not in changes:
            changes["dept_id"] = talent.dept_id
        if "job_name" in changes and "job_id" not in changes:
            changes["job_id"] = talent.job_id
        try:
            fields = set(TalentUpdateRequest.model_fields) - {"talent_level", "user_id"}
            TalentUpdateRequest.model_validate({k: v for k, v in changes.items() if k in fields})
        except ValidationError:
            raise AppException(ErrorCode.INVALID_PARAMS) from None
        await snapshots(ctx, changes)


async def validate_source_report(ctx, talent_id, data):
    source_id = data.get("source_assessment_id")
    if source_id is None:
        if data.get("source_report_version") is not None:
            raise AppException(ErrorCode.INVALID_PARAMS, "报告版本缺少测评来源")
        return
    from app.models.talent_history import AssessmentReport

    source = await ctx.pg.get(AssessmentTask, source_id, with_for_update=True, populate_existing=True)
    if not source or source.talent_id != talent_id or source.status != "completed":
        raise AppException(ErrorCode.VERSION_CONFLICT, "测评来源已失效")
    await ctx.talent(source.talent_id, resource="assessment")
    latest = await ctx.pg.scalar(
        select(AssessmentReport.report_version)
        .where(AssessmentReport.assessment_id == source_id)
        .order_by(AssessmentReport.report_version.desc()).limit(1)
    )
    if latest is None or data.get("source_report_version") != latest:
        raise AppException(ErrorCode.VERSION_CONFLICT, "评分报告已变化，请重新生成建议并审批")


def _enforce_manual_level_separation(ctx, row):
    if row.approval_type != "level_change":
        return
    reason = row.ai_reason or ""
    manual_match = re.search(r"uid=(\d+)", reason)
    is_manual = manual_match is not None or "人工修订等级" in reason or "人工发起职级" in reason
    if not is_manual:
        return
    if manual_match and int(manual_match.group(1)) == ctx.user.user_id:
        raise AppException(
            ErrorCode.FORBIDDEN,
            "政企经办复核分离：发起人本人不能审批自己提交的职级调整单，请切换管理层或系统管理员复核",
        )
    if ctx.user.role_code not in ("executive", "admin"):
        raise AppException(
            ErrorCode.FORBIDDEN,
            "政企内控规范：人工手动发起的职级调整须由管理决策层或系统管理员复核审批",
        )


async def process(ctx, row, body, approved=True):
    if ctx.access is not None:
        talent = await ctx.talent(row.target_talent_id, resource="approval")
        await ctx.access.authorize("approval", "approve", ctx.access.ref(talent))
        if row.initiator_id is None or row.initiator_id == ctx.user.user_id:
            raise AppException(ErrorCode.FORBIDDEN, "经办人与审批人必须分离，请核对发起记录")
    _enforce_manual_level_separation(ctx, row)
    if row.approval_type in ("archive_merge", "task_dispatch") and row.initiator_id is not None:
        if row.initiator_id == ctx.user.user_id:
            raise AppException(ErrorCode.FORBIDDEN, "经办人与复核人必须分离")
        if row.approval_type == "archive_merge" and ctx.user.role_code != "hr":
            raise AppException(ErrorCode.FORBIDDEN, "档案合并须由另一名HR复核")
    saved = await decision(row.thread_id)
    payload = (
        validate_payload(row, saved if saved else body.modified_payload, trusted=bool(saved))
        if approved
        else None
    )
    if approved:
        applied = await ctx.pg.scalar(
            select(GrowthEvent.id).where(
                GrowthEvent.talent_id == row.target_talent_id,
                GrowthEvent.snapshot_json["approval_id"].as_integer() == row.id,
            )
        )
        if not applied:
            await validate_effect(ctx, row, payload, bool(saved))
        if not saved:
            payload = await resume(row.thread_id, payload, row.draft_payload)
        if row.approval_type == "archive_merge" and not applied:
            await merge_archives(ctx, row, payload)
        elif row.approval_type == "level_change" and not applied:
            talent = await ctx.talent(row.target_talent_id, resource="approval")
            if payload["talent_id"] != talent.id:
                raise AppException(ErrorCode.INVALID_PARAMS)
            talent.talent_level = payload["new_level"]
            ctx.pg.add(
                GrowthEvent(
                    talent_id=talent.id,
                    event_type="level_upgraded",
                    event_title="HR确认能力等级调整",
                    snapshot_json={
                        "approval_id": row.id,
                        "talent_level": talent.talent_level,
                        "radar_scores": talent.radar_scores,
                    },
                )
            )
            await index_talent(ctx, talent)
        elif row.approval_type == "task_dispatch":
            await dispatch(ctx, row, payload, replay=bool(saved))
    else:
        if saved and not saved.get("rejected"):
            raise AppException(ErrorCode.APPROVAL_ALREADY_PROCESSED, "审批已确认，需重试完成落库")
        await terminate(row.thread_id, row.draft_payload)
    changed = await ctx.mysql.execute(
        update(HITLApproval)
        .where(HITLApproval.id == row.id, HITLApproval.status == "pending")
        .values(
            status="approved" if approved else "rejected",
            reviewer_id=ctx.user.user_id,
            review_comment=body.review_comment,
            reviewed_at=datetime.now(UTC).replace(tzinfo=None),
        )
    )
    if changed.rowcount != 1:
        await ctx.pg.rollback()
        raise AppException(ErrorCode.APPROVAL_ALREADY_PROCESSED)
    linked_notifs = (
        await ctx.mysql.scalars(
            select(Notification).where(
                Notification.notify_type == "hitl_pending",
                (Notification.link_path == f"/approvals?approval_id={row.id}")
                | ((Notification.link_path == "/approvals") & (Notification.title == row.title)),
            )
        )
    ).all()
    status_tag = "[已批准生效]" if approved else "[已驳回取消]"
    for nf in linked_notifs:
        nf.is_read = 1
        raw_content = re.sub(r"^\[已[^\]]+\]\s*", "", nf.content or "")
        nf.content = f"{status_tag} {raw_content}"
    ctx.audit("approve_hitl" if approved else "reject_hitl", "approval", row.id, {"payload": payload})
    await ctx.save()
    from app.schemas.modules import HITLApprovalOut

    return out(row, HITLApprovalOut)

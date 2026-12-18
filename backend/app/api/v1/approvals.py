from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.enums import ApprovalStatus, ApprovalType
from app.models.governance import ApprovalStep, RoleRule, Task
from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import TalentArchive
from app.schemas import responses as r
from app.schemas.modules import HITLApprovalOut, HITLApproveRequest, HITLRejectRequest
from app.services.approval_service import approval, process
from app.services.context import get_context, ok, out, page, roles
from app.services.talent_service import archive_before_snapshot

router = APIRouter()
legacy_staff = roles("hr", "executive", "admin")


async def staff(ctx=Depends(get_context)):
    if ctx.access is None:
        return await legacy_staff(ctx)
    # This admits an empty collection. Per-object rules are applied before paging.
    rule = await ctx.mysql.scalar(
        select(RoleRule.id)
        .where(
            RoleRule.role_id.in_(ctx.access.roles),
            RoleRule.resource == "approval",
            RoleRule.action == "read",
            RoleRule.effect == "allow",
            RoleRule.deleted_at.is_(None),
        )
        .limit(1)
    )
    if rule is None:
        raise AppException(ErrorCode.FORBIDDEN)
    return ctx


def legacy_filter():
    return (
        HITLApproval.template_id.is_(None),
        HITLApproval.draft_version == 1,
        HITLApproval.status.in_([s.value for s in ApprovalStatus]),
        ~select(ApprovalStep.id).where(ApprovalStep.approval_id == HITLApproval.id).exists(),
        ~select(Task.id).where(Task.approval_id == HITLApproval.id).exists(),
    )


async def single_step(ctx, id, *, allow_missing_talent=False):
    row = await approval(ctx, id, allow_missing_talent=allow_missing_talent)
    if not await ctx.mysql.scalar(
        select(HITLApproval.id).where(HITLApproval.id == row.id, *legacy_filter())
    ):
        raise AppException(ErrorCode.WORKFLOW_REQUIRED)
    return row


@router.get("/approvals", responses=r.documented(r.Page[r.mod.HITLApprovalOut]))
async def listing(
    request: Request,
    status: ApprovalStatus | None = None,
    approval_type: ApprovalType | None = None,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(staff),
):
    stmt = select(HITLApproval).where(*legacy_filter())
    if status:
        stmt = stmt.where(HITLApproval.status == status)
    if approval_type:
        stmt = stmt.where(HITLApproval.approval_type == approval_type)
    if ctx.access is not None:
        ids = await ctx.access.authorized_talent_ids("approval")
        stmt = stmt.where(HITLApproval.target_talent_id.in_(ids))
    elif ctx.user.data_scope != "all":
        ids = (
            await ctx.pg.scalars(
                ctx.scope(select(TalentArchive.id).where(TalentArchive.deleted_at.is_(None)))
            )
        ).all()
        stmt = stmt.where(HITLApproval.target_talent_id.in_(ids))
    result = await page(
        ctx.mysql,
        stmt.order_by(HITLApproval.id.desc()),
        page_no,
        page_size,
        lambda r: out(r, HITLApprovalOut),
    )
    missing_before_ids = {
        item["target_talent_id"]
        for item in result["items"]
        if item["approval_type"] == "archive_merge"
        and item["status"] != "approved"
        and not (item.get("draft_payload") or {}).get("before")
    }
    if missing_before_ids:
        talents = (
            await ctx.pg.scalars(select(TalentArchive).where(TalentArchive.id.in_(missing_before_ids)))
        ).all()
        talent_map = {t.id: t for t in talents}
        for item in result["items"]:
            if (
                item["approval_type"] == "archive_merge"
                and item["status"] != "approved"
                and not (item.get("draft_payload") or {}).get("before")
            ):
                talent = talent_map.get(item["target_talent_id"])
                if talent:
                    dp = dict(item.get("draft_payload") or {})
                    dp["before"] = archive_before_snapshot(talent, dp.get("after"))
                    item["draft_payload"] = dp
    if ctx.access is not None:
        result["items"] = [await protected_view(ctx, item) for item in result["items"]]
    return ok(request, result)


async def protected_view(ctx, item):
    if ctx.access is None:
        return item
    from app.services.access.engine import project_values

    talent = await ctx.talent(item["target_talent_id"], resource="approval")
    obj = ctx.access.ref(talent)
    methods = await ctx.access.field_methods("approval", "approval", obj)
    source_methods = await ctx.access.field_methods(
        "talent_archive", "approval", obj, authority_resource="approval"
    )
    data = item.get("draft_payload") or {}

    def snapshot(value):
        if not isinstance(value, dict):
            return {}
        fields = {
            "full_name",
            "highest_education",
            "work_years",
            "talent_level",
            "person_status",
            "dept_id",
            "dept_name",
            "job_id",
            "job_name",
            "talent_id",
            "new_level",
            "old_level",
            "current_level",
            "dispatch_kind",
            "plan_id",
            "plan_title",
            "assessment_id",
            "source_assessment_id",
            "paper_title",
            "time_limit_minutes",
            "due_days",
        }
        list_fields = {"recommended_course_ids", "course_ids", "course_titles", "recommended_courses"}
        result = {
            k: v
            for k, v in value.items()
            if (k in fields and isinstance(v, (str, int, float, type(None))))
            or (k in list_fields and isinstance(v, list) and all(isinstance(el, (str, int)) for el in v))
        }
        result.update(project_values("talent_archive", value, source_methods))
        return result

    if item["approval_type"] == "archive_merge":
        safe = {}
        for field, policy in (("before", "before_snapshot"), ("after", "after_snapshot")):
            if methods.get(policy) == "reveal":
                safe[field] = snapshot(data.get(field))
    else:
        safe = snapshot(data) if methods.get("after_snapshot") == "reveal" else {}
        if safe and "full_name" not in safe and talent and not ctx.access.admin:
            safe["full_name"] = talent.full_name
            if talent.dept_name and "dept_name" not in safe:
                safe["dept_name"] = talent.dept_name
            if talent.job_name and "job_name" not in safe:
                safe["job_name"] = talent.job_name
    return {
        **item,
        "title": {
            "archive_merge": "档案合并确认",
            "level_change": "能力等级调整确认",
            "task_dispatch": "测评与培训派发确认",
        }.get(item["approval_type"], "业务审批"),
        "ai_reason": "请核对受控变更与证据",
        "review_comment": None,
        "draft_payload": safe,
    }


@router.post("/approvals/{id}/approve", responses=r.documented(r.mod.HITLApprovalOut))
async def approve(id: int, request: Request, body: HITLApproveRequest, ctx=Depends(staff)):
    return ok(request, await protected_view(ctx, await process(ctx, await single_step(ctx, id), body)))


@router.post("/approvals/{id}/reject", responses=r.documented(r.mod.HITLApprovalOut))
async def reject(id: int, request: Request, body: HITLRejectRequest, ctx=Depends(staff)):
    return ok(
        request,
        await protected_view(
            ctx, await process(ctx, await single_step(ctx, id, allow_missing_talent=True), body, False)
        ),
    )

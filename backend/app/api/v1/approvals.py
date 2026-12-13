from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.enums import ApprovalStatus, ApprovalType
from app.models.governance import ApprovalStep, Task
from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import TalentArchive
from app.schemas import responses as r
from app.schemas.modules import HITLApprovalOut, HITLApproveRequest, HITLRejectRequest
from app.services.approval_service import approval, process
from app.services.context import ok, out, page, roles
from app.services.talent_service import archive_before_snapshot

router = APIRouter()
staff = roles("hr", "executive", "admin")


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
    if ctx.user.data_scope != "all":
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
    return ok(request, result)


@router.post("/approvals/{id}/approve", responses=r.documented(r.mod.HITLApprovalOut))
async def approve(id: int, request: Request, body: HITLApproveRequest, ctx=Depends(staff)):
    return ok(request, await process(ctx, await single_step(ctx, id), body))


@router.post("/approvals/{id}/reject", responses=r.documented(r.mod.HITLApprovalOut))
async def reject(id: int, request: Request, body: HITLRejectRequest, ctx=Depends(staff)):
    return ok(
        request, await process(ctx, await single_step(ctx, id, allow_missing_talent=True), body, False)
    )

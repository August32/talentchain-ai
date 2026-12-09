from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.models.enums import ApprovalStatus, ApprovalType
from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import TalentArchive
from app.schemas.modules import HITLApprovalOut, HITLApproveRequest, HITLRejectRequest
from app.services.approval_service import approval, process
from app.services.context import ok, out, page, roles

router = APIRouter()
staff = roles("hr", "executive", "admin")


@router.get("/approvals")
async def listing(
    request: Request,
    status: ApprovalStatus | None = None,
    approval_type: ApprovalType | None = None,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(staff),
):
    stmt = select(HITLApproval)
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
    return ok(
        request,
        await page(
            ctx.mysql,
            stmt.order_by(HITLApproval.id.desc()),
            page_no,
            page_size,
            lambda r: out(r, HITLApprovalOut),
        ),
    )


@router.post("/approvals/{id}/approve")
async def approve(id: int, request: Request, body: HITLApproveRequest, ctx=Depends(staff)):
    return ok(request, await process(ctx, await approval(ctx, id), body))


@router.post("/approvals/{id}/reject")
async def reject(id: int, request: Request, body: HITLRejectRequest, ctx=Depends(staff)):
    return ok(request, await process(ctx, await approval(ctx, id), body, False))

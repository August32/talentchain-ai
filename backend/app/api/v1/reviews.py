from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import HITLApproval
from app.schemas.reviews import TemplateCreate
from app.schemas.standard import ReviewDecision
from app.services import review_service as service
from app.services.context import get_context, ok

router = APIRouter()


async def context(ctx=Depends(get_context)):
    if ctx.access is None:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "请先启用已核验的授权策略")
    return ctx


@router.get("/approval-templates")
async def templates(request: Request, ctx=Depends(context)):
    return ok(request, {"items": await service.templates(ctx)})


@router.post("/approval-templates")
async def create_template(
    request: Request, body: TemplateCreate, idempotency_key: str | None = Header(None), ctx=Depends(context)
):
    row = await service.create_template(ctx, body, idempotency_key, request.url.path)
    return ok(
        request, {"id": row.id, "code": row.code, "version_no": row.version_no, "nodes": row.nodes["nodes"]}
    )


@router.get("/reviews/approvals")
async def listing(request: Request, ctx=Depends(context)):
    rows = (
        await ctx.mysql.scalars(
            select(HITLApproval)
            .where(HITLApproval.template_id.is_not(None))
            .order_by(HITLApproval.id.desc())
        )
    ).all()
    items = []
    for row in rows:
        try:
            await service.load(ctx, row.id)
        except AppException as exc:
            if exc.code in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND):
                continue
            raise
        items.append(await service.view(ctx, row))
    return ok(request, {"items": items})


@router.get("/reviews/approvals/{id}")
async def detail(id: int, request: Request, ctx=Depends(context)):
    row, _ = await service.load(ctx, id)
    return ok(request, await service.view(ctx, row))


@router.post("/reviews/approvals/{id}/decisions")
async def decide(
    id: int,
    request: Request,
    body: ReviewDecision,
    if_match: str | None = Header(None),
    idempotency_key: str | None = Header(None),
    ctx=Depends(context),
):
    return ok(request, await service.decide(ctx, id, body, if_match, idempotency_key, request.url.path))


@router.get("/inbox")
async def inbox(request: Request, ctx=Depends(context)):
    return ok(request, await service.inbox(ctx))

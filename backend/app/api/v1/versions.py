from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel
from app.services import versions as service
from app.services.context import get_context, ok

router = APIRouter()


class RestoreBody(StrictSnakeModel):
    object_type: str
    reason: str = Field(min_length=1, max_length=512)


class WeightBody(StrictSnakeModel):
    weights: dict[str, float]
    reason: str = Field(min_length=1, max_length=512)

    @model_validator(mode="after")
    def valid(self):
        if (
            set(self.weights) != set(service.DEFAULT_WEIGHTS)
            or any(not 0 <= v <= 1 for v in self.weights.values())
            or abs(sum(self.weights.values()) - 1) > 0.000001
        ):
            raise ValueError("四项权重须在0至1之间且总和为1")
        return self


@router.get("/versions")
async def versions(
    request: Request, object_type: str, object_id: int = Query(gt=0, le=2**53 - 1), ctx=Depends(get_context)
):
    return ok(request, await service.list_versions(ctx, object_type, object_id))


@router.get("/versions/diff")
async def diff(
    request: Request,
    object_type: str,
    object_id: int,
    before_id: int,
    after_id: int,
    ctx=Depends(get_context),
):
    return ok(request, await service.version_pair(ctx, object_type, object_id, before_id, after_id))


@router.post("/versions/{id}/restore-drafts")
async def restore(
    id: int,
    request: Request,
    body: RestoreBody,
    if_match: str | None = Header(None),
    idempotency_key: str | None = Header(None),
    ctx=Depends(get_context),
):
    return ok(
        request,
        await service.restore_draft(
            ctx, body.object_type, id, body.reason, if_match, idempotency_key, request.url.path
        ),
    )


@router.post("/versions/restore-drafts/{id}/apply")
async def apply(
    id: int,
    request: Request,
    if_match: str | None = Header(None),
    idempotency_key: str | None = Header(None),
    ctx=Depends(get_context),
):
    return ok(request, await service.apply_restore(ctx, id, if_match, idempotency_key, request.url.path))


@router.put("/positions/{id}/weights")
async def weights(
    id: int,
    request: Request,
    body: WeightBody,
    if_match: str | None = Header(None),
    ctx=Depends(get_context),
):
    from app.core.contracts import check_version

    db, row = await service.current(ctx, "weights", id, "edit", True)
    check_version(if_match, row.row_version)
    await service.capture(db, "weights", row, ctx.user.user_id, "权重基线")
    version = await service.capture(db, "weights", row, ctx.user.user_id, body.reason, weights=body.weights)
    await ctx.save()
    return ok(
        request,
        {"version_id": version.id, "version_no": version.version_no, "row_version": row.row_version},
    )

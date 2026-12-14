from fastapi import APIRouter, Depends, Request
from sqlalchemy import select

from app.models.governance import AuthEpoch
from app.schemas.common import ApiResponse
from app.schemas.standard import Capabilities, PermissionContext
from app.services.context import get_context, ok

router = APIRouter()


async def permissions(ctx=Depends(get_context)) -> PermissionContext:
    epoch = await ctx.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == ctx.user.user_id))
    admin = ctx.user.role_code == "admin"
    ops = admin and ctx.user.data_scope == "all"
    return PermissionContext(
        user_id=ctx.user.user_id,
        role_code=ctx.user.role_code,
        dept_id=ctx.user.dept_id,
        scope=ctx.user.data_scope,
        auth_epoch=epoch if epoch is not None else 1,
        features=frozenset({"tasks", "backups", "simulations", "quality"} if ops else {"tasks"}),
        actions=frozenset({"health:probe"} if admin else set())
        | ({"backups:manage", "simulations:manage", "quality:scan"} if ops else set()),
    )


@router.get("/capabilities", response_model=ApiResponse[Capabilities])
async def capabilities(request: Request, principal=Depends(permissions)):
    return ok(request, Capabilities(features=sorted(principal.features), actions=sorted(principal.actions)))

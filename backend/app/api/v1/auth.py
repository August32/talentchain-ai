import json
from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.core.database import get_mysql_db, get_pg_db
from app.core.exceptions import AppException, ErrorCode
from app.core.security import create_access_token, hash_password, revoke_token_jti, verify_password
from app.models.mysql_models import Department, Notification, User
from app.schemas import responses as r
from app.schemas.auth_org import (
    DepartmentCreate,
    DepartmentOut,
    DepartmentUpdate,
    LoginRequest,
    NotificationOut,
    UserCreate,
    UserOut,
    UserUpdate,
)
from app.services.access.engine import current_login_epoch
from app.services.access.epochs import advance_epoch
from app.services.access.provision import insert_accounts, sync_preset_edit
from app.services.context import Context, get_context, get_settings, global_resource, ok, out, page, roles
from app.services.org_service import delete_department, department_update, profile

router = APIRouter()

_DEMO_ACCOUNT_ORDER = (
    "hr_demo",
    "exec_demo",
    "emp_zhangwei",
    "admin_demo",
    "synthetic.demo.hr_reviewer",
)
_LOCAL_LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}
_STANDARD_DEMO_MANIFEST = Path("D:/TalentChain-Standard/private/interview-demo.json")


def _load_local_demo_passwords(request: Request, enabled: bool, app_env: str) -> dict[str, str]:
    if not enabled or app_env != "standard":
        return {}
    host = request.client.host if request.client else ""
    if host not in _LOCAL_LOOPBACK_HOSTS or not _STANDARD_DEMO_MANIFEST.is_file():
        return {}
    try:
        payload = json.loads(_STANDARD_DEMO_MANIFEST.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(payload, dict) or payload.get("namespace") != "synthetic.demo":
        return {}
    accounts = payload.get("accounts")
    if not isinstance(accounts, dict):
        return {}
    return {
        entry["username"]: entry["password"]
        for entry in accounts.values()
        if isinstance(entry, dict)
        and isinstance(entry.get("username"), str)
        and isinstance(entry.get("password"), str)
        and entry["username"]
        and entry["password"]
    }


@router.get("/auth/demo-accounts", responses=r.documented(r.auth.DemoAccountsData))
async def demos(request: Request, db=Depends(get_mysql_db)):
    settings = get_settings()
    enabled = settings.enable_demo_quick_login
    rows = (
        (
            await db.scalars(
                select(User).where(
                    User.username.in_(_DEMO_ACCOUNT_ORDER),
                    User.is_active == 1,
                    User.deleted_at.is_(None),
                )
            )
        ).all()
        if enabled
        else []
    )
    order_map = {name: idx for idx, name in enumerate(_DEMO_ACCOUNT_ORDER)}
    rows = sorted(rows, key=lambda u: order_map.get(u.username, len(order_map)))
    local_passwords = _load_local_demo_passwords(request, enabled, settings.app_env)
    return ok(
        request,
        {
            "enabled": enabled,
            "accounts": [
                {
                    "username": u.username,
                    "display_name": u.display_name,
                    "role_code": u.role_code,
                    "role_label": (
                        "独立复核HR"
                        if u.username == "synthetic.demo.hr_reviewer"
                        else {
                            "admin": "系统管理员",
                            "executive": "管理层",
                            "hr": "HR专员",
                            "employee": "员工",
                        }[u.role_code]
                    ),
                    "password_hint": local_passwords.get(
                        u.username,
                        "Talent@2026" if u.username != "synthetic.demo.hr_reviewer" else None,
                    ),
                }
                for u in rows
            ],
            "default_password_hint": "Talent@2026" if enabled else "",
        },
    )


@router.post("/auth/login", responses=r.documented(r.auth.LoginResponseData))
async def login(request: Request, body: LoginRequest, mysql=Depends(get_mysql_db), pg=Depends(get_pg_db)):
    row = await mysql.scalar(
        select(User)
        .where(User.username == body.username, User.deleted_at.is_(None))
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    )
    if not row or not row.is_active or not verify_password(body.password, row.password_hash):
        raise AppException(ErrorCode.UNAUTHORIZED, "账号或密码错误")
    token, ttl = create_access_token(
        user_id=row.id,
        username=row.username,
        display_name=row.display_name,
        role_code=row.role_code,
        dept_id=row.dept_id,
        data_scope=row.data_scope,
        auth_epoch=await current_login_epoch(mysql, row.id),
    )
    from app.core.security import decode_access_token

    ctx = Context(mysql, pg, decode_access_token(token))
    data = await profile(ctx, row)
    ctx.audit("login", "user", row.id, request_id=request.state.request_id)
    await mysql.commit()
    return ok(request, {"access_token": token, "expires_in": ttl, "user": data})


@router.get("/auth/me", responses=r.documented(r.auth.UserProfileOut))
async def me(request: Request, ctx=Depends(get_context)):
    return ok(request, await profile(ctx, await ctx.mysql.get(User, ctx.user.user_id)))


@router.post("/auth/logout", responses=r.documented(None))
async def logout(request: Request, ctx=Depends(get_context)):
    await revoke_token_jti(ctx.user.jti, ctx.user.exp)
    return ok(request)


@router.get("/departments", responses=r.documented(r.Items[r.auth.DepartmentOut]))
async def departments(request: Request, ctx=Depends(get_context)):
    rows = (
        await ctx.mysql.scalars(
            select(Department)
            .where(Department.deleted_at.is_(None))
            .order_by(Department.sort_order, Department.id)
        )
    ).all()
    return ok(request, {"items": [out(r, DepartmentOut) for r in rows]})


@router.post("/departments", responses=r.documented(r.auth.DepartmentOut))
async def department_create(request: Request, body: DepartmentCreate, ctx=Depends(roles("admin"))):
    row = Department(**body.model_dump())
    ctx.mysql.add(row)
    try:
        await ctx.mysql.flush()
        if ctx.access is not None:
            from app.services.access.engine import ObjectRef

            await ctx.access.authorize("access_governance", "manage", ObjectRef())
            if row.parent_id:
                parent = await ctx.mysql.get(Department, row.parent_id)
                if not parent or parent.deleted_at:
                    raise AppException(ErrorCode.INVALID_PARAMS, "上级部门不存在")
            await ctx.save()
        else:
            await department_update(ctx, row.id, body.model_dump(exclude={"dept_code"}))
    except IntegrityError:
        await ctx.mysql.rollback()
        raise AppException(ErrorCode.INVALID_PARAMS, "部门编码已存在") from None
    return ok(request, out(row, DepartmentOut))


@router.put("/departments/{id}", responses=r.documented(r.auth.DepartmentOut))
async def department_edit(id: int, request: Request, body: DepartmentUpdate, ctx=Depends(roles("admin"))):
    return ok(request, out(await department_update(ctx, id, body.model_dump()), DepartmentOut))


@router.delete("/departments/{id}", responses=r.documented(None))
async def department_delete(id: int, request: Request, ctx=Depends(roles("admin"))):
    await delete_department(ctx, id)
    return ok(request)


@router.get("/users", responses=r.documented(r.Page[r.auth.UserOut]))
async def users(
    request: Request,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx=Depends(global_resource("access_governance", "read", "admin")),
):
    return ok(
        request,
        await page(
            ctx.mysql,
            select(User).where(User.deleted_at.is_(None)).order_by(User.id),
            page_no,
            page_size,
            lambda u: out(u, UserOut),
        ),
    )


async def validate_user(ctx, data):
    if data.get("dept_id"):
        dept = await ctx.mysql.get(Department, data["dept_id"])
        if not dept or dept.deleted_at:
            raise AppException(ErrorCode.INVALID_PARAMS, "部门不存在")


@router.post("/users", responses=r.documented(r.auth.UserOut))
async def user_create(
    request: Request,
    body: UserCreate,
    ctx=Depends(global_resource("access_governance", "manage", "admin")),
):
    data = body.model_dump(exclude={"password"})
    await validate_user(ctx, data)
    row = User(**data, password_hash=hash_password(body.password))
    try:
        await insert_accounts(ctx.mysql, [row])
        await ctx.save()
    except IntegrityError:
        raise AppException(ErrorCode.INVALID_PARAMS, "账号已存在") from None
    return ok(request, out(row, UserOut))


@router.put("/users/{id}", responses=r.documented(r.auth.UserOut))
async def user_edit(
    id: int,
    request: Request,
    body: UserUpdate,
    ctx=Depends(global_resource("access_governance", "manage", "admin")),
):
    row = await ctx.mysql.get(User, id, with_for_update=True, populate_existing=True)
    if not row or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    data = body.model_dump(exclude_unset=True)
    await validate_user(ctx, data)
    permission_change = any(
        key in data and data[key] != getattr(row, key)
        for key in ("dept_id", "role_code", "data_scope", "is_active")
    )
    if permission_change and row.id == ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN)
    await sync_preset_edit(ctx.mysql, row, data)
    for key, value in data.items():
        if value is None and key != "dept_id":
            raise AppException(ErrorCode.INVALID_PARAMS)
        setattr(row, key, value)
    if permission_change:
        await advance_epoch(ctx.mysql, row.id)
    await ctx.save()
    return ok(request, out(row, UserOut))


@router.get("/notifications", responses=r.documented(r.auth.NotificationListData))
async def notifications(request: Request, unread_only: bool = False, ctx=Depends(get_context)):
    rows = (
        await ctx.mysql.scalars(
            select(Notification)
            .where(Notification.receiver_user_id == ctx.user.user_id)
            .order_by(Notification.created_at.desc())
        )
    ).all()
    return ok(
        request,
        {
            "unread_count": sum(not r.is_read for r in rows),
            "items": [out(r, NotificationOut) for r in rows if not unread_only or not r.is_read],
        },
    )


@router.post("/notifications/read-all", responses=r.documented(None))
async def notifications_read_all(request: Request, ctx=Depends(get_context)):
    await ctx.mysql.execute(
        update(Notification).where(Notification.receiver_user_id == ctx.user.user_id).values(is_read=1)
    )
    await ctx.mysql.commit()
    return ok(request)


@router.post("/notifications/{id}/read", responses=r.documented(None))
async def notification_read(id: int, request: Request, ctx=Depends(get_context)):
    row = await ctx.mysql.get(Notification, id)
    if not row or row.receiver_user_id != ctx.user.user_id:
        raise AppException(ErrorCode.NOT_FOUND)
    row.is_read = 1
    await ctx.mysql.commit()
    return ok(request)

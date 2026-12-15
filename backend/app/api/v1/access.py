"""S3-01 handlers. Coordinator registers router and installs verified space binding."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Path, Query, Request, Response
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm.exc import StaleDataError

from app.core.contracts import Intent
from app.core.database import get_mysql_db, get_pg_db
from app.core.exceptions import AppException, ErrorCode
from app.core.security import get_current_user
from app.models.mysql_models import AuditLog
from app.schemas import access as s
from app.schemas.common import ApiResponse
from app.services.access import grants, management
from app.services.access.engine import AccessService
from app.services.context import ok

router = APIRouter()
PathId = Annotated[int, Path(gt=0, le=2**53 - 1)]


async def access_context(
    request: Request, mysql=Depends(get_mysql_db), pg=Depends(get_pg_db), identity=Depends(get_current_user)
):
    """Only server middleware/dependency may bind a verified database pair/space.

    The coordinator may override this dependency to open simulation-specific
    sessions. Never derive space from a query/body/header supplied by a caller.
    Uninstalled integration fails closed even if the router is registered.
    """
    space = getattr(request.app.state, "access_space_key", None)
    if not isinstance(space, str) or not space:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "授权空间尚未绑定")
    service = AccessService(mysql, pg, identity, space, getattr(request.state, "request_id", None))
    try:
        yield service
    finally:
        await pg.rollback()
        await mysql.rollback()


def intent(service, request, key, *, role_id=None):
    path = request.url.path
    if role_id is not None:
        path += f"?role_id={role_id}"
    return Intent(service.space, service.identity.user_id, request.method, path, key or "")


async def execute(request, response, service, operation):
    try:
        result = await operation
        await service.mysql.commit()
    except Exception as exc:
        await service.mysql.rollback()
        if isinstance(exc, AppException) and exc.code == ErrorCode.FORBIDDEN:
            # A denied operation must not commit any preceding business writes.
            # Separate audit transaction contains no source values or purpose text.
            identity = service.identity
            grant_id = (
                request.path_params.get("id")
                if request.url.path.startswith("/api/v1/access-grants/")
                else None
            )
            service.mysql.add(
                AuditLog(
                    user_id=identity.user_id,
                    username=identity.username,
                    role_code=identity.role_code,
                    action="access_denied",
                    resource_type="access_grant" if grant_id is not None else "access_control",
                    resource_id=str(grant_id) if grant_id is not None else None,
                    access_decision="deny",
                    purpose="access_control",
                    request_id=service.request_id,
                )
            )
            if getattr(service, "denial_reason", None) == "grant_expired":
                service.mysql.add(
                    AuditLog(
                        user_id=identity.user_id,
                        username=identity.username,
                        role_code=identity.role_code,
                        action="access_grant_expired",
                        resource_type="access_grant",
                        resource_id=str(grant_id),
                        access_decision="deny",
                        purpose="access_control",
                        request_id=service.request_id,
                    )
                )
            try:
                await service.mysql.commit()
            except SQLAlchemyError:
                await service.mysql.rollback()
                raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE) from None
        if isinstance(exc, (IntegrityError, StaleDataError)):
            raise AppException(ErrorCode.VERSION_CONFLICT) from None
        if isinstance(exc, SQLAlchemyError):
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE) from None
        raise
    version = getattr(result, "row_version", None) or getattr(result, "role_version", None)
    if version is not None:
        response.headers["ETag"] = f'"{version}"'
    if isinstance(result, (s.AccessGrantOut, s.SensitiveAccessView)):
        response.headers["Cache-Control"] = "no-store"
    return ok(request, result)


@router.get("/admin/roles", response_model=ApiResponse[s.AccessRolePage])
async def roles(
    request: Request,
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    service=Depends(access_context),
):
    return await execute(request, response, service, management.list_roles(service, page, page_size))


@router.post("/admin/roles", response_model=ApiResponse[s.AccessRoleOut])
async def role_create(
    request: Request,
    response: Response,
    body: s.AccessRoleCreate,
    key: str | None = Header(None, alias="Idempotency-Key"),
    service=Depends(access_context),
):
    return await execute(
        request, response, service, management.create_role(service, body, intent(service, request, key))
    )


@router.put("/admin/roles/{id}", response_model=ApiResponse[s.AccessRoleOut])
async def role_update(
    id: PathId,
    request: Request,
    response: Response,
    body: s.AccessRoleUpdate,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    service=Depends(access_context),
):
    return await execute(
        request,
        response,
        service,
        management.update_role(service, id, body, intent(service, request, key), version),
    )


@router.get("/admin/users/role-bindings", response_model=ApiResponse[s.AccessUserPage])
async def bindings(
    request: Request,
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    service=Depends(access_context),
):
    return await execute(request, response, service, management.list_bindings(service, page, page_size))


@router.put("/admin/users/{id}/roles", response_model=ApiResponse[s.AccessUserBindings])
async def bindings_update(
    id: PathId,
    request: Request,
    response: Response,
    body: s.AccessBindingsUpdate,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    service=Depends(access_context),
):
    return await execute(
        request,
        response,
        service,
        management.replace_bindings(service, id, body, intent(service, request, key), version),
    )


@router.get("/admin/mask-rules", response_model=ApiResponse[s.MaskRulesView])
async def masks(
    request: Request,
    response: Response,
    role_id: int = Query(gt=0, le=2**53 - 1),
    service=Depends(access_context),
):
    return await execute(request, response, service, management.get_masks(service, role_id))


@router.put("/admin/mask-rules", response_model=ApiResponse[s.MaskRulesView])
async def masks_update(
    request: Request,
    response: Response,
    body: s.MaskRulesUpdate,
    role_id: int = Query(gt=0, le=2**53 - 1),
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    service=Depends(access_context),
):
    return await execute(
        request,
        response,
        service,
        management.replace_masks(
            service,
            role_id,
            body,
            intent(service, request, key, role_id=role_id),
            version,
        ),
    )


@router.get("/admin/access-choices", response_model=ApiResponse[s.AccessChoicePage])
async def choices(
    request: Request,
    response: Response,
    kind: Literal["department", "project", "talent"] = Query(),
    q: str = Query("", max_length=128),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    service=Depends(access_context),
):
    query = s.AccessChoiceQuery(kind=kind, q=q, page=page, page_size=page_size)
    return await execute(request, response, service, grants.list_choices(service, query))


@router.get("/access-grants", response_model=ApiResponse[s.AccessGrantPage])
async def grant_list(
    request: Request,
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    service=Depends(access_context),
):
    return await execute(request, response, service, grants.list_grants(service, page, page_size))


@router.post("/access-grants", response_model=ApiResponse[s.AccessGrantOut])
async def grant_create(
    request: Request,
    response: Response,
    body: s.AccessGrantCreate,
    key: str | None = Header(None, alias="Idempotency-Key"),
    service=Depends(access_context),
):
    return await execute(
        request, response, service, grants.create_grant(service, body, intent(service, request, key))
    )


@router.get("/access-grants/{id}", response_model=ApiResponse[s.AccessGrantOut])
async def grant_detail(id: PathId, request: Request, response: Response, service=Depends(access_context)):
    return await execute(request, response, service, grants.detail_grant(service, id))


@router.post("/access-grants/{id}/actions", response_model=ApiResponse[s.AccessGrantOut])
async def grant_decide(
    id: PathId,
    request: Request,
    response: Response,
    body: s.AccessGrantDecision,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    service=Depends(access_context),
):
    return await execute(
        request,
        response,
        service,
        grants.decide_grant(service, id, body, intent(service, request, key), version),
    )


@router.post("/access-grants/{id}/read", response_model=ApiResponse[s.SensitiveAccessView])
async def grant_read(
    id: PathId,
    request: Request,
    response: Response,
    body: s.SensitiveAccessRequest,
    service=Depends(access_context),
):
    return await execute(request, response, service, grants.read_granted_fields(service, id, body))

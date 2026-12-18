"""Request-scoped ORM sessions, fresh permissions, skill switches and AI limits."""

from datetime import UTC, datetime

import anyio
from fastapi import Depends, Request
from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, inspect, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.ai.llm_gateway import LLMGateway
from app.ai.rag.vectors import get_vectors
from app.core.config import get_settings
from app.core.database import get_mysql_db, get_pg_db, get_redis
from app.core.exceptions import AppException, ErrorCode, build_envelope
from app.core.security import get_current_user
from app.models.enums import DataScope, UserRole
from app.models.governance import AuthEpoch
from app.models.mysql_models import AuditLog, SkillComponent, User
from app.models.pgsql_models import TalentArchive


def out(row, schema):
    model = schema.model_validate(row)
    for name in type(model).model_fields:
        value = getattr(model, name)
        if isinstance(value, datetime) and value.tzinfo is None:
            setattr(model, name, value.replace(tzinfo=UTC))
    return model.model_dump(mode="json")


def ok(request, data=None):
    return jsonable_encoder(build_envelope(request, data))


class Context:
    def __init__(self, mysql, pg, user):
        self.mysql, self.pg, self.user = mysql, pg, user
        self.redis, self.vectors = get_redis(), get_vectors()
        self.access = None
        self.ai_audit_queue = []
        self.skills_seen = set()
        self.ai_rate_checked = False
        self.request_id = None
        self.model_execution_factory = None
        if get_settings().ai_mock_mode == "false":
            from app.services.model_routes.runtime import factory

            self.model_execution_factory = factory

    async def change_scope(self, resource, object_id, changes, version):
        from uuid import uuid4

        from app.services.access.scope_changes import apply, prepare

        # Release request locks before the durable preparation owns its sessions.
        await self.pg.rollback()
        await self.mysql.rollback()
        mysql = async_sessionmaker(self.mysql.bind, expire_on_commit=False)
        pg = async_sessionmaker(self.pg.bind, expire_on_commit=False)
        change_id = await prepare(
            mysql, pg, self.user, self.access.space, resource, object_id, changes, version, uuid4().hex
        )
        await apply(mysql, pg, change_id)
        return change_id

    async def recheck_access(self):
        if self.access is None:
            return
        from app.core.security import is_token_revoked
        from app.services.access.engine import AccessService

        if self.user.exp <= int(datetime.now(UTC).timestamp()) or await is_token_revoked(self.user.jti):
            raise AppException(ErrorCode.UNAUTHORIZED)
        async with AsyncSession(bind=self.mysql.bind, expire_on_commit=False) as mysql:
            async with AsyncSession(bind=self.pg.bind, expire_on_commit=False) as pg:
                live = AccessService(mysql, pg, self.user, self.access.space)
                await live.refresh()
                await mysql.rollback()
                await pg.rollback()

    def scope(self, statement, model=TalentArchive):
        if self.user.role_code == "employee":
            return statement.where(model.user_id == self.user.user_id)
        if self.user.data_scope == "dept":
            return statement.where(model.dept_id == self.user.dept_id)
        if self.user.data_scope == "self":
            return statement.where(model.user_id == self.user.user_id)
        return statement

    async def talent(self, id, *, lock=False, resource="talent_archive"):
        statement = select(TalentArchive).where(TalentArchive.id == id, TalentArchive.deleted_at.is_(None))
        if lock:
            statement = statement.with_for_update()
        row = await self.pg.scalar(statement)
        if row is None:
            raise AppException(ErrorCode.NOT_FOUND)
        if self.access is not None:
            await self.access.authorize(resource, "read", self.access.ref(row))
            return row
        if (
            (self.user.role_code == "employee" and row.user_id != self.user.user_id)
            or (self.user.data_scope == "dept" and row.dept_id != self.user.dept_id)
            or (self.user.data_scope == "self" and row.user_id != self.user.user_id)
        ):
            raise AppException(ErrorCode.FORBIDDEN)
        return row

    def check_dept(self, dept_id):
        if self.user.data_scope != "all" and dept_id != self.user.dept_id:
            raise AppException(ErrorCode.FORBIDDEN)

    async def skill(self, code, *, rate=False, record=True):
        skill = await self.mysql.scalar(select(SkillComponent).where(SkillComponent.skill_code == code))
        if not skill:
            raise AppException(ErrorCode.NOT_FOUND, "技能不存在")
        if not skill.is_enabled:
            raise AppException(ErrorCode.SKILL_DISABLED)
        if rate and not self.ai_rate_checked:
            key = f"tc:ratelimit:ai:{self.user.user_id}:{datetime.now(UTC):%Y%m%d%H%M}"
            count = await self.redis.incr(key)
            if count == 1:
                await self.redis.expire(key, 60)
            if count > get_settings().ai_rate_limit_per_minute:
                raise AppException(ErrorCode.RATE_LIMITED)
            self.ai_rate_checked = True
        if record and code not in self.skills_seen:
            await self.mysql.execute(
                update(SkillComponent)
                .where(SkillComponent.id == skill.id)
                .values(call_count=SkillComponent.call_count + 1)
                .execution_options(synchronize_session=False)
            )
            self.skills_seen.add(code)
        return skill

    def gateway(self, code, agent, request_id=None):
        gateway = LLMGateway(
            user_id=self.user.user_id,
            request_id=request_id or self.request_id,
            agent_type=agent,
            skill_code=code,
            audit_queue=self.ai_audit_queue,
            execution=self.model_execution_factory(self, code, agent)
            if self.model_execution_factory
            else None,
        )
        if gateway.execution is not None and getattr(gateway.execution, "live", False):
            gateway.mock = False  # Explicit server-installed, per-request approved executor only.
        if not gateway.mock:
            gateway.policy_embedding_pin = gateway.settings.embedding_model
        gateway.assistant_memory = getattr(self, "assistant_memory", [])
        gateway.assistant_preferences = getattr(self, "assistant_preferences", {})
        gateway.before_call = getattr(self, "assistant_active_check", None)
        if hasattr(self, "assistant_model_modes"):
            self.assistant_model_modes.append("simulated" if gateway.mock else "live")
        if gateway.execution is not None:
            gateway.execution.retry_claim = getattr(self, "assistant_retry_claim", None)
            gateway.execution.before_attempt = gateway.before_call
        return gateway

    def audit(self, action, resource, id=None, detail=None, request_id=None):
        if self.access is not None and detail is not None:
            detail = {"detail_redacted": True}
        self.mysql.add(
            AuditLog(
                user_id=self.user.user_id,
                username=self.user.username,
                role_code=self.user.role_code,
                action=action,
                resource_type=resource,
                resource_id=str(id) if id is not None else None,
                detail_json=detail,
                request_id=request_id or self.request_id,
            )
        )

    async def save(self):
        try:
            await self.recheck_access()
            await self.pg.commit()
            await self.mysql.commit()
            for db in (self.pg, self.mysql):
                for row in list(db.identity_map.values()):
                    if inspect(row).expired_attributes:
                        await db.refresh(row)
            await self.flush_ai_audit()
        except Exception:
            await self.pg.rollback()
            await self.mysql.rollback()
            raise

    async def flush_ai_audit(self):
        if self.ai_audit_queue:
            async with AsyncSession(bind=self.mysql.bind, expire_on_commit=False) as audit_db:
                audit_db.add_all(self.ai_audit_queue)
                await audit_db.commit()
            self.ai_audit_queue.clear()


async def get_context(
    mysql=Depends(get_mysql_db),
    pg=Depends(get_pg_db),
    user=Depends(get_current_user),
    request: Request = None,
):
    live = await mysql.get(User, user.user_id)
    if not live or not live.is_active or live.deleted_at:
        raise AppException(ErrorCode.UNAUTHORIZED)
    # Legacy filters cannot enforce extended Standard scopes yet.
    if live.role_code not in set(UserRole) or live.data_scope not in set(DataScope):
        raise AppException(ErrorCode.FORBIDDEN)
    # Entry snapshot only. Do not keep a locking read across streams or model calls.
    epoch_row = await mysql.scalar(
        select(AuthEpoch).where(AuthEpoch.user_id == live.id).execution_options(populate_existing=True)
    )
    epoch = epoch_row.epoch if epoch_row is not None and epoch_row.blocked_by is None else None
    if epoch is None or epoch != user.auth_epoch:
        raise AppException(ErrorCode.FORBIDDEN, "授权已变化，请重新登录")
    user = user.model_copy(
        update={
            k: getattr(live, k) for k in ("username", "display_name", "role_code", "dept_id", "data_scope")
        }
    )
    ctx = Context(mysql, pg, user)
    # Server-owned mapping only. An arbitrary access-space string is not a
    # projection namespace and must never select another collection.
    from app.core import standard

    if request is not None and getattr(request.app.state, "access_space_key", None) == "m0":
        standard.validate(get_settings())
        from app.ai.milvus_init import STANDARD_SPACE

        ctx.policy_projection_namespace = STANDARD_SPACE
    if request is not None:
        installed = getattr(request.state, "model_execution_factory",
                            getattr(request.app.state, "model_execution_factory", None))
        if installed is not None:
            ctx.model_execution_factory = installed
    ctx.request_id = getattr(request.state, "request_id", None) if request is not None else None
    if request is not None and request.headers.get("Idempotency-Key"):
        from app.services.model_routes.execution import digest

        ctx.model_call_key = digest([user.user_id, request.method, request.url.path,
                                     request.headers["Idempotency-Key"]])
    try:
        if request is not None and getattr(request.app.state, "access_policy_ready", False):
            from app.services.access.engine import AccessService

            ctx.access = AccessService(
                mysql, pg, user, getattr(request.app.state, "access_space_key", None)
            )
            await ctx.access.refresh()
        yield ctx
    except AppException as exc:
        if exc.code == ErrorCode.FORBIDDEN and ctx.access is not None:
            await pg.rollback()
            await mysql.rollback()
            mysql.add(
                AuditLog(
                    user_id=user.user_id,
                    username=user.username,
                    role_code=user.role_code,
                    action="access_denied",
                    resource_type="http_access",
                    access_decision="deny",
                    purpose="business_access",
                    request_id=ctx.request_id,
                )
            )
            await mysql.commit()
        raise
    finally:
        with anyio.CancelScope(shield=True):
            await pg.rollback()
            await mysql.rollback()
            await ctx.flush_ai_audit()


def roles(*allowed):
    async def dependency(ctx=Depends(get_context)):
        if ctx.user.role_code not in allowed:
            raise AppException(ErrorCode.FORBIDDEN)
        return ctx

    return dependency


def global_resource(resource, action, *legacy_roles):
    """A shared catalogue or governance mutation cannot inherit a primary role."""
    legacy = roles(*legacy_roles)

    async def dependency(ctx=Depends(get_context)):
        if ctx.access is None:
            return await legacy(ctx)
        await ctx.access.authorize(resource, action)
        return ctx

    return dependency


async def employee_actor(ctx=Depends(get_context)):
    enabled = (
        ctx.access.has_identity("employee") if ctx.access is not None else ctx.user.role_code == "employee"
    )
    if not enabled:
        raise AppException(ErrorCode.FORBIDDEN)
    return ctx


async def page(db, statement, page=1, page_size=20, transform=lambda row: row):
    total = await db.scalar(select(func.count()).select_from(statement.order_by(None).subquery()))
    rows = (await db.scalars(statement.offset((page - 1) * page_size).limit(page_size))).all()
    return {"items": [transform(r) for r in rows], "total": total, "page": page, "page_size": page_size}

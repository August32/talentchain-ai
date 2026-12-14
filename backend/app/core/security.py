"""24h JWT 身份鉴权、Redis 登出黑名单、密码哈希与四角色 RBAC 权限守卫（严格对齐 05 §1 & §3.1）."""

import logging
import uuid
from collections.abc import Callable, Coroutine
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.database import get_redis
from app.core.exceptions import AppException, ErrorCode
from app.models.enums import DataScope, UserRole

logger = logging.getLogger(__name__)

bearer_scheme = HTTPBearer(auto_error=False)

# Redis 离线时的内存兜底黑名单（同时支撑无外部依赖的快速单测）
_LOCAL_REVOKED_JTIS: set[str] = set()


class CurrentUser(BaseModel):
    user_id: int
    username: str
    display_name: str
    role_code: UserRole
    dept_id: int | None = None
    data_scope: DataScope = DataScope.SELF
    jti: str
    exp: int
    # Legacy tokens remain decodable; new access endpoints require an initialized
    # current epoch separately. A missing claim is never equivalent to epoch 1.
    auth_epoch: int | None = Field(default=None, strict=True, ge=1, le=2**53 - 1)


def hash_password(raw_password: str) -> str:
    return bcrypt.hashpw(raw_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(raw_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(raw_password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(
    *,
    user_id: int,
    username: str,
    display_name: str,
    role_code: UserRole | str,
    dept_id: int | None = None,
    data_scope: DataScope | str = DataScope.SELF,
    expires_seconds: int | None = None,
    auth_epoch: int | None = None,
) -> tuple[str, int]:
    settings = get_settings()
    ttl = expires_seconds or settings.jwt_expire_seconds
    now = datetime.now(UTC)
    exp_dt = now + timedelta(seconds=ttl)
    payload = {
        "sub": str(user_id),
        "username": username,
        "display_name": display_name,
        "role_code": str(role_code),
        "dept_id": dept_id,
        "data_scope": str(data_scope),
        "jti": uuid.uuid4().hex,
        "iat": int(now.timestamp()),
        "exp": int(exp_dt.timestamp()),
    }
    if auth_epoch is not None:
        if type(auth_epoch) is not int or not 1 <= auth_epoch <= 2**53 - 1:
            raise ValueError("Invalid authorization epoch")
        payload["auth_epoch"] = auth_epoch
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return token, ttl


def decode_access_token(token: str) -> CurrentUser:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
        return CurrentUser(
            user_id=int(payload["sub"]),
            username=str(payload["username"]),
            display_name=str(payload.get("display_name", payload["username"])),
            role_code=UserRole(payload["role_code"]),
            dept_id=payload.get("dept_id"),
            data_scope=DataScope(payload.get("data_scope", "self")),
            jti=str(payload["jti"]),
            exp=int(payload["exp"]),
            auth_epoch=payload.get("auth_epoch"),
        )
    except (jwt.PyJWTError, KeyError, ValueError) as exc:
        raise AppException(ErrorCode.UNAUTHORIZED, "登录凭证无效或已过期，请重新登录") from exc


async def revoke_token_jti(jti: str, exp_timestamp: int) -> None:
    """将主动登出的 JWT jti 写入 Redis 黑名单 (tc:auth:denylist:{jti}) 并同步内存兜底."""
    _LOCAL_REVOKED_JTIS.add(jti)
    remaining = max(60, exp_timestamp - int(datetime.now(UTC).timestamp()))
    try:
        r_client = get_redis()
        await r_client.setex(f"tc:auth:denylist:{jti}", remaining, "1")
    except Exception as exc:
        logger.warning("Redis unavailable when revoking jti, fallback to memory set: %s", exc)


async def is_token_revoked(jti: str) -> bool:
    if jti in _LOCAL_REVOKED_JTIS:
        return True
    try:
        r_client = get_redis()
        val = await r_client.get(f"tc:auth:denylist:{jti}")
        return val is not None
    except Exception:
        return False


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> CurrentUser:
    if credentials is None or not credentials.credentials:
        raise AppException(ErrorCode.UNAUTHORIZED, "未携带登录令牌，请先登录")
    user = decode_access_token(credentials.credentials)
    if await is_token_revoked(user.jti):
        raise AppException(ErrorCode.UNAUTHORIZED, "该登录会话已退出，请重新登录")
    return user


def require_roles(
    *allowed_roles: UserRole,
) -> Callable[..., Coroutine[Any, Any, CurrentUser]]:
    """四角色接口级 RBAC 权限拦截依赖工厂."""
    allowed_set = set(allowed_roles)

    async def _role_checker(
        current_user: CurrentUser = Depends(get_current_user),
    ) -> CurrentUser:
        if current_user.role_code not in allowed_set:
            raise AppException(
                ErrorCode.FORBIDDEN,
                f"当前角色 ({current_user.role_code}) 无权访问此接口",
            )
        return current_user

    return _role_checker

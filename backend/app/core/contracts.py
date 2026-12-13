"""Request preconditions. Persistence and authorization belong to the resource transaction."""

import hashlib
import json
import re
from dataclasses import dataclass

from fastapi import Request
from sqlalchemy.orm.exc import StaleDataError

from app.core.exceptions import AppException, ErrorCode
from app.schemas.standard import MAX_ID


def check_version(header: str | None, current: int):
    if not header or not re.fullmatch(r'"[1-9][0-9]*"', header):
        raise AppException(ErrorCode.INVALID_PARAMS, "请提供带引号的版本标记")
    if header != f'"{current}"':
        raise AppException(ErrorCode.VERSION_CONFLICT)


@dataclass(frozen=True)
class Intent:
    space: str
    actor_id: int
    method: str
    path: str
    key: str

    def __post_init__(self):
        if not self.key or not re.fullmatch("[!-~]{1,128}", self.key):
            raise AppException(ErrorCode.INVALID_PARAMS, "缺少或无效的请求标识")

    def fingerprint(self, payload: dict) -> tuple[str, str]:
        def digest(value):
            encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
            return hashlib.sha256(encoded).hexdigest()

        return digest([self.space, self.actor_id, self.method.upper(), self.path, self.key]), digest(
            payload
        )

    def check(
        self, payload: dict, *, recorded_digest: str | None, if_match: str | None, current: int
    ) -> bool:
        """After reauthorization, check a locked record for this scope before testing the version."""
        if recorded_digest is not None:
            if self.fingerprint(payload)[1] != recorded_digest:
                raise AppException(ErrorCode.VERSION_CONFLICT)
            return True
        check_version(if_match, current)
        return False


async def request_guard(request: Request):
    for key, value in (*request.path_params.items(), *request.query_params.multi_items()):
        if key == "task_id" and "/talents/tasks/" in request.url.path:
            continue
        if key == "id" or key.endswith("_id"):
            if re.fullmatch(r"[+-]?[0-9]+", value.strip()) and (
                len(value) > 32 or abs(int(value)) > MAX_ID
            ):
                raise AppException(ErrorCode.INVALID_PARAMS, "标识超出安全整数范围")
    try:
        yield
    except StaleDataError as exc:
        raise AppException(ErrorCode.VERSION_CONFLICT) from exc

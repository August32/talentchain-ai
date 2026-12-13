"""统一业务错误码、业务异常与全局异常拦截器（对齐 05 §6，绝不泄露内部堆栈）."""

import logging
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

logger = logging.getLogger(__name__)


class ErrorCode:
    OK = 0
    INVALID_PARAMS = 40001
    FILE_LIMIT_EXCEEDED = 40002
    UNSUPPORTED_FILE_TYPE = 40003
    SQL_GUARD_BLOCKED = 40004
    UNAUTHORIZED = 40101
    FORBIDDEN = 40301
    NOT_FOUND = 40401
    APPROVAL_ALREADY_PROCESSED = 40901
    VERSION_CONFLICT = 40902
    WORKFLOW_REQUIRED = 40903
    DEPENDENCY_UNAVAILABLE = 50302
    SKILL_DISABLED = 42301
    RATE_LIMITED = 42901
    INTERNAL_ERROR = 50000
    AI_UPSTREAM_ERROR = 50001
    DIFY_BRIDGE_UNAVAILABLE = 50301


DEFAULT_ERROR_MESSAGES: dict[int, tuple[int, str]] = {
    ErrorCode.INVALID_PARAMS: (400, "请求参数校验未通过"),
    ErrorCode.FILE_LIMIT_EXCEEDED: (400, "单次最多上传 20 个文件，且单文件不超过 20MB"),
    ErrorCode.UNSUPPORTED_FILE_TYPE: (400, "不支持的文件格式，请上传允许的文档或图片格式"),
    ErrorCode.SQL_GUARD_BLOCKED: (400, "智能问数仅支持统计查询，已拦截修改类指令"),
    ErrorCode.UNAUTHORIZED: (401, "登录状态已失效，请重新登录"),
    ErrorCode.FORBIDDEN: (403, "当前账号角色无权执行此操作"),
    ErrorCode.NOT_FOUND: (404, "请求的数据不存在或已被删除"),
    ErrorCode.APPROVAL_ALREADY_PROCESSED: (409, "该审批事项已处理，请勿重复提交"),
    ErrorCode.VERSION_CONFLICT: (409, "版本已变化或同一请求标识被用于不同内容，请刷新后核对"),
    ErrorCode.WORKFLOW_REQUIRED: (409, "请进入新版审批流程处理"),
    ErrorCode.DEPENDENCY_UNAVAILABLE: (503, "依赖服务暂不可用，请稍后重试"),
    ErrorCode.SKILL_DISABLED: (423, "该 AI 技能当前已被管理员停用"),
    ErrorCode.RATE_LIMITED: (429, "AI 调用过于频繁，请稍候再试"),
    ErrorCode.INTERNAL_ERROR: (500, "系统内部服务异常，请稍后重试"),
    ErrorCode.AI_UPSTREAM_ERROR: (502, "AI 模型服务响应超时或繁忙，请点击重试"),
    ErrorCode.DIFY_BRIDGE_UNAVAILABLE: (
        503,
        "Dify 扩展中台未启动或连接失败（内置核心智能体不受影响）",
    ),
}


class AppException(Exception):
    """统一可预期业务异常."""

    def __init__(
        self,
        code: int,
        message: str | None = None,
        http_status: int | None = None,
        data: Any = None,
    ) -> None:
        default_status, default_msg = DEFAULT_ERROR_MESSAGES.get(code, (400, "业务请求处理失败"))
        self.code = code
        self.message = message or default_msg
        self.http_status = http_status or default_status
        self.data = data
        super().__init__(self.message)


def get_request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "")


def build_envelope(
    request: Request,
    data: Any = None,
    code: int = ErrorCode.OK,
    message: str = "ok",
) -> dict[str, Any]:
    from app.schemas.standard import check_ids

    check_ids(data)
    return {
        "code": code,
        "message": message,
        "data": data,
        "request_id": get_request_id(request),
    }


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppException)
    async def handle_app_exception(request: Request, exc: AppException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.http_status,
            content=build_envelope(request, data=exc.data, code=exc.code, message=exc.message),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_exception(request: Request, exc: RequestValidationError) -> JSONResponse:
        first_err = exc.errors()[0] if exc.errors() else {}
        loc = ".".join(str(x) for x in first_err.get("loc", []) if x != "body")
        msg = f"请求参数不合法: {loc} ({first_err.get('msg', 'invalid')})" if loc else "请求参数校验未通过"
        return JSONResponse(
            status_code=400,
            content=build_envelope(request, data=None, code=ErrorCode.INVALID_PARAMS, message=msg),
        )

    @app.exception_handler(HTTPException)
    async def handle_http_exception(request: Request, exc: HTTPException) -> JSONResponse:
        status_to_code = {
            401: ErrorCode.UNAUTHORIZED,
            403: ErrorCode.FORBIDDEN,
            404: ErrorCode.NOT_FOUND,
            409: ErrorCode.APPROVAL_ALREADY_PROCESSED,
            429: ErrorCode.RATE_LIMITED,
        }
        biz_code = status_to_code.get(exc.status_code, ErrorCode.INVALID_PARAMS)
        _, default_msg = DEFAULT_ERROR_MESSAGES.get(biz_code, (exc.status_code, "请求处理失败"))
        detail = exc.detail if isinstance(exc.detail, str) else default_msg
        return JSONResponse(
            status_code=exc.status_code,
            content=build_envelope(request, data=None, code=biz_code, message=detail),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_exception(request: Request, exc: Exception) -> JSONResponse:
        req_id = get_request_id(request)
        logger.exception("Unhandled server exception [request_id=%s]: %s", req_id, exc)
        _, safe_msg = DEFAULT_ERROR_MESSAGES[ErrorCode.INTERNAL_ERROR]
        return JSONResponse(
            status_code=500,
            content=build_envelope(request, data=None, code=ErrorCode.INTERNAL_ERROR, message=safe_msg),
        )

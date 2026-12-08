"""全链路 X-Request-ID 注入与结构化请求审计耗时中间件."""

import logging
import time
import uuid
from datetime import UTC, datetime

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response

logger = logging.getLogger("talentchain.access")


def generate_request_id() -> str:
    date_tag = datetime.now(UTC).strftime("%Y%m%d")
    return f"req_{date_tag}_{uuid.uuid4().hex[:8]}"


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        incoming_id = request.headers.get("X-Request-ID", "").strip()
        req_id = incoming_id or generate_request_id()
        request.state.request_id = req_id

        start = time.perf_counter()
        response = await call_next(request)
        cost_ms = round((time.perf_counter() - start) * 1000, 1)

        response.headers["X-Request-ID"] = req_id
        logger.info(
            "%s %s -> %s (%sms) [request_id=%s]",
            request.method,
            request.url.path,
            response.status_code,
            cost_ms,
            req_id,
        )
        return response

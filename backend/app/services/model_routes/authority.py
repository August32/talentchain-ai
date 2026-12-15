"""Conservative source authority for approved server-owned payload snapshots."""

from dataclasses import dataclass

from app.core.exceptions import AppException, ErrorCode
from app.services.model_routes.execution import digest
from app.services.model_routes.routing import AuthorizedInputs


@dataclass(frozen=True)
class SourceRef:
    resource: str
    talent_id: int
    version: int


class SourceAuthority:
    """Bind the final full payload, then reauthorize every referenced source.

    All contents, including user text/history/images/tools/derived values and
    system prompt slots, conservatively remain sensitive. This implemented
    authority never downgrades a payload to cloud-eligible public data.
    """

    def __init__(self, ctx, payload, sources):
        self.ctx, self.payload_digest, self.sources = ctx, digest(payload), tuple(sources)

    async def __call__(self, payload):
        if self.ctx.access is None or not self.sources or digest(payload) != self.payload_digest:
            raise AppException(ErrorCode.FORBIDDEN, "输入来源或最终载荷不完整")
        await self.ctx.recheck_access()
        for source in self.sources:
            row = await self.ctx.talent(source.talent_id, resource=source.resource)
            await self.ctx.pg.refresh(row)
            if row.row_version != source.version:
                raise AppException(ErrorCode.VERSION_CONFLICT, "模型来源版本已变化")
        return AuthorizedInputs(("sensitive",), True)

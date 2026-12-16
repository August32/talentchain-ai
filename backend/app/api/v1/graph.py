"""Graph endpoints; coordinator registers this router."""

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse

from app.ai.graph.service import graph_correction, graph_entities, graph_paths, graph_sync
from app.schemas import responses as r
from app.schemas.knowledge import (
    GraphCorrection,
    GraphCorrectionReceipt,
    GraphNode,
    GraphPathsRequest,
    GraphPathsView,
    GraphQuestion,
    GraphSyncRequest,
    GraphSyncView,
)
from app.schemas.standard import TaskReceipt
from app.services.chat_service import event
from app.services.context import get_context, ok
from app.workers.graph import enqueue

router = APIRouter()


@router.get("/graph/entities", responses=r.documented(r.Items[GraphNode]))
async def entities(
    request: Request,
    q: str = Query("", max_length=100),
    query: str | None = Query(None, max_length=100),
    kind: str = Query("", max_length=64),
    limit: int = Query(30, ge=1, le=50),
    ctx=Depends(get_context),
):
    return ok(request, {"items": await graph_entities(ctx, query if query is not None else q, limit, kind)})


@router.post("/graph/paths", responses=r.documented(GraphPathsView))
async def paths(request: Request, body: GraphPathsRequest, ctx=Depends(get_context)):
    return ok(request, await graph_paths(ctx, body))


@router.post("/graph/corrections", responses=r.documented(GraphCorrectionReceipt))
async def correction(request: Request, body: GraphCorrection, ctx=Depends(get_context)):
    return ok(request, await graph_correction(ctx, body))


@router.get("/graph/sync", responses=r.documented(GraphSyncView))
async def sync(request: Request, ctx=Depends(get_context)):
    return ok(request, await graph_sync(ctx))


@router.post("/graph/rebuilds", responses=r.documented(TaskReceipt))
async def rebuild(
    request: Request,
    body: GraphSyncRequest,
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
    ctx=Depends(get_context),
):
    return ok(request, await enqueue(ctx, body, idempotency_key))


@router.post("/graph/stream", response_class=StreamingResponse, responses=r.STREAM)
async def stream(request: Request, body: GraphQuestion, ctx=Depends(get_context)):
    result = await graph_paths(ctx, body)

    async def produce():
        yield event(
            "meta",
            {
                "mode": "stateless",
                "session_id": None,
                "message_id": None,
                "request_id": request.state.request_id,
            },
        )
        # Recheck the full path immediately before emitting any source-derived text.
        fresh = await graph_paths(ctx, body)
        if fresh != result:
            yield event("error", {"code": 40301, "message": "图谱来源已变化，请重新查询"})
            return
        if result.status == "unavailable":
            yield event("error", {"code": 50302, "message": "图谱服务暂不可用"})
            return
        text = "\n".join(
            f"已核验关系（{'事实' if edge.layer == 'fact' else '推断'}）："
            + "；".join(e.snippet for e in edge.evidence)
            for edge in result.edges
        )
        yield event("delta", {"content": text or "当前没有可核验的可见关系路径。"})
        yield event("done", {"token_usage": {"prompt_tokens": 0, "completion_tokens": 0}, "latency_ms": 0})

    return StreamingResponse(produce(), media_type="text/event-stream")

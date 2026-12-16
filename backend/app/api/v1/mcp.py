"""Stateless JSON-RPC MCP adapter over the same four authorized read tools."""
import json

from fastapi import APIRouter, Depends, Request, Response
from pydantic import ValidationError

from app.ai.mcp import TOOLS, active, call
from app.core.exceptions import AppException
from app.schemas.assistant import ReadToolCall
from app.schemas.mcp import PROTOCOL, negotiate
from app.services.context import get_context

router = APIRouter()


@router.post("/mcp")
async def rpc(request: Request, ctx=Depends(get_context)):
    identifier = None
    try:
        body = await request.json()
        if not isinstance(body, dict) or body.get("jsonrpc") != "2.0":
            raise ValueError("invalid JSON-RPC")
        identifier = body.get("id")
        await active(ctx)
        method = body.get("method")
        if method == "initialize":
            result = negotiate(body.get("params", {}).get("protocolVersion", ""),
                               request.headers.get("accept", ""))
        else:
            if request.headers.get("mcp-protocol-version") != PROTOCOL:
                raise ValueError("unsupported protocol")
            if method == "notifications/initialized" and "id" not in body:
                return Response(status_code=202)
            if method == "ping":
                result = {}
            elif method == "tools/list":
                available = []
                resources = dict(search_talent="talent_archive", search_job="position_matching",
                                 search_policy="policy_kb", query_metrics="analytics")
                for name, skill in TOOLS.items():
                    if not await ctx.access.any_authorized(resources[name]):
                        continue
                    try:
                        await ctx.skill(skill, record=False)
                    except AppException:
                        continue
                    available.append({"name": name, "description": "Authorized read-only query",
                                      "inputSchema": {
                                          "type": "object", "additionalProperties": False,
                                          "properties": {"query": {"type": "string", "maxLength": 1000},
                                                         "limit": {"type": "integer", "minimum": 1,
                                                                   "maximum": 20}},
                                          "required": ["query"],
                                      }})
                result = {"tools": available}
            elif method == "tools/call":
                params = body.get("params", {})
                arguments = params.get("arguments", {})
                value = ReadToolCall.model_validate({**arguments, "tool": params.get("name")})
                data = (await call(ctx, value)).model_dump(mode="json")
                result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}],
                          "isError": False}
            else:
                return {"jsonrpc": "2.0", "id": identifier,
                        "error": {"code": -32601, "message": "Method not found"}}
        return {"jsonrpc": "2.0", "id": identifier, "result": result}
    except (ValueError, TypeError, ValidationError):
        ctx.audit("mcp_protocol_rejected", "mcp")
        await ctx.mysql.commit()
        return {"jsonrpc": "2.0", "id": identifier,
                "error": {"code": -32602, "message": "Invalid request parameters"}}
    except AppException as exc:
        ctx.audit("mcp_protocol_denied", "mcp")
        await ctx.mysql.commit()
        return {"jsonrpc": "2.0", "id": identifier,
                "error": {"code": -32001, "message": "Tool access denied or unavailable",
                          "data": {"code": exc.code}}}

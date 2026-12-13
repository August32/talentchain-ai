"""Read-only MCP transport contract for offline verification. No public endpoint until M8."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PROTOCOL = "2025-11-25"
TOOLS = frozenset({"search_talent", "search_job", "search_policy", "query_metrics"})


class ToolCall(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Literal["search_talent", "search_job", "search_policy", "query_metrics"]
    arguments: dict = Field(default_factory=dict)

    def authorize(self, actions: frozenset[str]) -> None:
        if f"mcp:{self.name}" not in actions:
            raise PermissionError("Tool not granted")


def negotiate(requested: str, accept: str) -> dict:
    types = {part.partition(";")[0].strip().lower() for part in accept.split(",")}
    if not requested or not {"application/json", "text/event-stream"} <= types:
        raise ValueError("Expected Streamable HTTP negotiation")
    return {
        "protocolVersion": PROTOCOL,
        "capabilities": {"tools": {"listChanged": False}},
        "serverInfo": {"name": "talentchain", "version": "1.0"},
    }


def authorized_tools(version: str, actions: frozenset[str]) -> list[str]:
    if version != PROTOCOL:
        raise ValueError("Unsupported MCP-Protocol-Version")
    return sorted(name for name in TOOLS if f"mcp:{name}" in actions)

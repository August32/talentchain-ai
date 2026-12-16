"""Only pinned, local, deterministic Dify workflows are authorized in M8."""

import json
from uuid import UUID

import httpx

from app.core.exceptions import AppException, ErrorCode


class UncertainRun(Exception):
    """A POST may have reached Dify. Never automatically repeat it."""


def validate_binding(binding):
    if (
        binding.get("base_url") != "http://127.0.0.1:28088/v1"
        or binding.get("deterministic") is not True
        or not binding.get("api_key")
    ):
        raise AppException(ErrorCode.FORBIDDEN, "仅允许隔离Standard的无模型固定版本绑定")
    try:
        UUID(binding["workflow_id"])
    except (ValueError, KeyError, TypeError):
        raise AppException(ErrorCode.INVALID_PARAMS, "缺少固定发布版本ID") from None


async def execute_workflow(config, inputs, user_id):
    # Retained import/signature for old integrations, with no unscoped transport path.
    raise AppException(ErrorCode.FORBIDDEN, "Dify执行须通过已测试发布的版本化流程及来源校验")


async def run_pinned(binding, payload, user_id, on_started):
    validate_binding(binding)
    try:
        async with httpx.AsyncClient(timeout=30, follow_redirects=False, trust_env=False) as client:
            async with client.stream(
                "POST",
                binding["base_url"] + "/workflows/" + binding["workflow_id"] + "/run",
                headers={"Authorization": "Bearer " + binding["api_key"]},
                json={
                    "inputs": {"payload": json.dumps(payload, ensure_ascii=False)},
                    "response_mode": "streaming",
                    "user": str(user_id),
                },
            ) as response:
                response.raise_for_status()
                count = 0
                async for line in response.aiter_lines():
                    count += len(line)
                    if count > 1000000:
                        raise ValueError("oversized response")
                    if not line.startswith("data:"):
                        continue
                    frame = json.loads(line[5:].strip())
                    if frame.get("event") == "workflow_started":
                        run_id = frame.get("workflow_run_id") or frame.get("data", {}).get("id")
                        UUID(run_id)
                        await on_started(run_id)
                    elif frame.get("event") == "workflow_finished":
                        data = frame["data"]
                        return data
        raise UncertainRun()
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise UncertainRun() from exc


async def reconcile(binding, run_id):
    validate_binding(binding)
    try:
        UUID(run_id)
        async with httpx.AsyncClient(timeout=15, follow_redirects=False, trust_env=False) as client:
            response = await client.get(
                binding["base_url"] + "/workflows/run/" + run_id,
                headers={"Authorization": "Bearer " + binding["api_key"]},
            )
            response.raise_for_status()
            return response.json()
    except (httpx.HTTPError, ValueError, TypeError):
        raise UncertainRun() from None

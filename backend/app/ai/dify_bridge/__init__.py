"""Optional Dify connector. Its availability cannot affect core agents."""

import httpx

from app.core.exceptions import AppException, ErrorCode


async def execute_workflow(config, inputs, user_id):
    try:
        async with httpx.AsyncClient(timeout=30, follow_redirects=False) as client:
            response = await client.post(
                config["base_url"].rstrip("/") + "/workflows/run",
                headers={"Authorization": f"Bearer {config['api_key']}"},
                json={"inputs": inputs, "response_mode": "blocking", "user": str(user_id)},
            )
            response.raise_for_status()
            result = response.json()
            if result.get("data", {}).get("status") == "failed":
                raise ValueError("workflow failed")
            return result
    except (httpx.HTTPError, KeyError, ValueError):
        raise AppException(ErrorCode.DIFY_BRIDGE_UNAVAILABLE) from None

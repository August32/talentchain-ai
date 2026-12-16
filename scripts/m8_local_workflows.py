"""Provision/run only our three model-free apps in isolated Standard Dify."""
import asyncio
import base64
import json
import sys
from pathlib import Path

import httpx
from sqlalchemy import select

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.ai.dify_bridge import run_pinned
from app.core.config import get_settings
from app.core.database import close_db_and_redis, get_mysql_db
from app.core.standard import check, require
from app.models.mysql_models import SkillComponent
from app.services.tasks.ledger import digest
from app.services.workflows.definitions import (
    CODES,
    definition,
    definition_hash,
    expected,
)

PRIVATE = Path("D:/TalentChain-Standard/private/workflow")
RECORD = PRIVATE / "m8-apps.json"


def provision():
    require((PRIVATE / "isolated.yaml").is_file(), "isolated Workflow not provisioned")
    owner = json.loads((PRIVATE / "owner.json").read_text())
    owner["password"] = base64.b64encode(owner["password"].encode()).decode()
    saved = json.loads(RECORD.read_text()) if RECORD.exists() else {}
    bindings = {}
    with httpx.Client(base_url="http://127.0.0.1:28088/console/api/", timeout=40,
                      trust_env=False, follow_redirects=False) as client:
        client.post("login", json=owner).raise_for_status()
        client.headers["X-CSRF-Token"] = client.cookies["csrf_token"]
        for code in CODES:
            spec = definition(code)
            entry = saved.get(code, {})
            if not entry:
                app = client.post("apps", json=spec["app"]).raise_for_status().json()
                entry = saved[code] = {"app_id": app["id"]}
                RECORD.write_text(json.dumps(saved))
            app_id = entry["app_id"]
            current = client.get(f"apps/{app_id}").raise_for_status().json()
            require(current["name"] == spec["app"]["name"], "unexpected workflow app owner")
            draft = f"apps/{app_id}/workflows/draft"
            existing = client.get(draft)
            old = existing.json() if existing.status_code == 200 else {}
            if old.get("graph") != spec["workflow"]["graph"]:
                data = {k: v for k, v in spec["workflow"].items() if k != "environment_variables"}
                if old.get("hash"):
                    data["hash"] = old["hash"]
                response = client.post(draft, json=data)
                if response.status_code >= 400:
                    raise RuntimeError("Local Dify draft rejected: " + response.text[:1500])
            published = client.get(f"apps/{app_id}/workflows/publish").raise_for_status().json()
            if not published or published.get("graph") != spec["workflow"]["graph"]:
                response = client.post(f"apps/{app_id}/workflows/publish", json={
                    "marked_name": "Interview local", "marked_comment": "model-free synthetic only",
                })
                if response.status_code >= 400:
                    raise RuntimeError("Local publish rejected: " + response.text[:2000])
                published = client.get(f"apps/{app_id}/workflows/publish").raise_for_status().json()
            require(published["graph"] == spec["workflow"]["graph"], "published definition mismatch")
            keys = client.get(f"apps/{app_id}/api-keys").raise_for_status().json()["data"]
            key = keys[0] if keys else client.post(f"apps/{app_id}/api-keys").raise_for_status().json()
            bindings[code] = {
                "base_url": "http://127.0.0.1:28088/v1", "api_key": key["token"],
                "workflow_id": published["id"], "code": code,
                "definition_hash": definition_hash(code), "deterministic": True,
            }
            entry["workflow_id"] = published["id"]
            RECORD.write_text(json.dumps(saved))
    return bindings


async def main():
    await check(get_settings())
    bindings = await asyncio.to_thread(provision)
    results = []
    for code, binding in bindings.items():
        payload = {"code": code, "items": [{"synthetic": True, "evidence": "local-smoke"}]}
        payload["source_hash"] = digest(payload)
        started = []
        async def record(run_id, destination=started):
            destination.append(run_id)
        remote = await run_pinned(binding, payload, 1, record)
        require(remote.get("status") == "succeeded", "Dify execution did not succeed")
        output = remote.get("outputs", {}).get("result")
        require(json.loads(output) == expected(payload), "unexpected Dify output")
        results.append({"code": code, "run_id": started[-1], "status": remote["status"],
                        "total_tokens": remote.get("total_tokens", 0), "external_cost": 0})
    async for db in get_mysql_db():
        row = await db.scalar(select(SkillComponent).where(
            SkillComponent.skill_code == "dify_workflow_runner"
        ).with_for_update())
        require(row is not None and row.provider_type == "dify", "missing explicit Dify skill")
        row.config_json = {**(row.config_json or {}), "workflow_bindings": {
            value["workflow_id"]: value for value in bindings.values()
        }}
        await db.commit()
    target = ROOT / ".standard-local/m8-real-dify.json"
    target.write_text(json.dumps({"synthetic": True, "model_free": True, "runs": results}, indent=2))
    print(json.dumps({"real_dify_runs": len(results), "all_succeeded": True, "cost": 0,
                      "evidence": str(target), "credentials_printed": False}))
    await close_db_and_redis()


if __name__ == "__main__":
    asyncio.run(main())

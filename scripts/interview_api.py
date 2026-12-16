"""Real local synthetic HTTP/Redis-worker checks. Never emits tokens or credentials."""
import json
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
ACCOUNTS = json.loads(Path("D:/TalentChain-Standard/private/interview-demo.json").read_text())["accounts"]


def login(client, role):
    response = client.post("/api/v1/auth/login", json=ACCOUNTS[role])
    response.raise_for_status()
    return {"Authorization": "Bearer " + response.json()["data"]["access_token"]}


def call(client, method, path, headers, body=None, key=None, version=None):
    extra = dict(headers)
    if key:
        extra["Idempotency-Key"] = key
    if version:
        extra["If-Match"] = f'"{version}"'
    response = client.request(method, "/api/v1" + path, headers=extra, json=body)
    if response.status_code != 200:
        raise RuntimeError(f"{method} {path}: HTTP {response.status_code}: {response.text[:300]}")
    return response.json()["data"]


def wait_run(client, task_id, headers, workflow=False):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        data = call(client, "GET", f"/workflows/runs/{task_id}" if workflow else f"/tasks/{task_id}", headers)
        if data["status"] == "succeeded":
            return data
        if data["status"] in ("failed", "cancelled", "paused"):
            raise RuntimeError("Task did not complete: " + str(data))
        time.sleep(0.5)
    raise RuntimeError("Worker task timed out")


def main():
    results = {}
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=45, trust_env=False) as client:
        admin = login(client, "admin")
        # Normal admin governance grants only the synthetic HR workflow maintenance rights.
        users = call(client, "GET", "/admin/users/role-bindings?page_size=100", admin)["items"]
        if {u["username"] for u in users} != {a["username"] for a in ACCOUNTS.values()}:
            raise RuntimeError("Non-demo account present; refusing synthetic provisioning")
        roles = call(client, "GET", "/admin/roles?page_size=100", admin)["items"]
        operator = next((r for r in roles if r["code"] == "interview_workflow_operator"), None)
        if not operator:
            operator = call(client, "POST", "/admin/roles", admin, {
                "code": "interview_workflow_operator", "rules": [
                    {"resource": "skills", "action": "manage", "effect": "allow", "scope_type": "all"},
                ],
            }, "interview-workflow-role")
        person = next(u for u in users if u["username"] == ACCOUNTS["hr"]["username"])
        if operator["id"] not in {b["role_id"] for b in person["bindings"]}:
            bindings = [{k: b[k] for k in ("role_id", "scope_type")} for b in person["bindings"]]
            bindings.append({"role_id": operator["id"], "scope_type": "all"})
            call(client, "PUT", f'/admin/users/{person["user_id"]}/roles', admin,
                 {"bindings": bindings}, "interview-workflow-binding", person["row_version"])
        hr = login(client, "hr")
        employee = login(client, "employee")
        scope = {"metric": "structure"}
        stream = client.post("/api/v1/ask-data/stream", headers=hr,
                             json={"question": "当前授权部门人才结构", "scope": scope})
        stream.raise_for_status()
        events = {}
        for frame in stream.text.split("\n\n"):
            if frame.startswith("event: "):
                name, data = frame.split("\ndata: ", 1)
                events[name[7:]] = json.loads(data)
        if "done" not in events:
            raise RuntimeError("Statistics stream did not complete: " + stream.text[-500:])
        body = {"session_id": events["meta"]["session_id"], "message_id": events["meta"]["message_id"],
                "query_id": events["chart_data"]["analytics_result"]["query_id"], "export_format": "docx"}
        export = call(client, "POST", "/ask-data/exports", hr, body, "report-" + body["query_id"])
        wait_run(client, export["task_id"], hr)
        downloaded = client.get(f'/api/v1/ask-data/exports/{export["task_id"]}/download', headers=hr)
        if downloaded.status_code != 200 or not downloaded.content.startswith(b"PK"):
            raise RuntimeError("Authorized Word download failed")
        denied = client.get(f'/api/v1/ask-data/exports/{export["task_id"]}/download', headers=employee)
        if denied.status_code != 403:
            raise RuntimeError("Cross-role export guard failed")
        results["report"] = {"task_id": export["task_id"], "status": "succeeded",
                             "word_bytes": len(downloaded.content), "employee_denied": 403}
        skills = call(client, "GET", "/skills", hr)["items"]
        component = next(s for s in skills if s["skill_code"] == "dify_workflow_runner")
        bindings = component["config_json"]["workflow_bindings"]
        ref = next(ref for ref, binding in bindings.items() if binding["code"] == "talent_monthly")
        versions = call(client, "GET", "/workflows", hr)["items"]
        version = next((v for v in versions if v["workflow_ref"] == ref), None)
        if version is None:
            version = call(client, "POST", "/workflows", hr, {
                "code": "talent_monthly", "skill_code": "dify_workflow_runner", "workflow_ref": ref,
                "reason": "仅合成面试数据，正常授权工作流联调",
            })
        tested = call(client, "POST", f'/workflows/{version["id"]}/actions', hr, {
            "action": "test", "expected_version": version["version_no"], "scope": scope,
        }, "interview-monthly-test")
        wait_run(client, tested["task_id"], hr, True)
        call(client, "POST", f'/workflows/{version["id"]}/actions', hr, {
            "action": "publish", "expected_version": version["version_no"], "confirmed": True,
        }, "interview-monthly-publish")
        run = call(client, "POST", f'/workflows/{version["id"]}/actions', hr, {
            "action": "run", "expected_version": version["version_no"], "scope": scope,
        }, "interview-monthly-run")
        data = wait_run(client, run["task_id"], hr, True)
        results["workflow"] = {"task_id": data["task_id"], "version_no": data["version_no"],
                               "status": data["status"], "external_run_id": data["external_run_id"],
                               "draft_only": data["output"]["requires_hitl"]}
    target = ROOT / ".standard-local/interview/api-results.json"
    target.write_text(json.dumps(results, indent=2))
    print(json.dumps({"real_api_and_redis_workers": True, "results": results, "external_cost": 0}))


if __name__ == "__main__":
    main()

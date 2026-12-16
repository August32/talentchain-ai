"""Three source-authorized real platform -> Redis -> isolated Dify draft runs."""
import asyncio
import json
import time

import httpx
from interview_api import ROOT, call, login, wait_run
from interview_assessment import source


def main():
    talent_id = asyncio.run(source())[0]
    evidence = []
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=45, trust_env=False) as client:
        hr = login(client, "hr")
        components = call(client, "GET", "/skills", hr)["items"]
        skill = next(row for row in components if row["skill_code"] == "dify_workflow_runner")
        bindings = skill["config_json"]["workflow_bindings"]
        documents = call(client, "GET", "/kb/documents?page_size=100", hr)["items"]
        policy = next(row for row in documents if row["visibility_level"] == "public" and row["current_version_id"])
        inputs = {
            "talent_monthly": {"scope": {"metric": "structure"}},
            "department_training": {"talent_ids": [talent_id]},
            "policy_impact": {"policy_version_ids": [policy["current_version_id"]]},
        }
        for code, data in inputs.items():
            ref = next(ref for ref, binding in bindings.items() if binding["code"] == code)
            versions = call(client, "GET", "/workflows", hr)["items"]
            version = next((v for v in versions if v["workflow_ref"] == ref), None)
            if version is None:
                version = call(client, "POST", "/workflows", hr, {
                    "code": code, "skill_code": "dify_workflow_runner", "workflow_ref": ref,
                    "reason": "面试演示：当前授权合成业务来源，0模型费用",
                })
            prefix = code + "-" + str(time.time_ns())
            url = f'/workflows/{version["id"]}/actions'
            test = call(client, "POST", url, hr, {
                "action": "test", "expected_version": version["version_no"], **data,
            }, prefix + "-test")
            wait_run(client, test["task_id"], hr, True)
            call(client, "POST", url, hr, {
                "action": "publish", "expected_version": version["version_no"], "confirmed": True,
            }, prefix + "-publish")
            run = call(client, "POST", url, hr, {
                "action": "run", "expected_version": version["version_no"], **data,
            }, prefix + "-run")
            output = wait_run(client, run["task_id"], hr, True)
            assert output["output"]["requires_hitl"] is True and output["output"]["status"] == "draft"
            evidence.append({"code": code, "workflow_version_id": version["id"],
                             "task_id": output["task_id"], "status": output["status"],
                             "external_run_id": output["external_run_id"], "draft_only": True})
    target = ROOT / ".standard-local/interview/workflow-source-results.json"
    target.write_text(json.dumps(evidence, indent=2))
    print(json.dumps({"real_platform_redis_dify": True, "synthetic": True, "runs": evidence, "cost": 0}))


if __name__ == "__main__":
    main()

"""Real local evaluation HTTP smoke; frozen model cases remain unexecuted."""
import json
import time

import httpx
from interview_api import ROOT, call, login


def main():
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=45, trust_env=False) as client:
        admin, hr = login(client, "admin"), login(client, "hr")
        datasets = call(client, "GET", "/eval/datasets", admin)["items"]
        output = []
        for dataset in datasets:
            run = call(client, "POST", "/eval/runs", admin,
                       {"dataset_version": dataset["version"]},
                       "interview-eval-" + str(time.time_ns()))
            if dataset["kind"] == "offline_non_model_baseline":
                assert run["executed"] == 10 and run["passed"] == 10 and run["failed"] == 0, run
            else:
                assert run["total"] == run["untested"] == 660 and run["executed"] == 0, run
            assert run["cost"] in ("0", "0.000000") and run["external_calls"] == 0
            exported = client.post(f'/api/v1/eval/runs/{run["id"]}/actions',
                                   headers={**admin, "Idempotency-Key": "export-" + str(run["id"])},
                                   json={"action": "export"})
            assert exported.status_code == 200 and "attachment" in exported.headers["Content-Disposition"]
            assert "reference_answer" not in exported.text and "input_data" not in exported.text
            output.append({k: run[k] for k in ("id", "kind", "status", "total", "executed", "passed",
                                               "failed", "untested", "cost", "external_calls")})
        denied = client.get("/api/v1/eval/datasets", headers=hr)
        assert denied.status_code == 403
    (ROOT / ".standard-local/interview/evaluation-results.json").write_text(json.dumps(output, indent=2))
    print(json.dumps({"real_local_api": True, "runs": output, "hr_denied": 403}))


if __name__ == "__main__":
    main()

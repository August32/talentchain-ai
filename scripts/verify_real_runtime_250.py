"""User-authorized batch2 verification. Checkpoints prevent blind paid replays."""

import json
import time
from pathlib import Path

import httpx
from interview_api import login, wait_run

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".standard-local/real-runtime/paid-250"
OUT.mkdir(parents=True, exist_ok=True)


def events(text):
    result = {}
    parts = []
    for frame in text.split("\n\n"):
        if frame.startswith("event: "):
            name, data = frame.split("\ndata: ", 1)
            name = name[7:]
            data = json.loads(data)
            result[name] = data
            if name == "delta":
                parts.append(data.get("content", ""))
    return result, "".join(parts)


def main():
    with httpx.Client(
        base_url="http://127.0.0.1:8000", timeout=100, trust_env=False
    ) as client:
        admin, hr = login(client, "admin"), login(client, "hr")
        status = client.get("/api/v1/admin/model-runtime", headers=admin).json()["data"]
        assert (
            status["budget"]["batch_id"] == 2
            and status["budget"]["status"] == "approved"
        )
        initial = json.loads(
            (OUT / "browser-analytics.json").read_text(encoding="utf-8")
        )[0]
        assert initial["events"]["done"]
        for case in ["followup", "policy", "assessment", "training"]:
            output = OUT / (case + ".json")
            claim = OUT / (case + ".started")
            if output.exists():
                continue
            if claim.exists():
                raise RuntimeError(
                    case + " already started; reconcile before any repeat"
                )
            current = client.get("/api/v1/admin/model-runtime", headers=admin).json()[
                "data"
            ]["budget"]
            if current["calls_claimed"] >= 27:
                raise RuntimeError("Insufficient shared call slots; stop")
            claim.write_text(str(time.time()))
            started = time.monotonic()
            head = {**hr, "Idempotency-Key": "runtime250-" + case}
            if case == "followup":
                body = {
                    "question": "沿用上一问口径，说明占比和未知项。",
                    "session_id": initial["events"]["meta"]["session_id"],
                    "previous_message_id": initial["events"]["meta"]["message_id"],
                }
                response = client.post(
                    "/api/v1/ask-data/stream", headers=head, json=body
                )
                ev, text = events(response.text)
                data = {
                    "http": response.status_code,
                    "events": ev,
                    "text": text,
                    "passed": "done" in ev
                    and "分母：14" in text
                    and "不表示部门字段为空的记录被排除" in text,
                }
                if data["passed"]:
                    assert (
                        ev["chart_data"]["rows"]
                        == initial["events"]["chart_data"]["rows"]
                    )
            elif case == "policy":
                response = client.post(
                    "/api/v1/policy/stream",
                    headers=head,
                    json={
                        "question": "在职员工每年必须完成多少学时的数字化与AI培训？",
                        "retrieval_mode": "single",
                    },
                )
                ev, text = events(response.text)
                data = {
                    "http": response.status_code,
                    "events": ev,
                    "text": text,
                    "passed": "done" in ev
                    and "24" in text
                    and bool(ev.get("citations", {}).get("citations")),
                }
            elif case == "assessment":
                response = client.post(
                    "/api/v1/assessments/generate",
                    headers=head,
                    json={
                        "talent_ids": [24],
                        "job_id": 9,
                        "difficulty_level": "L3",
                        "question_count": 6,
                        "time_limit_minutes": 30,
                    },
                )
                body = response.json()
                data = {
                    "http": response.status_code,
                    "body": body,
                    "passed": response.status_code == 200,
                }
                if data["passed"]:
                    assert (
                        body["data"]["approval_ids"]
                        and len(body["data"]["preview_papers"]) == 1
                    )
            else:
                response = client.post(
                    "/api/v1/training/plans/generate",
                    headers=head,
                    json={"talent_id": 24, "baseline_assessment_id": 3},
                )
                body = response.json()
                data = {
                    "http": response.status_code,
                    "body": body,
                    "passed": response.status_code == 200,
                }
                if data["passed"]:
                    assert body["data"]["plan"]["status"] == "draft"
            data["latency_ms"] = int((time.monotonic() - started) * 1000)
            output.write_text(
                json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            print(
                json.dumps(
                    {
                        "case": case,
                        "http": data["http"],
                        "passed": data["passed"],
                        "latency_ms": data["latency_ms"],
                    }
                ),
                flush=True,
            )
        # Export is program-owned and uses the same current authorized message/source.
        output = OUT / "export.json"
        if not output.exists():
            record = json.loads((OUT / "followup.json").read_text(encoding="utf-8"))
            if record["passed"]:
                ev = record["events"]
                value = ev["chart_data"]["analytics_result"]
                body = {
                    "session_id": ev["meta"]["session_id"],
                    "message_id": ev["meta"]["message_id"],
                    "query_id": value["query_id"],
                    "export_format": "docx",
                }
                response = client.post(
                    "/api/v1/ask-data/exports",
                    headers={**hr, "Idempotency-Key": "runtime250-export"},
                    json=body,
                )
                response.raise_for_status()
                task = response.json()["data"]
                wait_run(client, task["task_id"], hr)
                file = client.get(
                    f"/api/v1/ask-data/exports/{task['task_id']}/download", headers=hr
                )
                assert file.status_code == 200 and file.content.startswith(b"PK")
                (OUT / "report.docx").write_bytes(file.content)
                output.write_text(
                    json.dumps(
                        {
                            "task_id": task["task_id"],
                            "word_bytes": len(file.content),
                            "same_scope": True,
                            "passed": True,
                        }
                    )
                )
                print(
                    json.dumps(
                        {"case": "export", "passed": True, "task_id": task["task_id"]}
                    )
                )


if __name__ == "__main__":
    main()

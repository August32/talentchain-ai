"""Real current-source analytics API, live bounded interpretation, authorized Word export."""

import json
from pathlib import Path

import httpx
from interview_api import call, login, wait_run

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".standard-local/model-smoke/analytics.json"


def main():
    if OUT.exists():
        print("Existing analytics evidence retained; not repeating paid cases")
        return
    with httpx.Client(
        base_url="http://127.0.0.1:8001", timeout=50, trust_env=False
    ) as client:
        hr = login(client, "hr")
        all_events = []
        for index, question in enumerate(
            [
                "统计当前在职人才的部门分布，说明分母与未知项。",
                "沿用上一问口径，再解释各部门占比并说明未知项。",
            ]
        ):
            body = {"question": question}
            if index == 0:
                body["scope"] = {"metric": "structure", "population": "active"}
            else:
                body.update(
                    session_id=all_events[0]["meta"]["session_id"],
                    previous_message_id=all_events[0]["meta"]["message_id"],
                )
            header = (
                "smoke-real-analytics-first"
                if index == 0
                else "smoke-real-analytics-followup"
            )
            response = client.post(
                "/api/v1/ask-data/stream",
                headers={**hr, "X-Smoke-Case": header},
                json=body,
            )
            events = {}
            text = []
            for frame in response.text.split("\n\n"):
                if frame.startswith("event: "):
                    name, data = frame.split("\ndata: ", 1)
                    name = name[7:]
                    data = json.loads(data)
                    events[name] = data
                    if name == "delta":
                        text.append(data.get("content", ""))
            if "done" not in events:
                (OUT.parent / "analytics-failure.txt").write_text(
                    response.text, encoding="utf-8"
                )
                raise RuntimeError(
                    "Analytics stream did not complete; see local server log"
                )
            events["model_text"] = "".join(text)
            all_events.append(events)
            (OUT.parent / f"analytics-{index}.json").write_text(
                json.dumps(events, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        first, last = all_events
        assert (
            first["chart_data"]["analytics_result"]["scope"]
            == last["chart_data"]["analytics_result"]["scope"]
        )
        assert first["chart_data"]["rows"] == last["chart_data"]["rows"]
        value = last["chart_data"]["analytics_result"]
        body = {
            "session_id": last["meta"]["session_id"],
            "message_id": last["meta"]["message_id"],
            "query_id": value["query_id"],
            "export_format": "docx",
        }
        task = call(
            client, "POST", "/ask-data/exports", hr, body, "smoke-real-analytics-export"
        )
        wait_run(client, task["task_id"], hr)
        file = client.get(
            f"/api/v1/ask-data/exports/{task['task_id']}/download", headers=hr
        )
        assert file.status_code == 200 and file.content.startswith(b"PK")
        (OUT.parent / "analytics.docx").write_bytes(file.content)
        result = {
            "same_scope": True,
            "same_rows": True,
            "total": value["total"],
            "task_id": task["task_id"],
            "word_bytes": len(file.content),
            "interpretations": [e["model_text"] for e in all_events],
        }
        OUT.write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(json.dumps({k: v for k, v in result.items() if k != "interpretations"}))


if __name__ == "__main__":
    main()

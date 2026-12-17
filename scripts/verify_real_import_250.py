"""One synthetic scanned resume through the normal upload and durable import path."""

import json
import time
from pathlib import Path

import httpx
from interview_api import login
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".standard-local/real-runtime/paid-250"


def main():
    marker = OUT / "scan-import.started"
    if marker.exists():
        raise RuntimeError(
            "Upload already started; inspect existing task, never upload blindly again"
        )
    with httpx.Client(
        base_url="http://127.0.0.1:8000", timeout=110, trust_env=False
    ) as client:
        admin, hr = login(client, "admin"), login(client, "hr")
        budget = client.get("/api/v1/admin/model-runtime", headers=admin).json()[
            "data"
        ]["budget"]
        assert (
            budget["batch_id"] == 2
            and budget["status"] == "approved"
            and budget["calls_claimed"] <= 24
        )
        picture = Image.new("RGB", (900, 480), "white")
        draw = ImageDraw.Draw(picture)
        font = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 26)
        text = "SYNTHETIC TEST RESUME - NO REAL PERSON\nName: Synthetic QA251\nEducation: Bachelor degree\nExperience: 4 years Python and SQL development\nSkills: Python, SQL, RAG\nNo phone number, email or date of birth provided."
        draw.multiline_text((35, 35), text, font=font, fill="black", spacing=14)
        file = OUT / "synthetic-qa251.png"
        picture.save(file)
        marker.write_text("one authorized scan upload")
        began = time.monotonic()
        with file.open("rb") as content:
            response = client.post(
                "/api/v1/talents/upload",
                headers={
                    **hr,
                    "Idempotency-Key": "runtime250-scan-import-after-local-lock-fix",
                },
                data={"person_status": "candidate_pool"},
                files={"files": ("synthetic-qa251.png", content, "image/png")},
            )
        record = {"upload_http": response.status_code, "upload": response.json()}
        (OUT / "scan-import.json").write_text(
            json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        response.raise_for_status()
        key = response.json()["data"]["task_id"]
        for _ in range(45):
            progress = client.get("/api/v1/talents/tasks/" + key, headers=hr).json()
            record["progress"] = progress
            (OUT / "scan-import.json").write_text(
                json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            status = progress.get("data", {}).get("status")
            if status in (
                "completed",
                "failed",
                "partial_failed",
                "succeeded",
                "partial",
            ):
                break
            time.sleep(1)
        record["latency_ms"] = int((time.monotonic() - began) * 1000)
        (OUT / "scan-import.json").write_text(
            json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(
            json.dumps(
                {
                    "upload_http": response.status_code,
                    "task_id": key,
                    "status": status,
                    "latency_ms": record["latency_ms"],
                }
            )
        )


if __name__ == "__main__":
    main()

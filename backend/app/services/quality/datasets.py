"""Independent synthetic inputs. No mutation or injection into a live demonstration."""

from copy import deepcopy
from datetime import date
from random import Random

from app.services.quality.rules import fingerprint


def generate(seed: int, purpose: str):
    if purpose not in ("normal", "anomaly", "frozen"):
        raise ValueError("unknown dataset purpose")
    rng = Random(f"quality-1:{purpose}:{seed}")
    # Disjoint stable business keys even when the numeric seed is reused.
    key = f"{purpose}-{seed}-{rng.randrange(10**12)}"
    data = {
        "departments": [{"id": 1, "dept_code": key, "dept_name": "研发部"}],
        "positions": [{"id": 1, "dept_id": 1, "job_name": "研发工程师", "jd_raw_text": "平台研发"}],
        "users": [{"id": 1}],
        "talent_archives": [
            {
                "id": 1,
                "full_name": "林知远",
                "highest_education": "本科",
                "person_status": "in_service",
                "dept_id": 1,
                "job_id": 1,
                "user_id": 1,
                "email": key + "@example.invalid",
                "work_experiences": [],
            }
        ],
        "certificates": [
            {"id": 1, "talent_id": 1, "valid_from": date(2024, 1, 1), "expires_on": date(2035, 1, 1)}
        ],
    }
    indexed = {"talent_archives": {1: 1}}
    if purpose == "anomaly":
        data["talent_archives"].append({**deepcopy(data["talent_archives"][0]), "id": 2})
        data["talent_archives"][0]["highest_education"] = ""
        data["talent_archives"][0]["work_experiences"] = [
            {"start_date": "2020-01-01", "end_date": "2023-01-01"},
            {"start_date": "2022-01-01", "end_date": "2024-01-01"},
        ]
        data["positions"][0]["dept_id"] = 999
        data["certificates"][0]["expires_on"] = date(2025, 1, 1)
        indexed["talent_archives"] = {1: 0}
    return {
        "version": "quality-1",
        "purpose": purpose,
        "key": key,
        "data": data,
        "index": indexed,
        "digest": fingerprint(data),
    }

"""Private server-owned runtime policy. Never discovers legacy dotenv credentials."""

import json
import os
from datetime import UTC, datetime
from pathlib import Path

PATH = Path("D:/TalentChain-Standard/private/model-runtime.json")
CREDENTIALS = Path("D:/TalentChain-Standard/private/model-smoke.json")
MODELS = {
    "chat": "qwen-plus",
    "embedding": "text-embedding-v4",
    "rerank": "gte-rerank-v2",
    "vision": "qwen3.5-ocr",
}
PRICES = {"chat": ("0.8", "2"), "embedding": ("0.5", "0"), "rerank": ("0.8", "0"), "vision": ("0.5", "2")}


def mode():
    return "real" if os.getenv("TC_AI_MODE") == "real" else "demo"


def policy():
    try:
        data = json.loads(PATH.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            return {}
        if (
            data.get("models") != MODELS
            or data.get("price_date") != "2026-12-17"
            or (datetime.now(UTC).date() - datetime.fromisoformat(data["price_date"]).date()).days > 7
        ):
            return {}
        return data
    except (OSError, ValueError, TypeError):
        return {}


def credentials():
    try:
        data = json.loads(CREDENTIALS.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            return None
        if (
            data.get("base_url") != "https://dashscope.aliyuncs.com/compatible-mode/v1"
            or not isinstance(data.get("api_key"), str)
            or not data["api_key"]
        ):
            return None
        return data
    except (OSError, ValueError, TypeError):
        return None

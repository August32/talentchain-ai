"""Offline credential/price preflight only. Never sends a model request or prints secrets."""

import argparse
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit


def inspect(path):
    if not path.is_file():
        return {"ready": False, "reason": "missing_standard_model_config", "external_calls": 0}
    try:
        config = json.loads(path.read_text(encoding="utf-8-sig"))
        url = urlsplit(config.get("base_url", ""))
        official = (
            url.scheme == "https" and url.hostname == "dashscope.aliyuncs.com"
            and url.path.rstrip("/") == "/compatible-mode/v1" and not url.query
            and not url.fragment and not url.username and not url.password and not url.port
        )
        ready = (
            official and bool(config.get("api_key")) and config.get("model") == "qwen-plus"
            and config.get("region") == "beijing" and config.get("currency") == "CNY"
            and config.get("input_per_million") == "0.8" and config.get("output_per_million") == "2"
            and config.get("batch_budget") == "5.00" and config.get("batch_call_limit") == 30
            and config.get("price_checked_date") == "2026-12-17"
        )
        return {"ready": ready, "key_present": bool(config.get("api_key")),
                "official_beijing_endpoint": official,
                "model": "qwen-plus" if config.get("model") == "qwen-plus" else "unsupported",
                "external_calls": 0, "reason": "preflight_only_not_business_acceptance"}
    except (ValueError, TypeError, OSError, AttributeError):
        return {"ready": False, "reason": "invalid_config_redacted", "external_calls": 0}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path,
                        default=Path("D:/TalentChain-Standard/private/model-smoke.json"))
    result = inspect(parser.parse_args().config)
    print(json.dumps(result))
    sys.exit(0 if result["ready"] else 2)

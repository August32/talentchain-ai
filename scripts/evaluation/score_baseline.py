"""Isolated offline DeepEval runner. Both positive and negative cases are tested."""

import json
import os
import socket
import sys
from pathlib import Path

for key in list(os.environ):
    if key.upper() not in {"SYSTEMROOT", "TEMP", "TMP", "PATH", "LOCALAPPDATA", "USERPROFILE", "APPDATA"}:
        del os.environ[key]
os.environ.update(
    DEEPEVAL_TELEMETRY_OPT_OUT="YES", DEEPEVAL_DISABLE_DOTENV="1", DEEPEVAL_RESULTS_FOLDER=str(Path.cwd())
)


def blocked(*args, **kwargs):
    raise RuntimeError("Network access is disabled for offline evaluation")


socket.socket.connect = blocked
socket.create_connection = blocked

from deepeval.metrics import BaseMetric  # noqa: E402 - scrub credentials before importing SDK
from deepeval.test_case import LLMTestCase  # noqa: E402


class Exact(BaseMetric):
    threshold = 1.0

    def measure(self, test_case, *args, **kwargs):
        self.score = float(test_case.actual_output == test_case.expected_output)
        self.success = self.score == 1
        return self.score

    async def a_measure(self, test_case, *args, **kwargs):
        return self.measure(test_case)

    def is_successful(self):
        return self.success


def main():
    rows = json.loads(Path(sys.argv[1]).read_text("utf8"))
    if not isinstance(rows, list) or not rows or len({r["case_id"] for r in rows}) != len(rows):
        raise ValueError("Missing or duplicate observations")
    results = []
    for row in rows:
        if not all(isinstance(row[k], str) for k in ("input", "actual_output", "expected_output")):
            raise ValueError("Incomplete observation")
        metric = Exact()
        score = metric.measure(
            LLMTestCase(
                input=row["input"],
                actual_output=row["actual_output"],
                expected_output=row["expected_output"],
            )
        )
        results.append({"case_id": row["case_id"], "score": score})
    passed = sum(r["score"] == 1 for r in results)
    Path(sys.argv[2]).write_text(
        json.dumps(
            {
                "kind": "offline_non_model_baseline",
                "total": len(rows),
                "passed": passed,
                "results": results,
                "real_model_evaluation": False,
            },
            indent=2,
        ),
        "utf8",
    )
    return 0 if passed == len(rows) else 1


if __name__ == "__main__":
    raise SystemExit(main())

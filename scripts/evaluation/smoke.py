"""Offline, synthetic metric. This entry point never initializes a judge or external client."""

import os
from pathlib import Path

for key in list(os.environ):
    if key.upper() not in {
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "PATH",
        "LOCALAPPDATA",
        "USERPROFILE",
        "APPDATA",
    }:
        del os.environ[key]
os.environ.update(
    DEEPEVAL_TELEMETRY_OPT_OUT="YES",
    DEEPEVAL_DISABLE_DOTENV="1",
    DEEPEVAL_RESULTS_FOLDER=str(Path.cwd()),
)

from deepeval.metrics import BaseMetric
from deepeval.test_case import LLMTestCase


class Exact(BaseMetric):
    threshold = 1.0

    def measure(self, test_case, *args, **kwargs):
        self.success = test_case.actual_output == test_case.expected_output
        self.score = float(self.success)
        return self.score

    async def a_measure(self, test_case, *args, **kwargs):
        return self.measure(test_case)

    def is_successful(self):
        return self.success


for output, expected in (("ok", 1), ("incorrect", 0)):
    case = LLMTestCase(input="synthetic", actual_output=output, expected_output="ok")
    if Exact().measure(case) != expected:
        raise RuntimeError("Unexpected score")
print("DeepEval offline synthetic score check passed. No model evaluation.")

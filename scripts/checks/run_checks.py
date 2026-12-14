"""Local checks with explicit evidence. Never starts services, deploys or calls model APIs."""

import argparse
import hashlib
import json
import os
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = Path("D:/TalentChain-Standard/runtime/Scripts/python.exe")
UV = Path.home() / ".local/bin/uv.exe"
BASELINE = ROOT / "backend/tests/evaluation"
RELEASE_GATES = (
    "golden_model_660",
    "backend_coverage_85",
    "permissions_coverage_95",
    "frontend_coverage_80",
    "business_chains_12",
    "functional_requirements_62",
    "load_targets",
    "recovery",
    "deployment",
    "security",
    "manual_review",
)


def release_errors(path):
    errors = []
    if not path.is_file():
        return ["Release evidence is missing. No release approval."]
    data = json.loads(path.read_text("utf8"))
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if data.get("revision") != revision:
        errors.append("Release evidence does not match HEAD")
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT):
        errors.append("Release requires a clean working tree")
    for gate in RELEASE_GATES:
        item = data.get("gates", {}).get(gate, {})
        if item.get("status") != "passed" or not item.get("reviewer"):
            errors.append("Unverified release gate: " + gate)
            continue
        proof = ROOT / item.get("evidence", "")
        if not proof.resolve().is_relative_to(ROOT.resolve()) or not proof.is_file():
            errors.append("Missing evidence: " + gate)
        elif hashlib.sha256(proof.read_bytes()).hexdigest() != item.get("sha256"):
            errors.append("Changed evidence: " + gate)
    frozen = json.loads((BASELINE / "manifest.json").read_text("utf8"))
    model_path = BASELINE / "model_frozen.jsonl"
    if frozen.get("real_model_cases_frozen") != 660 or not model_path.is_file():
        errors.append("660 model cases have not been reviewed, approved and frozen")
    else:
        raw = model_path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != frozen.get("model_sha256"):
            errors.append("Frozen model dataset digest mismatch")
        cases = [json.loads(line) for line in raw.decode().splitlines() if line.strip()]
        ids = [case["case_id"] for case in cases]
        if len(ids) != 660 or len(set(ids)) != 660:
            errors.append("Frozen model dataset has missing or duplicate cases")
        for group, target in frozen["real_model_targets"].items():
            if sum(case["group"] == group for case in cases) != target:
                errors.append("Wrong model stratum size: " + group)
        if set(ids) != set(data.get("golden", {}).get("case_ids", [])):
            errors.append("Model observations do not cover the entire frozen set")
    golden = data.get("golden", {})
    if golden.get("total") != 660 or golden.get("unmeasured", 660) != 0:
        errors.append("All 660 frozen model cases must be measured")
    for group, target in {"backend": 0.85, "permissions": 0.95, "frontend": 0.80}.items():
        item = data.get("coverage", {}).get(group, {})
        total, covered = item.get("total", 0), item.get("covered", 0)
        if total <= 0 or not 0 <= covered <= total or covered / total < target:
            errors.append("Coverage not established: " + group)
    return errors


def execute(mode, evidence=None):
    run = (
        ROOT
        / ".standard-local/checks"
        / (datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid4().hex[:8])
    )
    run.mkdir(parents=True)
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    report = {
        "mode": mode,
        "revision": revision,
        "steps": [],
        "status": "running",
        "paid_model_calls": False,
        "automatic_deployment": False,
        "started_at": datetime.now(UTC).isoformat(),
    }
    env = {
        **os.environ,
        "TC_STANDARD": "m0",
        "UV_PROJECT_ENVIRONMENT": "D:/TalentChain-Standard/runtime",
        "PYTHONUTF8": "1",
    }
    temp = ROOT / ".standard-local/build-temp"
    temp.mkdir(parents=True, exist_ok=True)
    env.update(TEMP=str(temp), TMP=str(temp))
    drills = [
        "TC_QUALITY_DRILL",
        "TC_SIMULATION_DRILL",
        "TC_BACKUP_DRILL",
        "TC_PROJECTION_DRILL",
        "TC_MIGRATION_DRILL",
    ]
    for key in drills:
        env.pop(key, None)
    if mode in ("milestone", "release"):
        env.update(dict.fromkeys(drills, "1"))
    steps = []
    if mode == "release":
        try:
            errors = release_errors(evidence or ROOT / ".standard-local/release-evidence.json")
        except (ValueError, TypeError, KeyError) as exc:
            errors = ["Invalid release evidence: " + type(exc).__name__]
        if errors:
            report.update(status="blocked", reasons=errors, finished_at=datetime.now(UTC).isoformat())
            (run / "report.json").write_text(json.dumps(report, indent=2), "utf8")
            print(json.dumps({"status": "blocked", "report": str(run / "report.json"), "reasons": errors}))
            return 2
    if mode in ("milestone", "release"):
        steps.append(
            ("services", ROOT, ["pwsh", "-NoProfile", "-File", "scripts/standard.ps1", "check", "Graph"])
        )
    steps += [
        ("diff", ROOT, ["git", "diff", "--check"]),
        (
            "ruff",
            ROOT / "backend",
            [
                str(UV),
                "run",
                "--frozen",
                "ruff",
                "check",
                ".",
                "../scripts/checks",
                "../scripts/evaluation/score_baseline.py",
            ],
        ),
        ("manifest", ROOT / "backend", [str(RUNTIME), "tests/evaluation/baseline.py"]),
        ("candidate_audit", ROOT / "backend", [str(RUNTIME), "tests/evaluation/audit_candidates.py"]),
        ("pytest", ROOT / "backend", [str(UV), "run", "--frozen", "pytest"]),
        ("lint", ROOT / "frontend", ["pnpm.cmd", "lint"]),
        ("types", ROOT / "frontend", ["pnpm.cmd", "tsc", "--noEmit"]),
        ("unit", ROOT / "frontend", ["pnpm.cmd", "test"]),
        ("browser", ROOT / "frontend", ["pnpm.cmd", "exec", "playwright", "test"]),
    ]
    # Playwright builds its own preview using the production build command.
    try:
        for name, directory, command in steps:
            print("Checking " + name, flush=True)
            log = run / (name + ".log")
            with log.open("w", encoding="utf8") as output:
                completed = subprocess.run(
                    command, check=False, cwd=directory, env=env, stdout=output, stderr=subprocess.STDOUT
                )
            report["steps"].append({"name": name, "exit_code": completed.returncode, "log": str(log)})
            if completed.returncode:
                report["status"] = "failed"
                return 1
        report["status"] = "passed"
        return 0
    except Exception as exc:
        report.update(status="failed", error=type(exc).__name__)
        raise
    finally:
        report["finished_at"] = datetime.now(UTC).isoformat()
        (run / "report.json").write_text(json.dumps(report, indent=2), "utf8")
        print("Check report " + str(run / "report.json"), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("daily", "milestone", "release"))
    parser.add_argument("--evidence", type=Path)
    options = parser.parse_args()
    raise SystemExit(execute(options.mode, options.evidence))

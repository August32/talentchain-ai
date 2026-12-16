"""Run one reviewed M7 test with ephemeral administrator DSNs; never print credentials."""

import hashlib
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEST = "tests/standard/S7-03/test_routed_execution_live_databases.py"
TEST_SHA256 = "93af563b66db9b9e1081a5ba35ffcb59644396fcead90c24c9ff96397436c4e4"


def main():
    if len(sys.argv) != 1:
        raise RuntimeError("This runner accepts no additional test or command arguments")
    if hashlib.sha256((ROOT / "backend" / TEST).read_bytes()).hexdigest() != TEST_SHA256:
        raise RuntimeError(
            "Reviewed test changed; coordinator must review before enabling credentials"
        )
    os.environ["TC_STANDARD"] = "m0"
    sys.path.insert(0, str(ROOT / "backend"))
    from app.core.config import get_settings
    from app.core.standard import secrets, validate
    from sqlalchemy.engine import make_url

    cfg = get_settings()
    validate(cfg)
    private = secrets()
    root_password = private.get("STD_MY_ROOT", "")
    if not re.fullmatch(r"[0-9a-fA-F]{40}", root_password):
        raise RuntimeError("Missing Standard administrator credential")
    env = dict(os.environ, TC_TRAINING_ROUTED_LIVE="1", PYTHONUTF8="1")
    env.pop("PYTEST_ADDOPTS", None)
    env["TC_ASSESSMENT_MYSQL_ADMIN_DSN"] = make_url(cfg.mysql_dsn).set(
        username="root", password=root_password,
    ).render_as_string(hide_password=False)
    env["TC_ASSESSMENT_PG_ADMIN_DSN"] = cfg.pg_dsn
    evidence = ROOT / ".standard-local"
    evidence.mkdir(exist_ok=True)
    # Credentials are inherited only by this fixed test process, never put on its command line.
    # The reviewed test restricts DDL and business data to its own random namespaces.
    with (evidence / "m7-routed-realdb-admin.log").open("w", encoding="utf-8") as log:
        result = subprocess.run(
            [sys.executable, "-m", "pytest", TEST, "-q", "--tb=short",
             "--junitxml=../.standard-local/m7-routed-realdb-admin.xml"],
            cwd=ROOT / "backend", env=env, stdout=log, stderr=subprocess.STDOUT,
            check=False,
        )
    print(f"M7 real database test exit_code={result.returncode}; see local admin log/XML")
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())

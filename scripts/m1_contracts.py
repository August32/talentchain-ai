"""Print the integrated contract inventory, or compare against an M1 checkout."""

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def inventory():
    from app.core.exceptions import ErrorCode
    from app.main import app
    from app.models import MySQLBase, PgSQLBase
    from app.schemas.responses import EVENTS

    def digest(raw):
        return hashlib.sha256(raw.encode("utf8")).hexdigest()

    spec = app.openapi()
    operations = sorted(
        verb.upper() + " " + path
        for path, group in spec["paths"].items()
        for verb in group
    )
    lite = json.loads(
        (ROOT / "backend/tests/lite_contract.json").read_text(encoding="utf8")
    )
    paths = [
        *ROOT.glob("backend/alembic/versions/*/*.py"),
        *ROOT.glob("backend/app/models/*.py"),
        *ROOT.glob("frontend/src/types/*.ts"),
        ROOT / "frontend/src/styles/tokens.css",
    ]
    return {
        "schema_tables": [len(base.metadata.tables) for base in (MySQLBase, PgSQLBase)],
        "operations": len(operations),
        "legacy_missing": sorted(set(lite) - set(operations)),
        "added": sorted(set(operations) - set(lite)),
        "openapi_sha256": digest(json.dumps(spec, sort_keys=True)),
        "event_names": sorted(EVENTS),
        "business_codes": sorted(v for k, v in vars(ErrorCode).items() if k.isupper()),
        "sources": {
            p.relative_to(ROOT).as_posix(): digest(p.read_text(encoding="utf8"))
            for p in paths
        },
    }


if __name__ == "__main__":
    actual = inventory()
    if sys.argv[1:] == ["--check"]:
        expected = json.loads(
            Path(__file__).with_name("m1-contracts.json").read_text(encoding="utf8")
        )
        if actual != expected:
            raise SystemExit(
                "Review M1 differences: "
                + ", ".join(k for k in actual if actual[k] != expected.get(k))
            )
        print("M1 contracts OK")
    else:
        print(json.dumps(actual, indent=2, sort_keys=True))

"""S0-03: fail closed before opening any connection."""

from types import SimpleNamespace

import pytest

from app.core import standard


@pytest.fixture
def space(monkeypatch, tmp_path):
    monkeypatch.setenv("TC_STANDARD", "m0")
    monkeypatch.setattr(standard, "STORE", tmp_path)
    monkeypatch.setattr(
        standard,
        "secrets",
        lambda: {
            "STD_" + name: "synthetic" for name in ("MY", "PG", "RO", "REDIS", "VECTOR", "JWT", "MARK")
        },
    )
    (tmp_path / ".space").write_text("synthetic")
    return SimpleNamespace(**standard.targets())


@pytest.mark.parametrize(
    "field",
    [
        "mysql_dsn",
        "pg_dsn",
        "pg_readonly_dsn",
        "redis_url",
        "milvus_host",
        "milvus_port",
        "milvus_db_name",
        "storage_root",
        "seed_demo_data",
    ],
)
def test_target_mismatch(space, field):
    standard.validate(space)
    setattr(space, field, "wrong")
    with pytest.raises(RuntimeError, match=field):
        standard.validate(space)


def test_missing_or_foreign_marker(space, tmp_path, monkeypatch):
    marker = tmp_path / ".space"
    marker.unlink()
    with pytest.raises(RuntimeError, match="missing file marker"):
        standard.validate(space)
    marker.write_text("another-space")
    with pytest.raises(RuntimeError, match="wrong file marker"):
        standard.validate(space)
    monkeypatch.delenv("TC_STANDARD")
    with pytest.raises(RuntimeError, match="standard.ps1"):
        standard.validate(space)


def test_storage_probe_cleanup(space, tmp_path):
    standard.check_storage()
    assert list(tmp_path.iterdir()) == [tmp_path / ".space"]


def test_storage_permission_error(space, monkeypatch):
    def denied(*args, **kwargs):
        raise PermissionError("restricted process")

    monkeypatch.setattr(standard.Path, "open", denied)
    with pytest.raises(RuntimeError, match="UV_PROJECT_ENVIRONMENT"):
        standard.check_storage()

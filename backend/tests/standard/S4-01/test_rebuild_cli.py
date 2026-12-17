"""The dangerous operation is unreachable without an explicit paid flag."""
import subprocess
import sys
from pathlib import Path


def test_no_confirmation_exits_before_importing_runtime_or_credentials():
    script = Path(__file__).resolve().parents[4] / 'scripts/rebuild_real_indexes.py'
    result = subprocess.run([sys.executable, '-I', str(script)], capture_output=True, text=True, timeout=10)
    assert result.returncode == 2
    assert 'Requires --confirm-paid' in result.stderr
    assert 'Traceback' not in result.stderr

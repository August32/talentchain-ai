"""Local development admission checks, before Compose starts any service."""

import ctypes
import json
import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import yaml
from workflow import LOCK, SRC

GIB = 1024**3


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=20).strip()


def check(mode):
    graph = mode in ("graph", "full")
    workflow = mode in ("workflow", "full")
    errors = []
    memory = (ctypes.c_uint64 * 8)()
    memory[0] = ctypes.sizeof(memory)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(memory)):
        raise OSError("Cannot determine available memory")
    free = memory[2] / GIB
    limit = int(docker("info", "--format", "{{.MemTotal}}")) / GIB
    disk = min(shutil.disk_usage(p).free for p in {"D:/", Path(__file__).anchor}) / GIB
    print(
        f"{mode}: free RAM {free:.1f} GiB, Docker limit {limit:.1f} GiB, disk {disk:.1f} GiB"
    )
    if free < 1.5 or limit < 4 + graph + 4 * workflow or disk < 5:
        errors.append(
            "Insufficient resources. Close unused applications or increase Docker resources."
        )
    ports = {23306: "mysql", 25432: "pg", 26379: "redis", 29530: "vector"}
    if graph:
        ports[27687] = "graph"
    if workflow:
        ports[28088] = "nginx"
        if not (SRC / "docker-compose.yaml").is_file():
            errors.append(f"Dify distribution missing: {SRC}")
        if not LOCK.is_file():
            errors.append("Dify image lock missing")
    compose = yaml.safe_load((LOCK.parent / "standard.yml").read_text())
    images = {
        v["image"].split("@")[1]
        for k, v in compose["services"].items()
        if graph or k != "graph"
    }
    if workflow and LOCK.exists():
        images.update(
            v.split("@")[1] for v in json.loads(LOCK.read_text())["images"].values()
        )
    installed = set(
        docker("image", "ls", "--digests", "--format", "{{.Digest}}").splitlines()
    )
    for missing in sorted(images - installed):
        errors.append(
            f"Missing pinned local image {missing}. Check docker/standard.yml or workflow.lock.json."
        )
    running = docker(
        "ps",
        "--format",
        '{{.Label "com.docker.compose.project"}} '
        '{{.Label "com.docker.compose.service"}} {{.Ports}}',
    ).splitlines()
    for port, name in ports.items():
        project = "tcstd_workflow" if name == "nginx" else "tcstd_m0"
        if any(
            r.startswith(f"{project} {name} ") and f"127.0.0.1:{port}->" in r
            for r in running
        ):
            continue
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                errors.append(f"{name}: local port {port} unavailable")
    print("AI: real mode requires explicit budget; startup never sends model requests."
          if os.getenv("TC_AI_MODE") == "real" else "AI: explicit mock/demo mode.")
    if errors:
        raise SystemExit("\n".join(errors))


if __name__ == "__main__":
    check(sys.argv[1].lower())

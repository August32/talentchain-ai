"""Provision an independent Dify from local distribution templates only."""

import base64
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
from pathlib import Path

SRC = Path("D:/Dify/dify-main/docker")
ROOT = Path("D:/TalentChain-Standard/private/workflow")
LOCK = Path(__file__).resolve().parents[1] / "docker/workflow.lock.json"
ENV = {
    k: v
    for k, v in os.environ.items()
    if k.upper()
    in {
        "SYSTEMROOT",
        "USERPROFILE",
        "PATH",
        "TEMP",
        "TMP",
        "APPDATA",
        "LOCALAPPDATA",
        "HOME",
    }
}
BASE = [
    "docker",
    "compose",
    "-p",
    "tcstd_workflow",
    "--env-file",
    ".env",
    "-f",
    "docker-compose.yaml",
]


def provision():
    if not ROOT.parent.is_dir() or ROOT.resolve() != ROOT:
        raise RuntimeError("Missing or redirected Standard private directory")
    ROOT.mkdir(exist_ok=True)
    files = [Path("docker-compose.yaml")]
    for pattern in [
        "envs/**/*.defaults",
        "nginx/**/*.template",
        "nginx/docker-entrypoint.sh",
        "ssrf_proxy/*.template",
        "ssrf_proxy/docker*entrypoint.sh",
    ]:
        files.extend(sorted(p.relative_to(SRC) for p in SRC.glob(pattern)))
    digest = hashlib.sha256()
    for rel in files:
        data = (SRC / rel).read_bytes()
        digest.update(rel.as_posix().encode() + b"\0" + data)
    lock = json.loads(LOCK.read_text())
    if digest.hexdigest() != lock["templates"]:
        raise RuntimeError(
            "Dify distribution changed. Review templates before upgrading."
        )
    for rel in files:
        (ROOT / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SRC / rel, ROOT / rel)
    env = ROOT / ".env"
    if not env.exists():
        values = {"COMPOSE_PROFILES": "weaviate,postgresql,collaboration"}
        for group in (
            "DB_PASSWORD POSTGRES_PASSWORD",
            "REDIS_PASSWORD",
            "PLUGIN_DAEMON_KEY",
            "PLUGIN_DIFY_INNER_API_KEY",
            "SANDBOX_API_KEY CODE_EXECUTION_API_KEY",
            "DIFY_AGENT_LOCAL_SANDBOX_AUTH_TOKEN",
            "DIFY_AGENT_API_TOKEN AGENT_BACKEND_API_TOKEN",
            "DIFY_AGENT_SERVER_SECRET_KEY",
            "WEAVIATE_API_KEY",
            "SECRET_KEY",
        ):
            values.update(dict.fromkeys(group.split(), secrets.token_hex(24)))
        values["DIFY_AGENT_SERVER_SECRET_KEY"] = (
            base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
        )
        with env.open("x") as f:
            for key, value in values.items():
                f.write(f"{key}={value}\n")
    # Use .env only for Compose substitution. Never pass the full file to the web container.
    compose = ROOT / "docker-compose.yaml"
    compose.write_text(
        compose.read_text(encoding="utf-8").replace("./.env", "./empty.env"),
        encoding="utf-8",
    )
    (ROOT / "empty.env").write_text("")
    cfg = json.loads(
        subprocess.check_output(
            BASE + ["config", "--format", "json"], cwd=ROOT, env=ENV
        )
    )
    images = lock["images"]
    if set(cfg["services"]) != set(images):
        raise RuntimeError("Unexpected Dify service list")
    lines = ["services:"]
    volumes = set()
    for name, service in cfg["services"].items():
        lines += [f"  {name}:", "    image: " + images[name], '    restart: "no"']
        lines.extend(
            [
                "    environment:",
                '      DISABLE_TELEMETRY: "true"',
                '      NEXT_TELEMETRY_DISABLED: "1"',
            ]
        )
        if name in ("api", "api_websocket", "worker", "worker_beat"):
            lines += [
                '      SECRET_KEY: "${SECRET_KEY:?}"',
                '      CODE_EXECUTION_API_KEY: "${CODE_EXECUTION_API_KEY:?}"',
            ]
        if service.get("ports"):
            lines.append(
                '    ports: !override ["127.0.0.1:28088:80"]'
                if name == "nginx"
                else "    ports: !reset []"
            )
        mounts = []
        for v in service.get("volumes", []):
            if v["type"] == "bind" and "/volumes/" in v["source"].replace("\\", "/"):
                volume = "data_" + v["source"].replace("\\", "/").split("/volumes/")[
                    1
                ].replace("/", "_")
                volumes.add(volume)
                mounts.append(f"      - {volume}:{v['target']}")
        if mounts:
            lines += ["    volumes:", *mounts]
    (ROOT / "isolated.yaml").write_text(
        "\n".join(lines + ["volumes:", *(f"  {v}:" for v in sorted(volumes))]) + "\n"
    )


def run(action):
    if action == "up":
        provision()
    cmd = BASE + ["-f", "isolated.yaml"]
    if action == "stop" and not (ROOT / "isolated.yaml").exists():
        return
    if action == "up":
        args = ["up", "-d", "--pull", "never"]
    elif action == "stop":
        args = ["stop", "-t", "10"]
    else:
        args = ["ps", "--services", "--status", "running"]
    subprocess.run(cmd + args, cwd=ROOT, env=ENV, check=True)


def verify(wait=False):
    import time

    import httpx

    expected = set(json.loads(LOCK.read_text())["images"]) - {"init_permissions"}
    deadline = time.monotonic() + (240 if wait else 0)
    while True:
        rows = subprocess.check_output(
            BASE + ["-f", "isolated.yaml", "ps", "--format", "json"],
            cwd=ROOT,
            env=ENV,
            encoding="utf-8",
        )
        states = [json.loads(line) for line in rows.splitlines()]
        ready = {
            s["Service"]
            for s in states
            if s["State"] == "running" and s["Health"] in ("", "healthy")
        }
        local = any(
            s["Service"] == "nginx" and "127.0.0.1:28088->80/" in s["Ports"]
            for s in states
        )
        missing = expected - ready
        if local and not missing:
            try:
                with httpx.Client(
                    base_url="http://127.0.0.1:28088/console/api/",
                    trust_env=False,
                    timeout=25,
                ) as client:
                    setup = client.get("setup").raise_for_status().json()["step"]
            except httpx.HTTPError:
                pass
            else:
                with httpx.Client(
                    base_url="http://127.0.0.1:28088/console/api/",
                    trust_env=False,
                    timeout=35,
                ) as client:
                    draft(client, setup, wait)
                print("Isolated Dify: service checks and synthetic draft execution OK")
                return
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Dify not ready on 28088. Missing: {sorted(missing)}")
        time.sleep(4)


def draft(client, setup, initialize):
    """Only run our local, unpublished two-node echo. No plugins or model calls."""
    account = ROOT / "owner.json"
    if setup == "not_started" and initialize and not account.exists():
        with account.open("x") as f:
            json.dump(
                {
                    "email": "standard-local@example.com",
                    "password": "Tc9" + secrets.token_hex(16),
                },
                f,
            )
    if not account.exists():
        raise RuntimeError(
            "Missing local Dify owner. Run Workflow up on a new isolated instance."
        )
    credentials = json.loads(account.read_text())
    if setup == "not_started" and initialize:
        client.post(
            "setup", json=dict(credentials, name="Standard", language="zh-Hans")
        ).raise_for_status()
    credentials["password"] = base64.b64encode(
        credentials["password"].encode()
    ).decode()
    client.post("login", json=credentials).raise_for_status()
    client.headers["X-CSRF-Token"] = client.cookies["csrf_token"]
    path = ROOT / "draft.id"
    if not path.exists() and initialize:
        response = client.post(
            "apps", json={"name": "Standard offline readiness", "mode": "workflow"}
        )
        app = response.raise_for_status().json()["id"]
        path.write_text(app)
    url = f"apps/{path.read_text()}/workflows/draft"
    graph = {
        "nodes": [
            {
                "id": "start",
                "type": "custom",
                "position": {"x": 0, "y": 0},
                "data": {
                    "type": "start",
                    "title": "Start",
                    "variables": [
                        {
                            "variable": "probe",
                            "label": "probe",
                            "type": "text-input",
                            "required": True,
                            "max_length": 64,
                        }
                    ],
                },
            },
            {
                "id": "end",
                "type": "custom",
                "position": {"x": 300, "y": 0},
                "data": {
                    "type": "end",
                    "title": "End",
                    "outputs": [
                        {"variable": "echo", "value_selector": ["start", "probe"]}
                    ],
                },
            },
        ],
        "edges": [
            {
                "id": "start-end",
                "type": "custom",
                "source": "start",
                "target": "end",
                "sourceHandle": "source",
                "targetHandle": "target",
                "data": {"sourceType": "start", "targetType": "end"},
            }
        ],
    }
    response = client.get(url)
    if response.status_code == 404 and initialize:
        client.post(url, json={"graph": graph, "features": {}}).raise_for_status()
        response = client.get(url)
    saved = response.raise_for_status().json()
    if saved["graph"] != graph:
        raise RuntimeError("Unexpected Dify draft. Refusing execution.")
    nonce = secrets.token_hex(16)
    response = client.post(
        url + "/run", json={"inputs": {"probe": nonce}}
    ).raise_for_status()
    for line in response.text.splitlines():
        if line.startswith("data:"):
            event = json.loads(line[5:])
            if event.get("event") == "workflow_finished":
                data = event["data"]
                if data["status"] == "succeeded" and data["outputs"] == {"echo": nonce}:
                    return
    raise RuntimeError("Dify did not return the expected synthetic result")


if __name__ == "__main__":
    run(sys.argv[1])

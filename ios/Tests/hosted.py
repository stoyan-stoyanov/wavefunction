"""Opt-in, disposable live pairing against the production relay. No real chats or model calls."""

import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time

import httpx


def main():
    with socket.socket() as available:
        available.bind(("127.0.0.1", 0))
        port = str(available.getsockname()[1])
    with tempfile.TemporaryDirectory(prefix="ios-pair-") as data:
        token = secrets.token_hex(32)
        env = dict(
            os.environ,
            WAVEFUNCTION_DATA_DIR=data,
            WAVEFUNCTION_DESKTOP_TOKEN=token,
            WAVEFUNCTION_DEVELOPMENT_AUTH_BYPASS="false",
        )
        desktop = subprocess.Popen(
            [sys.executable, "scripts/coding-fixture.py", "--port", port],
            env=env,
            stdout=subprocess.DEVNULL,
        )
        app = None
        try:
            with httpx.Client(
                base_url="http://127.0.0.1:" + port,
                trust_env=False,
                headers={"Authorization": "Bearer " + token},
            ) as api:
                for _ in range(250):
                    try:
                        if api.get("/health").is_success:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(0.1)
                api.post(
                    "/api/coding/threads",
                    json={
                        "project_id": "synthetic-project",
                        "title": "Full Access",
                        "mode": "full",
                    },
                ).raise_for_status()
                transfer = api.post(
                    "/api/coding/threads", json={"project_id": "synthetic-project", "title": "Transfers", "mode": "full"}
                ).raise_for_status().json()
                base = "/api/coding/threads/" + transfer["id"]
                # More than one relay burst, including base64 and framing.
                api.post(
                    base + "/attachments",
                    files={"file": ("sample.txt", b"Wave\n" * 200_000, "text/plain")},
                ).raise_for_status()
                api.post(base + "/messages", json={"content": "fixture: image"}).raise_for_status()
                api.put("/api/remote", json={"active": True}).raise_for_status()
                invite = (
                    api.post("/api/remote/invite", json={"all_chats": True})
                    .raise_for_status()
                    .json()
                )
                app = subprocess.Popen(
                    sys.argv[1:],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    text=True,
                )
                app.stdin.write(invite["qr"].split(",", 1)[1] + "\n")
                app.stdin.close()
                code = app.stdout.readline().strip()
                assert len(code) == 6 and code == api.get("/api/remote").json()["code"]
                api.post(
                    f"/api/remote/{invite['id']}/confirm",
                    json={
                        "name": "Test phone",
                        "icon": "phone",
                        "color": "blue",
                        "control": True,
                    },
                ).raise_for_status()
                assert app.wait(90) == 0
                assert not api.get("/api/remote").json()["devices"]
                print(
                    "Passed pairing, resume with draft, Full Access chat, upload, mode change, approval challenge and decline, alerts, answer, Code edit, "
                    "diff, HTML, CSV, PDF, PNG, thumbnail, video, generated images, chunked download and disconnect."
                )
        finally:
            for child in (app, desktop):
                if child is not None and child.poll() is None:
                    child.terminate()
                    child.wait(15)


if __name__ == "__main__":
    main()

"""Opt-in hosted verification. Use a disposable desktop, Chrome profile and virtual passkey."""

import base64
import io
import os
import re
import secrets
import socket
import subprocess
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

import httpx
import zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return str(sock.getsockname()[1])


def start(stack, command, env, url):
    child = subprocess.Popen(command, env=env)

    def stop():
        child.terminate()
        try:
            child.wait(10)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()

    stack.callback(stop)
    with httpx.Client(trust_env=False, timeout=1) as client:
        for _ in range(150):
            if child.poll() is not None:
                break
            try:
                if client.get(url).is_success:
                    return
            except httpx.TransportError:
                pass
            time.sleep(0.1)
    raise RuntimeError(f"Could not start {command[0]}")


def click(page, name):
    page.get_by_role("button", name=name, exact=True).first.click()


def scan(desktop, phone, *, control):
    switch = desktop.get_by_role("switch", name="Allow control")
    assert not switch.is_checked()
    if control:
        switch.click()
    click(desktop, "Show QR code")
    qr = desktop.get_by_alt_text("Pairing QR code")
    qr.wait_for(timeout=5000)
    image = Image.open(io.BytesIO(base64.b64decode(qr.get_attribute("src").split(",")[1])))
    phone.goto(zxingcpp.read_barcode(image).text)
    phone.get_by_role("button", name="Connect once").wait_for(timeout=95000)
    assert "#" not in phone.url


def confirm(desktop, phone):
    code = phone.locator(".output").inner_text()
    assert re.fullmatch("[0-9]{6}", code)
    desktop.get_by_text(code, exact=True).wait_for()
    click(desktop, "Codes match")
    phone.get_by_role("heading", name="Projects").wait_for()
    phone.get_by_role("heading", name="Sandbox project").wait_for()
    phone.get_by_role("heading", name="Second project").wait_for()
    phone.get_by_role("button", name="Second project chat").wait_for()
    click(phone, "Welcome to Wavefunction")


def check(browser, ui, token, folder):
    desktop = browser.new_page()
    desktop.route(
        ui + "/api/**",
        lambda route: route.continue_(headers={**route.request.headers, "Authorization": f"Bearer {token}"}),
    )
    desktop.goto(ui)
    click(desktop, "Settings")
    desktop.get_by_text("Remote Control", exact=True).first.click()
    guest = browser.new_page(viewport={"width": 390, "height": 844})
    scan(desktop, guest, control=False)
    click(guest, "Connect once")
    confirm(desktop, guest)
    guest.get_by_text("View only", exact=False).wait_for()
    assert not guest.get_by_role("textbox", name="Message").is_visible()
    assert not (folder.parent / "app-data" / "remote-pairings.json").exists()
    click(guest, "Disconnect")
    guest.reload()
    guest.get_by_role("heading", name="Pair a device").wait_for()
    desktop.get_by_text("Paired devices", exact=True).wait_for(state="hidden", timeout=12000)
    print("Connected once without a passkey. No pairing survived disconnect.", flush=True)
    phone = browser.new_page(viewport={"width": 390, "height": 844})
    cdp = phone.context.new_cdp_session(phone)
    cdp.send("WebAuthn.enable")
    cdp.send(
        "WebAuthn.addVirtualAuthenticator",
        {
            "options": {
                "protocol": "ctap2",
                "transport": "internal",
                "hasResidentKey": True,
                "hasUserVerification": True,
                "isUserVerified": True,
                "automaticPresenceSimulation": True,
            }
        },
    )
    scan(desktop, phone, control=True)
    click(phone, "Remember this device")
    confirm(desktop, phone)
    phone.get_by_role("textbox", name="Message").wait_for()
    click(phone, "‹ Projects")
    phone.get_by_role("heading", name="Projects").wait_for()
    click(phone, "Lock")
    phone.reload()
    click(phone, "Unlock")
    click(phone, "Welcome to Wavefunction")
    phone.get_by_role("heading", name="Welcome to Wavefunction").wait_for()
    print("Both projects were visible. Reconnected with the saved passkey.", flush=True)
    message = phone.get_by_role("textbox", name="Message")
    message.fill("fixture: question")
    click(phone, "Send")
    phone.get_by_label(re.compile("The app starts")).fill("Stop here for now")
    click(phone, "Send answers")
    phone.get_by_text("continued with your answer", exact=False).wait_for()
    message.fill("fixture: sensor")
    click(phone, "Send")
    phone.get_by_text("Added a greeting test", exact=False).wait_for()
    assert "{name[1:]}" in (folder / "app.py").read_text()
    click(phone, "Changes")
    click(phone, "app.py")
    phone.locator("pre:visible").filter(has_text="{name[1:]}").wait_for()
    print("Answered a task question, edited the synthetic file and saw its Git diff.", flush=True)
    click(desktop, "Revoke")
    phone.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
    assert "{name[1:]}" not in phone.locator("body").inner_text()
    print("Revoked the open connection and cleared the browser.")


def main():
    with tempfile.TemporaryDirectory(prefix="wavefunction-remote-") as tmp, ExitStack() as stack:
        token = secrets.token_hex(32)
        api_port = port()
        env = dict(
            os.environ,
            WAVEFUNCTION_DEVELOPMENT_AUTH_BYPASS="false",
            WAVEFUNCTION_DESKTOP_TOKEN=token,
            WAVEFUNCTION_DATA_DIR=tmp,
        )
        api = "http://127.0.0.1:" + api_port
        start(
            stack,
            ["backend/.venv/bin/python", "scripts/coding-fixture.py", "--port", api_port],
            env,
            api + "/health",
        )
        assert httpx.get(api + "/api/remote", trust_env=False).status_code == 401
        ui_port = port()
        ui = "http://127.0.0.1:" + ui_port
        start(
            stack,
            [
                "node",
                "frontend/node_modules/vite/bin/vite.js",
                "--config",
                "frontend/vite.config.ts",
                "--host",
                "127.0.0.1",
                "--port",
                ui_port,
                "--strictPort",
                "frontend",
            ],
            dict(os.environ, WAVEFUNCTION_API_PORT=api_port),
            ui,
        )
        playwright = stack.enter_context(sync_playwright())
        browser = playwright.chromium.launch(channel="chrome")
        stack.callback(browser.close)
        check(browser, ui, token, Path(tmp) / "synthetic-repository")


if __name__ == "__main__":
    main()

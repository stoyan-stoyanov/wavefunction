"""Opt-in hosted verification. Use a disposable desktop, Chrome profile and virtual passkey."""

import base64
import io
import json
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


def scan(desktop, phone, *, customize):
    click(desktop, "Add a device")
    qr = desktop.get_by_alt_text("Pairing QR code")
    qr.wait_for(timeout=5000)
    src = qr.get_attribute("src")
    name = desktop.get_by_role("textbox", name="Device name")
    assert name.input_value()
    if customize:
        name.fill("Travel tablet")
        click(desktop, "tablet")
        click(desktop, "purple")
    assert qr.get_attribute("src") == src
    image = Image.open(io.BytesIO(base64.b64decode(src.split(",")[1])))
    phone.goto(zxingcpp.read_barcode(image).text)
    phone.get_by_role("button", name="Connect once").wait_for(timeout=95000)
    assert "#" not in phone.url


def confirm(desktop, phone):
    code = phone.locator(".output").inner_text()
    assert re.fullmatch("[0-9]{6}", code)
    desktop.get_by_text(code, exact=True).wait_for()
    click(desktop, "Codes match")
    desktop.get_by_text("Paired devices", exact=True).wait_for()
    phone.get_by_role("heading", name="Projects").wait_for()
    phone.get_by_role("heading", name="Sandbox project").wait_for()
    phone.get_by_role("heading", name="Second project").wait_for()
    phone.get_by_role("button", name="Second project chat").wait_for()
    click(phone, "Welcome to Wavefunction")


def manage(desktop, device, item):
    click(desktop, "Manage " + device)
    desktop.get_by_role("menuitem", name=item, exact=True).click()


def check_guest(browser, desktop, records):
    guest = browser.new_page(viewport={"width": 390, "height": 844})
    guest.add_init_script("""
        window.WebSocket = class extends WebSocket {
          constructor(...args) {
            super(...args);
            window.fixtureConnection = this;
          }
        };
    """)
    scan(desktop, guest, customize=False)
    click(guest, "Connect once")
    confirm(desktop, guest)
    click(guest, "Message Wavefunction")
    draft = guest.get_by_role("textbox", name="Message")
    draft.fill("A draft survives a background interruption")
    # Freeze the page like a background mobile tab and lose its WebSocket.
    cdp_guest = guest.context.new_cdp_session(guest)
    guest.context.set_offline(True)
    guest.evaluate("window.fixtureConnection.close()")
    guest.get_by_text("Reconnecting…", exact=True).wait_for()
    cdp_guest.send("Page.setWebLifecycleState", {"state": "frozen"})
    guest.context.set_offline(False)
    cdp_guest.send("Page.setWebLifecycleState", {"state": "active"})
    guest.bring_to_front()
    guest.get_by_text("Reconnecting…", exact=True).wait_for(state="hidden", timeout=65000)
    assert draft.input_value() == "A draft survives a background interruption"
    # Lose the acknowledgement after a send. Resume by reading the chat,
    # without submitting the same prompt a second time.
    draft.fill("Test an interrupted message")
    guest.evaluate("""() => {
        const ws = window.fixtureConnection;
        document.querySelector('button[aria-label="Send"]').addEventListener("click", () => {
          ws.onmessage = () => ws.close();
        }, {once:true});
    }""")
    click(guest, "Send")
    guest.get_by_text("Connection interrupted", exact=False).wait_for(timeout=25000)
    guest.get_by_text("Synthetic reply", exact=False).wait_for(timeout=65000)
    assert guest.get_by_role("group", name="Your message").count() == 1
    assert draft.input_value() == "Test an interrupted message"
    click(guest, "Back to projects")
    guest.get_by_role("button", name="Second project chat").wait_for()
    print("Returned to the same one-time session with the draft intact.", flush=True)
    assert json.loads(records.read_text())["devices"] == {}
    click(guest, "Disconnect")
    guest.reload()
    guest.get_by_role("heading", name="Pair a device").wait_for()
    desktop.get_by_text("Paired devices", exact=True).wait_for(state="hidden", timeout=12000)
    print("Connected once without a passkey. No pairing survived disconnect.", flush=True)
    return guest


def check(browser, ui, token, folder):
    desktop = browser.new_page()
    desktop.route(
        ui + "/api/**",
        lambda route: route.continue_(headers={**route.request.headers, "Authorization": f"Bearer {token}"}),
    )
    desktop.goto(ui)
    click(desktop, "Settings")
    desktop.get_by_text("Remote Control", exact=True).first.click()
    power = desktop.get_by_role("switch", name="Remote Control", exact=True)
    assert not power.is_checked()
    power.click()
    add = desktop.get_by_role("button", name="Add a device")
    add.wait_for()
    qr = desktop.get_by_alt_text("Pairing QR code")
    assert not qr.count()
    add.click()
    qr.wait_for()
    power.click()
    add.wait_for(state="hidden")
    power.click()
    add.wait_for()
    assert not qr.count()
    records = folder.parent / "app-data" / "remote-pairings.json"
    guest = check_guest(browser, desktop, records)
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
    scan(desktop, phone, customize=True)
    click(phone, "Remember this device")
    confirm(desktop, phone)
    phone.get_by_role("button", name="Message Wavefunction").wait_for()
    manage(desktop, "Travel tablet", "Change icon and color")
    for choice in ("tablet", "purple"):
        assert desktop.get_by_role("button", name=choice, exact=True).get_attribute("aria-pressed") == "true"
    click(desktop, "laptop")
    click(desktop, "green")
    click(desktop, "Save")
    manage(desktop, "Travel tablet", "Rename")
    desktop.get_by_role("textbox", name="Device name").fill("Work laptop")
    click(desktop, "Save")
    for allowed in (False, True):
        manage(desktop, "Work laptop", "Manage permissions")
        desktop.get_by_role("switch", name="View only").click()
        click(desktop, "Save")
        desktop.get_by_text("Save", exact=True).wait_for(state="hidden")
        click(phone, "Refresh")
        phone.get_by_role("button", name="Message Wavefunction").wait_for(
            state="visible" if allowed else "hidden"
        )
    add.click()
    qr.wait_for()
    desktop.get_by_text("Work laptop", exact=True).wait_for()
    click(desktop, "Cancel pairing")
    qr.wait_for(state="hidden")
    scan(desktop, guest, customize=False)
    click(guest, "Connect once")
    confirm(desktop, guest)
    guest.get_by_role("button", name="Message Wavefunction").wait_for()
    manage(desktop, "My phone", "Rename")
    desktop.get_by_role("textbox", name="Device name").fill("Guest")
    click(desktop, "Save")
    desktop.get_by_text("Guest", exact=True).wait_for()
    assert phone.get_by_role("button", name="Message Wavefunction").is_visible()
    power.click()
    add.wait_for(state="hidden")
    guest.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
    phone.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
    saved = json.loads(records.read_text())
    assert not saved["active"]
    (device,) = saved["devices"].values()
    assert (device["name"], device["icon"], device["color"]) == ("Work laptop", "laptop", "green")
    assert device["control"] and device["last_connected"]
    power.click()
    desktop.get_by_text("Work laptop", exact=True).wait_for()
    assert not qr.count()
    phone.reload()
    click(phone, "Unlock")
    phone.get_by_role("heading", name="Projects").wait_for()
    print("Changed permissions live, disconnected both devices and resumed only the saved one.", flush=True)
    click(phone, "Welcome to Wavefunction")
    phone.get_by_role("button", name="Message Wavefunction").wait_for()
    click(phone, "Back to projects")
    phone.get_by_role("heading", name="Projects").wait_for()
    click(phone, "Lock")
    phone.reload()
    click(phone, "Unlock")
    click(phone, "Welcome to Wavefunction")
    phone.get_by_role("heading", name="Welcome to Wavefunction").wait_for()
    print("Both projects were visible. Reconnected with the saved passkey.", flush=True)
    message = phone.get_by_role("textbox", name="Message")
    click(phone, "Message Wavefunction")
    message.fill("fixture: question")
    click(phone, "Send")
    phone.get_by_label(re.compile("The app starts")).fill("Stop here for now")
    click(phone, "Send answers")
    phone.get_by_text("continued with your answer", exact=False).wait_for()
    click(phone, "Message Wavefunction")
    message.fill("fixture: sensor")
    click(phone, "Send")
    phone.get_by_text("Added a greeting test", exact=False).wait_for()
    assert "{name[1:]}" in (folder / "app.py").read_text()
    click(phone, "Changes")
    click(phone, "app.py")
    phone.locator("pre:visible").filter(has_text="{name[1:]}").wait_for()
    print("Answered a task question, edited the synthetic file and saw its Git diff.", flush=True)
    manage(desktop, "Work laptop", "Remove device")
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

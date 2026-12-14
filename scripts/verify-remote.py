"""Verify a disposable desktop and virtual passkey. Pass --local to keep both endpoints on loopback."""

import argparse
import base64
import io
import json
import os
import re
import secrets
import socket
import subprocess
import sys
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


def scan_in_app(page, origin, png):
    # Supply the synthetic QR as a camera frame. Never request a real camera.
    page.add_init_script("Object.defineProperty(navigator, 'standalone', { value: true })")
    page.goto(origin)
    page.get_by_role("heading", name="On your computer").wait_for()
    assert page.get_by_role("listitem").count() == 3
    page.evaluate(
        """async encoded => {
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        navigator.mediaDevices.getUserMedia = async () => {
          window.camera = canvas.captureStream(5);
          canvas.getContext("2d").drawImage(image, 0, 0);
          return window.camera;
        };
    }""",
        png,
    )
    click(page, "Scan QR code")


def scan(desktop, phone, *, customize, installed=False):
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
    invitation = zxingcpp.read_barcode(image).text
    if installed:
        scan_in_app(phone, invitation.split("#")[0], src.split(",")[1])
    else:
        phone.goto(invitation)
    phone.get_by_role("button", name="Connect once").wait_for(timeout=95000)
    if installed:
        assert phone.evaluate("window.camera.getVideoTracks()[0].readyState") == "ended"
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
    phone.get_by_role("button", name="Welcome to Wavefunction").get_by_text("Welcome to Wavefunction").click()


def manage(desktop, device, item):
    click(desktop, "Manage " + device)
    desktop.get_by_role("menuitem", name=item, exact=True).click()


def check_sidebar(guest):
    search = guest.get_by_role("searchbox")
    assert not search.is_visible()
    click(guest, "Search")
    search.fill("Second")
    assert not guest.get_by_role("button", name="Welcome to Wavefunction").is_visible()
    click(guest, "Search")
    assert not search.is_visible()
    guest.get_by_role("button", name="Welcome to Wavefunction").wait_for()
    click(guest, "Settings")
    for theme in ("Light", "Dark"):
        click(guest, theme)
        assert guest.get_by_role("button", name=theme).get_attribute("aria-pressed") == "true"
        assert guest.evaluate('document.documentElement.classList.contains("dark")') == (theme == "Dark")
    click(guest, "Back from settings")
    assert not guest.get_by_role("button", name="Disconnect").is_visible()
    print("Toggled project search and switched between dark and light themes.", flush=True)


def check_chat_scroll(phone):
    # The completed transcript is long enough to scroll on a landscape phone.
    phone.set_viewport_size({"width": 390, "height": 320})
    header = phone.get_by_role("navigation", name="Chat")
    jump = phone.get_by_role("button", name="Jump to latest")
    header.wait_for(state="hidden")
    phone.mouse.move(150, 145)
    phone.mouse.wheel(0, -180)
    header.wait_for()
    assert not jump.is_visible()
    phone.mouse.wheel(0, 120)
    header.wait_for(state="hidden")
    phone.mouse.wheel(0, -180)
    header.wait_for()
    phone.mouse.wheel(0, -1050)
    jump.click()
    jump.wait_for(state="hidden")
    header.wait_for(state="hidden")
    phone.mouse.wheel(0, -180)
    header.wait_for()


def check_guest(browser, desktop, records):
    guest = browser.new_page(viewport={"width": 390, "height": 844}, user_agent="Mozilla/5.0 (iPhone) Safari")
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
    sidebar = guest.get_by_role("complementary", name="Projects sidebar")
    assert not sidebar.is_visible()
    guest.set_viewport_size({"width": 720, "height": 900})
    sidebar.wait_for()
    click(guest, "Install Wavefunction")
    guest.get_by_text("Add to Home Screen", exact=True).wait_for()
    click(guest, "Close instructions")
    click(guest, "Dismiss install banner")
    check_sidebar(guest)
    click(guest, "Second project chat")
    guest.get_by_role("article", name="Second project chat").wait_for()
    click(guest, "Welcome to Wavefunction")
    guest.get_by_role("article", name="Welcome to Wavefunction").wait_for()
    click(guest, "Message Wavefunction")
    draft = guest.get_by_role("textbox", name="Message")
    draft.fill("A draft survives a background interruption")
    guest.set_viewport_size({"width": 390, "height": 844})
    assert not sidebar.is_visible()
    # The shorter width wraps the draft and should grow the field to fit it.
    assert draft.evaluate(
        "el => new Promise(resolve => requestAnimationFrame(() => resolve(el.scrollHeight <= el.clientHeight + 1)))"
    )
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
    click(guest, "Close message input")
    click(guest, "Message Wavefunction")
    assert draft.input_value() == "Test an interrupted message"
    click(guest, "Close message input")
    click(guest, "Back to projects")
    guest.get_by_role("button", name="Second project chat").wait_for()
    print("Returned to the same one-time session with the draft intact.", flush=True)
    assert json.loads(records.read_text())["devices"] == {}
    click(guest, "Settings")
    click(guest, "Disconnect")
    guest.get_by_role("button", name="Scan QR code").wait_for()
    desktop.get_by_text("Paired devices", exact=True).wait_for(state="hidden", timeout=12000)
    guest.reload()
    guest.get_by_role("heading", name="Pair a device").wait_for()
    guest.get_by_role("button", name="Scan QR code").wait_for()
    assert guest.evaluate('document.documentElement.classList.contains("dark")')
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
    phone.context.grant_permissions(["notifications"])
    phone.add_init_script("""
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          window.fixtureConnection = this;
        }
      };
      window.verifications = 0;
      const verify = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = options => {
        window.verifications++;
        return verify(options);
      };
      window.alerts = [];
      ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
        window.alerts.push([title, options.body]);
      };
    """)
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
    desktop.get_by_text("Work laptop", exact=True).wait_for()
    # Simulate a previously restricted device. Enabling control is an explicit
    # desktop action and should reach the already open chat without re-pairing.
    saved = json.loads(records.read_text())["devices"]
    did, profile = next(iter(saved.items()))
    assert profile["control"] is True
    response = desktop.request.put(
        ui + "/api/remote/" + did,
        headers={"Authorization": f"Bearer {token}"},
        data={**{k: profile[k] for k in ("name", "icon", "color")}, "control": False},
    )
    assert response.ok
    for allowed in (False, True):
        if allowed:
            click(desktop, "Enable control")
            desktop.get_by_role("button", name="Enable control").wait_for(state="hidden")
        phone.mouse.move(130, 220)
        phone.mouse.wheel(0, -100)
        click(phone, "Refresh")
        phone.get_by_role("button", name="Message Wavefunction").wait_for(
            state="visible" if allowed else "hidden"
        )
    add.click()
    qr.wait_for()
    desktop.get_by_text("Work laptop", exact=True).wait_for()
    click(desktop, "Cancel pairing")
    qr.wait_for(state="hidden")
    guest.set_viewport_size({"width": 768, "height": 1024})
    scan(desktop, guest, customize=False, installed=True)
    click(guest, "Connect once")
    confirm(desktop, guest)
    guest.get_by_role("button", name="Message Wavefunction").wait_for()
    guest.get_by_role("complementary", name="Projects sidebar").wait_for()
    assert not guest.get_by_role("button", name="Install Wavefunction").count()
    print("Paired in standalone mode and verified the tablet sidebar.", flush=True)
    manage(desktop, "My phone", "Rename")
    desktop.get_by_role("textbox", name="Device name").fill("Guest")
    click(desktop, "Save")
    desktop.get_by_text("Guest", exact=True).wait_for()
    assert phone.get_by_role("button", name="Message Wavefunction").is_visible()
    power.click()
    add.wait_for(state="hidden")
    desktop.get_by_text("Work laptop", exact=True).wait_for()
    guest.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
    phone.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
    saved = json.loads(records.read_text())
    assert not saved["active"]
    assert all("session" not in device for device in saved["devices"].values())
    (device,) = saved["devices"].values()
    assert (device["name"], device["icon"], device["color"]) == ("Work laptop", "laptop", "green")
    assert device["control"] and device["last_connected"]
    power.click()
    desktop.get_by_text("Work laptop", exact=True).wait_for()
    assert not qr.count()
    phone.clock.install()
    with phone.expect_websocket() as connection:
        phone.reload()
    click(phone, "Unlock")
    # The Projects header renders before the list arrives. Advancing time
    # during that request would trigger its timeout instead of a heartbeat.
    phone.get_by_role("heading", name="Sandbox project", exact=True).wait_for()
    # Reading without interacting shouldn't lock a remembered device.
    with connection.value.expect_event("framesent", timeout=5000):
        phone.clock.fast_forward(310000)
    print("Changed permissions live, disconnected both devices and resumed only the saved one.", flush=True)
    click(phone, "Welcome to Wavefunction")
    phone.get_by_role("button", name="Message Wavefunction").wait_for()
    click(phone, "Message Wavefunction")
    draft = phone.get_by_role("textbox", name="Message")
    draft.fill("A draft for this pairing only")
    before = phone.evaluate("window.verifications")
    phone.context.set_offline(True)
    phone.evaluate("window.fixtureConnection.close()")
    phone.get_by_text("Reconnecting…", exact=True).wait_for()
    assert not draft.count()
    phone.context.set_offline(False)
    click(phone, "Message Wavefunction")
    assert draft.input_value() == "A draft for this pairing only"
    assert phone.evaluate("window.verifications") == before
    click(phone, "Close message input")
    print("Restored the same chat and draft without another passkey.", flush=True)
    click(phone, "Back to projects")
    phone.get_by_role("heading", name="Projects").wait_for()
    click(phone, "Settings")
    phone.get_by_role("checkbox", name="Approval requests").click()
    phone.wait_for_function("""() => localStorage.getItem("wavefunction.remote.approvals") === "on" """)
    click(phone, "Disconnect")
    click(phone, "Sign in with passkey")
    click(phone, "Welcome to Wavefunction")
    phone.get_by_role("article", name="Welcome to Wavefunction").wait_for()
    assert phone.evaluate("window.verifications") == before + 1
    print("Disconnect required the saved passkey again.", flush=True)
    phone.reload()
    click(phone, "Welcome to Wavefunction")
    assert phone.evaluate("window.verifications") == 0
    print("Reopened a remembered session without another passkey.", flush=True)
    message = phone.get_by_role("textbox", name="Message")
    click(phone, "Message Wavefunction")
    mode = phone.get_by_role("combobox", name="Access mode")
    mode.select_option("plan")
    phone.wait_for_function(
        """() => document.querySelector('select[aria-label="Access mode"]:enabled')?.value === 'plan'"""
    )
    mode.select_option("auto")
    phone.wait_for_function(
        """() => document.querySelector('select[aria-label="Access mode"]:enabled')?.value === 'auto'"""
    )
    phone.locator('input[type="file"]').set_input_files(
        {"name": "remote.txt", "mimeType": "text/plain", "buffer": b"test" * 5000}
    )
    message.fill("fixture: approval")
    click(phone, "Send")
    phone.get_by_text("echo Ran outside the sandbox", exact=True).wait_for()
    phone.wait_for_function("() => window.alerts.length > 0")
    assert phone.evaluate("window.alerts") == [["Wavefunction", "A task needs your approval."]]
    click(phone, "Approve")
    phone.get_by_text("the command ran after your approval", exact=False).wait_for()
    print(
        "Changed modes, attached a file and approved the sandbox request with a fresh passkey assertion.",
        flush=True,
    )
    click(phone, "Message Wavefunction")
    message.fill("fixture: question")
    click(phone, "Send")
    phone.get_by_label(re.compile("The app starts")).fill("Stop here for now")
    click(phone, "Send answers")
    phone.get_by_text("continued with your answer", exact=False).wait_for()
    phone.get_by_role("group", name="Your message").filter(has_text="Stop here for now").wait_for()
    click(phone, "Message Wavefunction")
    message.fill("fixture: sensor")
    click(phone, "Send")
    phone.get_by_text("Added a greeting test", exact=False).wait_for()
    assert "{name[1:]}" in (folder / "app.py").read_text()
    click(phone, "Message Wavefunction")
    message.fill("fixture: files")
    click(phone, "Send")
    click(phone, "Preview dashboard.html")
    preview = phone.get_by_role("dialog", name="dashboard.html").frame_locator("iframe")
    preview.get_by_text("Static page.", exact=True).wait_for()
    click(phone, "Close preview")
    click(phone, "Preview report.pdf")
    phone.get_by_text("Page 1 of 3", exact=True).wait_for()
    with phone.expect_download() as original:
        click(phone, "Download report.pdf")
    assert original.value.path().read_bytes() == (folder / "out" / "report.pdf").read_bytes()
    click(phone, "Close preview")
    print("Opened static HTML and a PDF, then verified the downloaded original.", flush=True)
    click(phone, "Message Wavefunction")
    message.fill("fixture: transcript long")
    click(phone, "Send")
    phone.get_by_text("System 30: scrolling verification", exact=True).wait_for()
    earlier = phone.get_by_text("fixture: question", exact=True)
    assert not earlier.count()
    recent = phone.get_by_text("fixture: sensor", exact=True)
    previous_y = recent.evaluate("""el => {
        el.closest(".remote-scroll").scrollTop = 0;
        return el.getBoundingClientRect().top;
    }""")
    earlier.wait_for()
    assert abs(recent.bounding_box()["y"] - previous_y) < 4
    assert phone.get_by_text("Stop here for now", exact=False).count() == 1
    phone.locator(".remote-scroll").evaluate("el => { el.scrollTop = el.scrollHeight; }")
    check_chat_scroll(phone)
    (folder / ".env.local").write_text("private synthetic marker")
    click(phone, "Changes")
    click(phone, "app.py")
    assert ".env.local" not in phone.locator("body").inner_text()
    phone.locator("pre:visible").filter(has_text="{name[1:]}").wait_for()
    print("Answered a task question, edited the synthetic file and saw its Git diff.", flush=True)
    # Simulate an unavailable pairing store while the remembered session is live.
    with tempfile.TemporaryDirectory(dir=records.parent) as blocked:
        # Replace the file with a directory so atomic rename must fail, including as root.
        saved_records = records.with_suffix(".saved")
        records.rename(saved_records)
        Path(blocked).rename(records)
        try:
            power.click()
            desktop.get_by_text("Access stopped", exact=False).wait_for()
            add.wait_for(state="hidden")
            phone.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
        finally:
            records.rename(blocked)
            saved_records.rename(records)
    manage(desktop, "Work laptop", "Remove device")
    desktop.get_by_text("Work laptop", exact=True).wait_for(state="hidden")
    assert not json.loads(records.read_text())["devices"]
    phone.get_by_text("Disconnected", exact=True).wait_for(timeout=6000)
    assert "{name[1:]}" not in phone.locator("body").inner_text()
    print("Revoked the open connection and cleared the browser.")


def check_packaged(api, token):
    """Use the shipped interpreter and its TLS roots for the hosted pairing handshake."""
    with (
        httpx.Client(base_url=api, headers={"Authorization": f"Bearer {token}"}, trust_env=False) as client,
        sync_playwright() as playwright,
    ):
        browser = playwright.chromium.launch(channel="chrome")
        try:
            phone = browser.new_page()
            client.put("/api/remote", json={"active": True}).raise_for_status()
            invite = client.post("/api/remote/invite", json={"all_chats": True}).raise_for_status().json()
            scan_in_app(phone, client.get("/api/remote").json()["origin"], invite["qr"].split(",")[1])
            connect = phone.get_by_role("button", name="Connect once")
            connect.or_(phone.get_by_role("heading", name="Disconnected")).wait_for(timeout=95000)
            assert connect.is_visible(), "Pairing disconnected"
            connect.click()
            code = phone.locator(".output").inner_text()
            assert re.fullmatch("[0-9]{6}", code) and code == client.get("/api/remote").json()["code"]
            client.post(
                f"/api/remote/{invite['id']}/confirm",
                json={"name": "Test phone", "icon": "phone", "color": "blue", "control": True},
            ).raise_for_status()
            phone.get_by_role("heading", name="Projects").wait_for()
            print("Packaged desktop paired through the hosted relay and opened Projects.")
        finally:
            browser.close()


async def check_idle_session():
    """Advance only the desktop clock. Never wait a real day or change the system clock."""
    import hmac
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, patch

    from wavefunction.remote import Remote
    from wavefunction.remote_channel import Channel, encode

    with tempfile.TemporaryDirectory() as tmp:
        settings = SimpleNamespace(
            data_dir=Path(tmp),
            remote_origin="https://example.org",
            remote_relay="wss://example.org/v1",
            desktop_token="test",
            development_auth_bypass=False,
        )
        remote = Remote(SimpleNamespace(settings=settings))
        day = 86_400
        key = secrets.token_bytes(32)
        session = {"id": "test", "key": encode(key), "until": day}
        device = {"session": session, "credential": "saved"}
        remote.save({"phone": device}, active=True)
        now = day - 1
        with patch("wavefunction.remote.time") as clock, patch("wavefunction.remote_channel.time") as auth:
            clock.time.side_effect = auth.time.side_effect = lambda: now
            channel = AsyncMock()

            async def activity():
                nonlocal now
                yield {"op": "ping", "id": 1}
                assert session["until"] == day
                for index in (2, 3):
                    yield {"op": "ping", "id": index, "active": True}
                    assert session["until"] == now + day
                    now += day - 1
                now += 1
                yield {"op": "ping", "id": 4, "active": True}

            requests = activity()
            channel.read = requests.__anext__
            await remote.serve(channel, "phone", device)
            assert channel.send.await_count == 3 and session["until"] == now
            assert json.loads(remote.path.read_text())["devices"]["phone"]["session"] == session

            async def proof():
                challenge = channel.send.call_args.args[0]["challenge"]
                message = b"wavefunction/resume/" + challenge.encode()
                return {"resumeProof": hmac.digest(key, message, "sha256").hex()}

            channel.read = AsyncMock(side_effect=proof)
            try:
                await Channel.unlock(channel, remote.origin, device, pairing=False)
            except ValueError:
                pass
            else:
                raise AssertionError("An expired session reconnected")
            now -= 1
            assert await Channel.unlock(channel, remote.origin, device, pairing=False)
            channel.read.side_effect = None
            channel.read.return_value = await proof()
            try:
                await Channel.unlock(channel, remote.origin, device, pairing=False)
            except ValueError:
                pass
            else:
                raise AssertionError("A prior challenge was replayed")
    print("Verified rolling daily use, idle expiry and fresh session proofs.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--local", action="store_true")
    mode.add_argument("--backend", type=Path, help="test hosted pairing with a packaged engine")
    args = parser.parse_args()
    if not args.backend:
        import asyncio

        asyncio.run(check_idle_session())
    with tempfile.TemporaryDirectory(prefix="wavefunction-remote-") as tmp, ExitStack() as stack:
        token = secrets.token_hex(32)
        api_port = port()
        env = dict(
            os.environ,
            WAVEFUNCTION_DEVELOPMENT_AUTH_BYPASS="false",
            WAVEFUNCTION_DESKTOP_TOKEN=token,
            WAVEFUNCTION_DATA_DIR=tmp,
        )
        if args.local:
            web_port, relay_port = port(), port()
            origin = f"http://localhost:{web_port}"
            env.update(
                WAVEFUNCTION_REMOTE_ORIGIN=origin, WAVEFUNCTION_REMOTE_RELAY=f"ws://localhost:{relay_port}/v1"
            )
            start(
                stack,
                ["node", "relay/server.mjs"],
                dict(env, REMOTE_ORIGIN=origin, HOST="127.0.0.1", PORT=relay_port),
                f"http://127.0.0.1:{relay_port}/health",
            )
            subprocess.run(["sh", "remote/build.sh"], env=env, check=True)
            start(
                stack,
                [sys.executable, "-m", "http.server", web_port, "-b", "127.0.0.1", "-d", "remote/dist"],
                env,
                origin,
            )
        api = "http://127.0.0.1:" + api_port
        if args.backend:
            command = [str(args.backend.resolve()), "--port", api_port, "--data-dir", tmp, "--token", token]
            start(stack, command, env, api + "/health")
            check_packaged(api, token)
            return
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

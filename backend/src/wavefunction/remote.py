"""Desktop-owned pairings and outbound listeners. Never forward HTTP to the local API."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import logging
import os
import secrets
from contextlib import suppress
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from websockets.asyncio.client import connect

from . import responses as api
from .remote_actions import capture, dispatch

logger = logging.getLogger(__name__)


class Invite(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    control: bool = False
    chats: list[str] = Field(min_length=1, max_length=30)


def routing(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Remote:
    def __init__(self, services):
        self.services = services
        settings = services.settings
        self.path = settings.data_dir / "remote-pairings.json"
        self.origin = settings.remote_origin
        self.relay = settings.remote_relay
        self.enabled = bool(
            settings.desktop_token
            and not settings.development_auth_bypass
            and self.origin
            and self.relay
            and (
                self.origin.startswith("https://")
                and self.relay.startswith("wss://")
                or urlsplit(self.origin).hostname == "localhost"
                and urlsplit(self.relay).hostname == "localhost"
            )
        )
        self.devices: dict[str, dict] = {}
        self.tasks: dict[str, asyncio.Task] = {}
        self.online: set[str] = set()
        self.connected: set[str] = set()
        self.pending: str | None = None
        self.code: str | None = None
        self.confirm = asyncio.Event()

    def start(self):
        if self.enabled and self.path.exists():
            try:
                records = json.loads(self.path.read_text())
                if records["origin"] == self.origin and records["relay"] == self.relay:
                    self.devices = records["devices"]
                    for did, device in self.devices.items():
                        self.tasks[did] = asyncio.create_task(self.listen(did, device))
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                self.enabled = False
                logger.warning("Remote Control is unavailable. The pairing file could not be read.")

    def save(self, devices):
        with NamedTemporaryFile("w", dir=self.path.parent, delete=False) as f:
            json.dump({"origin": self.origin, "relay": self.relay, "devices": devices}, f)
        os.replace(f.name, self.path)
        self.devices = devices

    def state(self):
        return {
            "enabled": self.enabled,
            "origin": self.origin,
            "pending": self.pending,
            "code": self.code,
            "ready": self.pending in self.online,
            "devices": [
                {
                    "id": did,
                    "name": d["name"],
                    "control": d["control"],
                    "chats": list(d["chats"]),
                    "status": "connected"
                    if did in self.connected
                    else "ready"
                    if did in self.online
                    else "offline",
                }
                for did, d in self.devices.items()
            ],
        }

    async def stop(self, did: str):
        if did == self.pending:
            self.pending = self.code = None
        if task := self.tasks.pop(did, None):
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def close(self):
        await asyncio.gather(*(self.stop(did) for did in list(self.tasks)))

    def invite(self, payload: Invite):
        import qrcode

        from .remote_channel import decode, identity

        if not self.enabled or self.pending or len(self.devices) >= 8 or not payload.name.strip():
            raise ValueError("Unavailable")
        chats = {tid: capture(self.services.coding_workspace, tid) for tid in payload.chats}
        did = secrets.token_hex(16)
        device = {
            "name": payload.name.strip(),
            "chats": chats,
            "control": payload.control,
            "listen": secrets.token_hex(32),
            "secret": secrets.token_hex(32),
            **identity(),
        }
        pin = hashlib.sha256(decode(device["cert"])).hexdigest()
        data = f"{self.origin}/#pair={routing(device['listen'])}.{pin}.{device['secret']}"
        image = io.BytesIO()
        qrcode.make(data, box_size=6).save(image)
        self.pending = did
        self.confirm = asyncio.Event()
        self.tasks[did] = asyncio.create_task(self.enroll(did, device))
        return {"id": did, "qr": "data:image/png;base64," + base64.b64encode(image.getvalue()).decode()}

    async def enroll(self, did, device):
        try:
            async with asyncio.timeout(120):
                await self.listen(did, device, pair=True)
        except TimeoutError:
            pass
        finally:
            if self.pending == did:
                self.pending = self.code = None
            # stop() removes the task before cancellation. Never start a new
            # listener when the desktop shuts down during the final pairing write.
            if self.tasks.pop(did, None) is asyncio.current_task() and did in self.devices:
                self.tasks[did] = asyncio.create_task(self.listen(did, device))

    async def listen(self, did: str, device: dict, *, pair=False):
        from .remote_channel import Channel, context

        ctx = context(device)
        delay = 1
        while True:
            try:
                async with connect(
                    self.relay, compression=None, max_size=32768, open_timeout=12, close_timeout=1, proxy=None
                ) as socket:
                    await socket.send("listen " + device["listen"])
                    if await asyncio.wait_for(socket.recv(), 10) != "ready":
                        raise ValueError("Relay unavailable")
                    self.online.add(did)
                    if await socket.recv() != "connected":
                        raise ValueError("Unexpected relay response")
                    channel = Channel(socket, ctx)
                    async with asyncio.timeout(15):
                        await channel.handshake(device["secret"])
                    async with asyncio.timeout(75):
                        await channel.unlock(self.origin, device)
                    delay = 1
                    if pair:
                        self.code = f"{secrets.randbelow(1_000_000):06}"
                        await channel.send({"compare": self.code})
                        await self.confirm.wait()
                        if self.pending != did:
                            return
                        device.update(listen=secrets.token_hex(32), secret=secrets.token_hex(32))
                        self.save({**self.devices, did: device})
                        self.pending = self.code = None
                        await channel.send({"paired": routing(device["listen"]), "secret": device["secret"]})
                        return
                    if self.devices.get(did) is not device:
                        return
                    self.save(self.devices)
                    self.connected.add(did)
                    try:
                        async with asyncio.timeout(1800):
                            await self.serve(channel, did, device)
                    finally:
                        # An upstream proxy may delay forwarding WebSocket close.
                        with suppress(Exception):
                            async with asyncio.timeout(1):
                                await channel.send({"closed": True})
            except Exception as error:
                # Never put URLs, invitation material, or protocol payloads in logs.
                logger.debug("Remote connection ended (%s)", type(error).__name__)
                if pair and ("credential" in device or self.code is not None):
                    return
            finally:
                self.connected.discard(did)
                self.online.discard(did)
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)

    async def serve(self, channel, did, device):
        await channel.send({"unlocked": True})
        sequence = 0
        while True:
            request = await asyncio.wait_for(channel.read(), timeout=120)
            sequence += 1
            if self.devices.get(did) is not device or request.pop("id", None) != sequence:
                return
            try:
                result = await dispatch(self.services, device, request)
            except (KeyError, ValueError, RuntimeError, OSError):
                result = {"error": "Action unavailable. Refresh or check this chat on the desktop."}
            await channel.send(result)
            await asyncio.sleep(0.12)


def register_remote(app, get_services, authorize):
    router = APIRouter(prefix="/api/remote", dependencies=[Depends(authorize)])

    @router.get("", response_model=api.RemoteState)
    async def state():
        return get_services().remote.state()

    @router.post("/invite", response_model=api.RemoteInvitation)
    async def invite(payload: Invite, response: Response):
        response.headers["Cache-Control"] = "no-store"
        try:
            return get_services().remote.invite(payload)
        except (ValueError, KeyError) as error:
            raise HTTPException(
                409, "Select available chats with folders and check Remote Control settings."
            ) from error

    @router.post("/{did}/confirm", response_model=api.RemoteState)
    async def confirm(did: str):
        remote = get_services().remote
        if remote.pending != did or remote.code is None:
            raise HTTPException(409, "This pairing expired.")
        remote.confirm.set()
        return remote.state()

    @router.delete("/{did}", response_model=api.RemoteState)
    async def revoke(did: str):
        remote = get_services().remote
        if did in remote.devices:
            remote.save({key: d for key, d in remote.devices.items() if key != did})
        await remote.stop(did)
        return remote.state()

    app.include_router(router)

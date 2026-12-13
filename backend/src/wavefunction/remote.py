"""Desktop-owned pairings and outbound listeners. Never forward HTTP to the local API."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import logging
import os
import re
import secrets
import time
from contextlib import suppress
from tempfile import NamedTemporaryFile
from typing import Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from websockets.asyncio.client import connect

from . import responses as api
from .remote_actions import dispatch
from .remote_control import ControlSession
from .remote_media import Media
from .repository import now_iso

logger = logging.getLogger(__name__)


class RemotePower(BaseModel):
    active: bool = Field(strict=True)


class Invite(BaseModel):
    all_chats: Literal[True]


class DeviceProfile(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid", strict=True)
    name: str = Field(min_length=1, max_length=60)
    icon: api.DeviceIcon
    color: api.DeviceColor
    control: bool


def routing(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def valid_endpoint(value: str, scheme: str, path: str) -> bool:
    try:
        url = urlsplit(value)
        host = url.hostname or ""
        if not re.fullmatch(r"[a-z0-9.-]+", host):
            return False
        if host == "localhost" and url.scheme == scheme.removesuffix("s"):
            scheme = url.scheme
        port = f":{url.port}" if url.port else ""
        return value == f"{scheme}://{host}{port}{path}"
    except ValueError:
        return False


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
            and valid_endpoint(self.origin, "https", "")
            and valid_endpoint(self.relay, "wss", "/v1")
            and self.origin.startswith("https:") == self.relay.startswith("wss:")
        )
        self.active = False
        self.power_lock = asyncio.Lock()
        self.devices: dict[str, dict] = {}
        # Keep one-time connections separate so saving any other device cannot persist them.
        self.temporary: dict[str, dict] = {}
        self.tasks: dict[str, asyncio.Task] = {}
        self.online: set[str] = set()
        self.connected: set[str] = set()
        self.pending: str | None = None
        self.code: str | None = None
        self.remember: bool | None = None
        self.confirm: asyncio.Future[DeviceProfile] | None = None

    def start(self):
        if self.enabled and self.path.exists():
            try:
                records = json.loads(self.path.read_text())
                if records["origin"] == self.origin and records["relay"] == self.relay:
                    self.devices = records["devices"]
                    # Existing installations already listen for remembered devices.
                    self.active = records.get("active", bool(self.devices)) is True
                    if self.active:
                        self.resume()
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                self.enabled = False
                logger.warning("Remote Control is unavailable. The pairing file could not be read.")

    def resume(self):
        for did, device in self.devices.items():
            self.tasks[did] = asyncio.create_task(self.listen(did, device))

    async def power(self, active: bool):
        async with self.power_lock:
            if not self.enabled:
                raise HTTPException(409, "Remote Control is unavailable.")
            if self.active == active:
                return
            if active:
                self.save(self.devices, active=True)
                self.resume()
            else:
                self.active = False
                for device in self.devices.values():
                    device.pop("session", None)
                try:
                    self.persist_restriction()
                finally:
                    await self.close()

    async def revoke(self, did: str):
        async with self.power_lock:
            try:
                if self.devices.pop(did, None) is not None:
                    self.persist_restriction()
            finally:
                await self.stop(did)

    def persist_restriction(self):
        try:
            self.save(self.devices)
        except OSError as error:
            raise HTTPException(
                503, "Access stopped, but the change could not be saved. Check disk space before restart."
            ) from error

    def save(self, devices, *, active: bool | None = None):
        if active is None:
            active = self.active
        temporary = None
        try:
            with NamedTemporaryFile("w", dir=self.path.parent, delete=False) as f:
                temporary = f.name
                json.dump(
                    {"origin": self.origin, "relay": self.relay, "active": active, "devices": devices}, f
                )
            os.replace(temporary, self.path)
        except BaseException:
            if temporary is not None:
                with suppress(OSError):
                    os.unlink(temporary)
            raise
        self.devices = devices
        self.active = active

    def update(self, did: str, profile: DeviceProfile):
        device = self.devices.get(did) or self.temporary.get(did)
        if not device:
            raise HTTPException(404, "This device is no longer paired.")
        # The listener holds this object. Update it in place only after a successful write.
        fields = profile.model_dump()
        if did in self.devices:
            self.save({**self.devices, did: {**device, **fields}})
            self.devices[did] = device
        device.update(fields)

    def state(self):
        return {
            "enabled": self.enabled,
            "active": self.active,
            "origin": self.origin,
            "pending": self.pending,
            "code": self.code,
            "remember": self.remember,
            "ready": self.pending in self.online,
            "devices": [
                {
                    "id": did,
                    "name": d["name"],
                    "icon": d.get("icon", "phone"),
                    "color": d.get("color", "blue"),
                    "last_connected": d.get("last_connected"),
                    "control": d["control"],
                    "temporary": did in self.temporary,
                    "chats": list(d["chats"]),
                    "all_chats": d.get("all_chats", False),
                    "status": "connected"
                    if did in self.connected
                    else "ready"
                    if did in self.online
                    else "offline",
                }
                for did, d in (self.devices | self.temporary).items()
            ],
        }

    async def stop(self, did: str):
        if did == self.pending:
            self.pending = self.code = self.remember = None
            self.confirm = None
        self.temporary.pop(did, None)
        if task := self.tasks.pop(did, None):
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def close(self):
        await asyncio.gather(*(self.stop(did) for did in list(self.tasks)))

    def invite(self, payload: Invite):
        import qrcode

        from .remote_channel import decode, identity

        if (
            not self.enabled
            or not self.active
            or self.pending
            or len(self.devices) + len(self.temporary) >= 8
        ):
            raise ValueError("Unavailable")
        did = secrets.token_hex(16)
        device = {
            "all_chats": payload.all_chats,
            "chats": {},
            "listen": secrets.token_hex(32),
            "secret": secrets.token_hex(32),
            **identity(),
        }
        pin = hashlib.sha256(decode(device["cert"])).hexdigest()
        data = f"{self.origin}/#pair={routing(device['listen'])}.{pin}.{device['secret']}"
        image = io.BytesIO()
        qrcode.make(data, box_size=6).save(image)
        self.pending = did
        self.confirm = asyncio.get_running_loop().create_future()
        self.tasks[did] = asyncio.create_task(self.enroll(did, device))
        return {"id": did, "qr": "data:image/png;base64," + base64.b64encode(image.getvalue()).decode()}

    async def enroll(self, did, device):
        try:
            async with asyncio.timeout(120) as invitation:
                await self.listen(did, device, invitation=invitation)
        except TimeoutError:
            pass
        finally:
            if self.pending == did:
                self.pending = self.code = self.remember = None
                self.confirm = None
            self.temporary.pop(did, None)
            # stop() removes the task before cancellation. Never start a new
            # listener when the desktop shuts down during the final pairing write.
            if self.tasks.pop(did, None) is asyncio.current_task() and self.active and did in self.devices:
                self.tasks[did] = asyncio.create_task(self.listen(did, device))

    async def listen(self, did: str, device: dict, *, invitation: asyncio.Timeout | None = None):
        from .remote_channel import Channel, context

        ctx = context(device)
        # Frozen Python can point at a build-machine CA directory. Use the same
        # bundled roots as our HTTPS clients, keeping hostname verification on.
        relay_tls = httpx.create_ssl_context(trust_env=False) if self.relay.startswith("wss:") else None
        loop = asyncio.get_running_loop()
        guest_end = 0.0
        delay = 1
        while self.active:
            try:
                async with connect(
                    self.relay,
                    ssl=relay_tls,
                    compression=None,
                    max_size=32768,
                    open_timeout=12,
                    close_timeout=1,
                    proxy=None,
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
                    welcome: dict = {"unlocked": True, "longChats": True}
                    if invitation is not None and self.temporary.get(did) is device:
                        # Only the confirmed tab has the new secret. The QR and
                        # remembered devices can never use this path.
                        invitation.reschedule(guest_end)
                        welcome["resumed"] = True
                        device["last_connected"] = now_iso()
                    elif invitation is not None:
                        async with asyncio.timeout(75):
                            remember = await channel.unlock(self.origin, device, pairing=True)
                        if self.pending != did or self.confirm is None:
                            return
                        confirmation = self.confirm
                        self.remember = remember
                        self.code = f"{secrets.randbelow(1_000_000):06}"
                        await channel.send({"compare": self.code})
                        profile = await confirmation
                        if not self.active or self.pending != did:
                            return
                        # Retire the QR even for a one-time session. Send the new
                        # route and secret only inside the confirmed channel.
                        device.update(
                            profile.model_dump(),
                            last_connected=now_iso(),
                            listen=secrets.token_hex(32),
                            secret=secrets.token_hex(32),
                        )
                        if remember:
                            invitation.reschedule(None)
                            self.save({**self.devices, did: device})
                            welcome.update(paired=routing(device["listen"]), secret=device["secret"])
                        else:
                            guest_end = loop.time() + 1800
                            invitation.reschedule(guest_end)
                            welcome.update(resume=routing(device["listen"]), secret=device["secret"])
                            self.temporary[did] = device
                        self.pending = self.code = self.remember = None
                        self.confirm = None
                    else:
                        async with asyncio.timeout(75):
                            await channel.unlock(self.origin, device, pairing=False)
                        if not self.active or self.devices.get(did) is not device:
                            return
                        device["last_connected"] = now_iso()
                        self.save(self.devices)
                    delay = 1
                    self.connected.add(did)
                    dropped = False
                    try:
                        # A saved session is only returned after WebAuthn or
                        # a successful proof on this fresh, pinned channel.
                        session = device.get("session")
                        if session:
                            welcome.update(sessionID=session["id"], sessionKey=session["key"])
                        async with asyncio.timeout(None if session else 1800):
                            await channel.send(welcome)
                            await self.serve(channel, did, device)
                    except Exception:
                        if guest_end and invitation is not None:
                            dropped = True
                            # A suspended tab can lose its socket. Bound the grace
                            # period even if the relay never accepts another join.
                            invitation.reschedule(min(guest_end, loop.time() + 300))
                        raise
                    finally:
                        # A proxy can delay close frames. A dropped guest socket
                        # is recoverable, an explicit stop/revocation is final.
                        if not dropped:
                            with suppress(Exception):
                                async with asyncio.timeout(1):
                                    await channel.send({"closed": True})
                    if invitation is not None:
                        return
                    # A normal lock can be followed immediately by a passkey unlock.
                    # Only back off after a failed connection.
                    continue
            except Exception as error:
                # Never put URLs, invitation material, or protocol payloads in logs.
                logger.debug("Remote connection ended (%s)", type(error).__name__)
                if (
                    invitation is not None
                    and not guest_end
                    and (self.pending != did or "credential" in device or self.code is not None)
                ):
                    return
            finally:
                self.connected.discard(did)
                self.online.discard(did)
            if guest_end and delay == 1:
                # Reopen a dropped session promptly. Back off if the relay is down.
                delay = 2
                continue
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)

    async def serve(self, channel, did, device):
        from .remote_channel import SESSION_SECONDS

        sequence = 0
        saved_until = 0.0
        media = Media()
        session = ControlSession(self.origin)
        while self.active:
            access = device.get("session")
            timeout = session.read_timeout(did in self.temporary)
            if access:
                timeout = min(timeout, access["until"] - time.time())
            request = await asyncio.wait_for(channel.read(), timeout=timeout)
            sequence += 1
            if (
                not self.active
                or (self.devices.get(did) or self.temporary.get(did)) is not device
                or request.pop("id", None) != sequence
            ):
                return
            if access:
                now = time.time()
                if now >= access["until"]:
                    return
                # Background traffic and automatic socket retries are not activity.
                if request.pop("active", False) is True:
                    access["until"] = now + SESSION_SECONDS
                    if access["until"] - saved_until >= 60:
                        self.save(self.devices)
                        saved_until = access["until"]
            if request == {"op": "disconnect"}:
                if device.pop("session", None):
                    self.save(self.devices)
                return
            if request == {"op": "ping"}:
                await channel.send({"pong": True})
                continue
            try:
                long_chat = request.get("op") == "chat" and request.pop("longChats", False) is True
                counter = device.get("counter")
                result = await dispatch(self.services, device, request, media, session)
                if self.devices.get(did) is device and device.get("counter") != counter:
                    self.save(self.devices)
            except (KeyError, ValueError, RuntimeError, OSError):
                result = {"error": "Action unavailable. Refresh or check this chat on the desktop."}
            await channel.send(result, transcript=long_chat)
            await asyncio.sleep(0.12)


def register_remote(app, get_services, authorize):
    router = APIRouter(prefix="/api/remote", dependencies=[Depends(authorize)])

    @router.get("", response_model=api.RemoteState)
    async def state():
        return get_services().remote.state()

    @router.put("", response_model=api.RemoteState)
    async def power(payload: RemotePower):
        remote = get_services().remote
        await remote.power(payload.active)
        return remote.state()

    @router.post("/invite", response_model=api.RemoteInvitation)
    async def invite(payload: Invite, response: Response):
        response.headers["Cache-Control"] = "no-store"
        try:
            return get_services().remote.invite(payload)
        except (ValueError, KeyError) as error:
            raise HTTPException(
                409, "Could not create a QR code. Check your paired devices and try again."
            ) from error

    @router.post("/{did}/confirm", response_model=api.RemoteState)
    async def confirm(did: str, profile: DeviceProfile):
        remote = get_services().remote
        if (
            not remote.active
            or remote.pending != did
            or remote.code is None
            or not remote.confirm
            or remote.confirm.done()
        ):
            raise HTTPException(409, "This pairing expired.")
        remote.confirm.set_result(profile)
        return remote.state()

    @router.put("/{did}", response_model=api.RemoteState)
    async def update(did: str, profile: DeviceProfile):
        remote = get_services().remote
        remote.update(did, profile)
        return remote.state()

    @router.delete("/{did}", response_model=api.RemoteState)
    async def revoke(did: str):
        remote = get_services().remote
        await remote.revoke(did)
        return remote.state()

    app.include_router(router)

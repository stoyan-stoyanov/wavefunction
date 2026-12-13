"""An inner TLS 1.3 stream over relay frames. The relay never terminates this stream."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from OpenSSL import SSL
from webauthn import verify_authentication_response, verify_registration_response

SESSION_SECONDS = 24 * 60 * 60


def encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def identity() -> dict[str, str]:
    key = ec.generate_private_key(ec.SECP384R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "Wavefunction")])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .serial_number(x509.random_serial_number())
        .public_key(key.public_key())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(days=365))
        .sign(key, hashes.SHA384())
    )
    return {
        "cert": encode(cert.public_bytes(serialization.Encoding.DER)),
        "key": encode(
            key.private_bytes(
                serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
            )
        ),
    }


def context(keys: dict) -> SSL.Context:
    ctx = SSL.Context(SSL.TLS_SERVER_METHOD)
    ctx.set_min_proto_version(SSL.TLS1_3_VERSION)
    ctx.set_max_proto_version(SSL.TLS1_3_VERSION)
    # The version bounds enforce TLS 1.3. CodeQL also checks individual
    # exclusions in set_options, which accumulates these flags.
    ctx.set_options(SSL.OP_NO_SSLv2)
    ctx.set_options(SSL.OP_NO_SSLv3)
    ctx.set_options(SSL.OP_NO_TLSv1)
    ctx.set_options(SSL.OP_NO_TLSv1_1)
    ctx.set_options(SSL.OP_NO_TLSv1_2)
    ctx.set_options(SSL.OP_NO_TICKET)
    ctx.set_session_cache_mode(SSL.SESS_CACHE_OFF)
    ctx.set_tls13_ciphersuites(b"TLS_AES_256_GCM_SHA384")
    ctx.use_certificate(x509.load_der_x509_certificate(decode(keys["cert"])))
    key = serialization.load_der_private_key(decode(keys["key"]), None)
    if not isinstance(key, ec.EllipticCurvePrivateKey):
        raise ValueError("Unexpected key")
    ctx.use_privatekey(key)
    return ctx


class Channel:
    def __init__(self, socket, ctx: SSL.Context):
        self.socket = socket
        self.tls = SSL.Connection(ctx, None)
        self.tls.set_accept_state()
        self.buffer = bytearray()
        self.next_send = 0.0

    async def flush(self) -> None:
        while True:
            try:
                data = self.tls.bio_read(24576)
            except SSL.WantReadError:
                return
            await self.socket.send(data)

    async def feed(self) -> None:
        await self.flush()
        data = await self.socket.recv()
        if not isinstance(data, bytes) or not data or self.tls.bio_write(data) != len(data):
            raise ValueError("Invalid TLS frame")

    async def handshake(self, secret: str) -> None:
        while True:
            try:
                self.tls.do_handshake()
                break
            except SSL.WantReadError:
                await self.feed()
        if self.tls.get_group_name() != "X25519MLKEM768":
            raise ValueError("Hybrid TLS required")
        # RFC 9266. Prove possession on this connection only, with separate role
        # labels so a reflected desktop proof never authenticates a browser.
        binding = self.tls.export_keying_material(b"EXPORTER-Channel-Binding", 32, b"")

        def proof(role: str) -> str:
            message = f"wavefunction/v1/{role}/{binding.hex()}".encode()
            return hmac.digest(bytes.fromhex(secret), message, hashlib.sha256).hex()

        await self.send({"proof": proof("desktop")})
        if not hmac.compare_digest((await self.read())["proof"], proof("browser")):
            raise ValueError("Wrong pairing")

    async def send(self, message: dict, *, transcript: bool = False) -> None:
        data = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode() + b"\n"
        if len(data) > (16 << 20 if transcript else 350_000):
            data = b'{"error":"The result is too large to display remotely."}\n'
        # A transcript is one JSON line. Only the TLS writes are split, so a
        # multibyte character or Markdown block can cross any frame boundary.
        for offset in range(0, len(data), 230_000):
            await self.write(data[offset : offset + 230_000])

    async def write(self, data: bytes) -> None:
        # Pace consecutive downloads and transcript polls together. The relay
        # replenishes 256 bytes/ms including TLS and per-frame overhead.
        loop = asyncio.get_running_loop()
        if self.next_send > loop.time():
            await asyncio.sleep(self.next_send - loop.time())
        self.next_send = loop.time() + len(data) / 230_000
        if self.tls.sendall(data) != len(data):
            raise ValueError("TLS write failed")
        await self.flush()

    async def read(self) -> dict[str, Any]:
        while b"\n" not in self.buffer:
            try:
                self.buffer.extend(self.tls.recv(16384))
                if len(self.buffer) > 32768:
                    raise ValueError("Message too large")
            except SSL.WantReadError:
                await self.feed()
        line, _, self.buffer = self.buffer.partition(b"\n")
        result = json.loads(line)
        if not isinstance(result, dict):
            raise ValueError("Expected an object")
        return result

    async def unlock(self, origin: str, device: dict, *, pairing: bool) -> bool:
        """Only a fresh QR invitation can request one session without a saved credential."""
        challenge = secrets.token_bytes(32)
        credential_id = device.get("credential")
        if pairing == bool(credential_id):
            raise ValueError("Invalid pairing state")
        hello = {
            "challenge": encode(challenge),
            "credential": credential_id,
            "once": pairing,
            "protocol": 1,
            "rolling": True,
        }
        session = device.get("session")
        if not pairing and session and session["until"] > time.time():
            hello["sessionID"] = session["id"]
        await self.send(hello)
        response = await self.read()
        if pairing and response == {"once": True}:
            return False
        if "resumeProof" in response:
            if not session or "sessionID" not in hello or time.time() >= session["until"]:
                raise ValueError("Session expired")
            message = b"wavefunction/resume/" + encode(challenge).encode()
            expected = hmac.digest(decode(session["key"]), message, "sha256").hex()
            if not hmac.compare_digest(response["resumeProof"], expected):
                raise ValueError("Wrong session")
            return True
        verify_passkey(origin, device, challenge, response["credential"])
        device.pop("session", None)
        if response.get("remember") is True:
            device["session"] = {
                "id": secrets.token_hex(16),
                "key": encode(secrets.token_bytes(32)),
                "until": time.time() + SESSION_SECONDS,
            }
        return True


def verify_passkey(origin: str, device: dict, challenge: bytes, credential: dict) -> None:
    host = urlsplit(origin).hostname
    if not host:
        raise ValueError("Invalid remote origin")
    credential_id = device.get("credential")
    if not credential_id:
        registration = verify_registration_response(
            credential=credential,
            expected_origin=origin,
            expected_rp_id=host,
            expected_challenge=challenge,
            require_user_verification=True,
        )
        device["credential"] = encode(registration.credential_id)
        device["public"] = encode(registration.credential_public_key)
        device["counter"] = registration.sign_count
    else:
        assertion = verify_authentication_response(
            credential=credential,
            expected_origin=origin,
            expected_rp_id=host,
            expected_challenge=challenge,
            credential_public_key=decode(device["public"]),
            credential_current_sign_count=device["counter"],
            require_user_verification=True,
        )
        if encode(assertion.credential_id) != credential_id:
            raise ValueError("Credential has changed")
        device["counter"] = assertion.new_sign_count

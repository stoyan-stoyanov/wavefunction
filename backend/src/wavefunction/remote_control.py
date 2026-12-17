"""Per-connection proofs and uploads. Neither can be resumed on a different channel."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

from starlette.datastructures import UploadFile

from .files import FILE_TYPES, safe_filename
from .spec_common import ModelSpec


def model_choices(ws, current: dict) -> dict[str, dict]:
    """Resolve opaque IDs locally. A phone cannot supply a provider, endpoint or API key."""
    repo = ws.services.repository
    default = ws.services.default_model().model_dump(mode="json")
    saved = {f"{m['provider']}::{m['model']}": m for m in repo.get_setting("coding_models", [])}
    enabled = repo.get_setting("enabled_models")
    choices = {}
    default_key = f"{default['provider']}::{default['model']}"
    saved.setdefault(default_key, default)
    for key in enabled if isinstance(enabled, list) else [default_key]:
        provider, _, name = key.partition("::")
        if not name:
            continue
        spec = saved.get(
            key,
            {
                **default,
                "provider": provider,
                "model": name,
                "base_url": default.get("base_url") if provider == default["provider"] else None,
                "reasoning_effort": None,
            },
        )
        if provider == "openai-compatible" and not spec.get("base_url"):
            continue
        try:
            choices[key] = ModelSpec.model_validate(spec).model_dump(mode="json")
        except ValueError:
            continue
    choices[f"{current['provider']}::{current['model']}"] = current
    return {
        hashlib.sha256(json.dumps(spec, sort_keys=True).encode()).hexdigest(): spec
        for spec in choices.values()
    }


def options(ws, current: dict) -> list[dict]:
    return [
        {
            "id": key,
            "label": "Offline demo" if spec["provider"] == "demo" else spec["model"],
            "provider": spec["provider"],
            "selected": spec == current,
        }
        for key, spec in model_choices(ws, current).items()
    ]


class ControlSession:
    def __init__(self, origin: str):
        self.origin = origin
        self.pending: tuple[bytes, float, str] | None = None
        self.batch = None
        self.files: list[tuple[str, int, io.BytesIO]] = []

    def read_timeout(self, guest: bool) -> float:
        # A system passkey sheet can pause guest heartbeats until the user responds.
        if not guest:
            return 120
        return max(12, self.pending[1] - time.monotonic()) if self.pending else 12

    def verify(self, device, action) -> dict | None:
        from .remote_channel import encode, verify_passkey

        binding = action.model_dump_json(exclude={"credential"})
        now = time.monotonic()
        if action.credential is None:
            challenge = secrets.token_bytes(32)
            self.pending = challenge, now + 60, binding
            return {"challenge": encode(challenge), "credential": device.get("credential")}
        pending, self.pending = self.pending, None
        if not pending or pending[1] < now or binding != pending[2]:
            raise ValueError("Review the latest action")
        try:
            # A guest's key lives only in the temporary device record, never in saved pairings.
            verify_passkey(self.origin, device, pending[0], action.credential)
        except Exception as error:
            raise ValueError("Device verification failed") from error
        return None

    @staticmethod
    def key(action):
        return action.thread, action.scope, action.run, action.batch

    def append(self, action):
        if not action.batch or not action.name:
            raise ValueError("Missing upload")
        if action.index == action.offset == 0:
            self.files.clear()
            self.batch = self.key(action)
        if self.batch != self.key(action):
            raise ValueError("Upload changed")
        if action.index == len(self.files):
            if Path(safe_filename(action.name)).suffix.lower() not in FILE_TYPES:
                return {"error": "Unsupported file type. Choose an image, document, text or data file."}
            if self.files and self.files[-1][2].tell() != self.files[-1][1]:
                raise ValueError("Incomplete attachment")
            if sum(size for _, size, _ in self.files) + action.size > 20 * 1024 * 1024:
                raise ValueError("Attachments too large")
            self.files.append((action.name, action.size, io.BytesIO()))
        if action.index != len(self.files) - 1:
            raise ValueError("Unexpected attachment")
        name, size, data = self.files[-1]
        chunk = base64.b64decode(action.chunk, validate=True)
        if (name, size, data.tell()) != (action.name, action.size, action.offset) or data.tell() + len(
            chunk
        ) > size:
            raise ValueError("Unexpected attachment chunk")
        data.write(chunk)
        return {"accepted": True}

    @asynccontextmanager
    async def attachments(self, ws, action):
        if not action.batch or self.batch != self.key(action) or not self.files:
            raise ValueError("Missing upload")
        files, self.files, self.batch = self.files, [], None
        records = []
        try:
            for name, size, data in files:
                if data.tell() != size:
                    raise ValueError("Incomplete attachment")
                data.seek(0)
                record = await ws.services.files.save_upload(ws.agent_id, UploadFile(data, filename=name))
                record.pop("extracted_text", None)
                records.append(record)
            yield records
        finally:
            ws.collect_attachments([r["id"] for r in records])

"""Files actually shown in a paired chat. The phone never supplies a filesystem path."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import os
import re
import stat
from contextlib import suppress
from pathlib import Path
from urllib.parse import unquote, urlsplit

import httpx
from PIL import Image, ImageOps

from .computer import screenshot_folder, screenshots_root
from .link_previews import fetch_media
from .sandbox import private_folders

CHUNK = 144 * 1024
PICTURES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif", ".heic", ".heif"}
# Skip code examples, schemes and query/line anchors. Only final replies can offer files.
LINK = re.compile(
    r"""(!?)\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|((?:[^()\n]|\([^()\n]*\))+?))(?:\s+["'][^"'\n]*["'])?\s*\)"""
)
BARE = re.compile(r"""https?://[^\s<>"']+""", re.I)
CODE = re.compile(r"(^ *`{3,}|^ *~{3,}).*?(?:^\1|\Z)|`[^`\n]*`", re.M | re.S)


def links(text: str):
    prose = CODE.sub("", text)
    for match in LINK.finditer(prose):
        yield match[2] or match[3], bool(match[1])
    for match in BARE.finditer(LINK.sub("", prose)):
        yield match[0].rstrip(".,;:!?*_~)"), False


def open_regular(path: Path):
    # Walk from the root using directory descriptors. A replaced parent symlink must
    # never redirect a later chunk outside the approved folder.
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("Invalid file")
    directory = os.open("/", os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in path.parts[1:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = child
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    finally:
        os.close(directory)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise ValueError("Not a file")
    return os.fdopen(fd, "rb")


def version(scope: str, path: Path, info: os.stat_result) -> str:
    fields = (scope, str(path), info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()


def thumbnail(handle) -> bytes:
    with Image.open(handle, formats=("PNG", "JPEG", "WEBP", "GIF", "BMP", "AVIF")) as image:
        if image.width * image.height > 32_000_000:
            raise ValueError("Large image")
        image.thumbnail((1000, 850))
        picture = ImageOps.exif_transpose(image).convert("RGB")
        for width in (1000, 640, 360):
            picture.thumbnail((width, width))
            data = io.BytesIO()
            picture.save(data, "JPEG", quality=82)
            if data.tell() <= CHUNK:
                return data.getvalue()
    raise ValueError("Preview unavailable")


class Media:
    """A bounded allowlist for one open chat on one authenticated connection."""

    def __init__(self):
        self.scope = ""
        self.paths: dict[str, Path] = {}
        self.urls: dict[str, str] = {}
        self.transfer: tuple[str, bytes] | None = None
        self.frame = ""
        self.earlier: Media | None = None

    def begin(self, scope: str) -> None:
        if self.scope != scope:
            self.transfer = None
            self.earlier = None
        self.scope = scope
        self.paths.clear()
        self.urls.clear()
        self.frame = ""

    def remember_history(self, page: Media) -> None:
        # Deduplicate inside each page, not across requests for the same page.
        # Keep older grants separate from live polls and Computer Use frames.
        if page.scope != self.scope or page.frame:
            raise ValueError("Chat changed")
        if self.earlier:
            page.paths = dict(list((self.earlier.paths | page.paths).items())[-64:])
            page.urls = dict(list((self.earlier.urls | page.urls).items())[-8:])
            page.transfer = self.earlier.transfer
        self.earlier = page

    def screen(self, services, conversation: str) -> dict:
        owner = services.coding_workspace.agent_id
        latest = services.repository.remote_screen(owner, conversation)
        if not latest:
            return {}
        run, frame = latest
        if (
            not frame
            or Path(frame).parent != Path(screenshot_folder(conversation))
            or not frame.endswith(".png")
        ):
            return {}
        screen: dict = {}
        self.add(screen, screenshots_root(services.files, owner).resolve(), frame)
        if not screen:
            return {}
        shot = screen["files"][0]
        self.frame = shot["id"]
        return {"screen": shot, "screen_run": run}

    async def read(self, scope: str, key: str, offset: int, preview: bool) -> dict:
        if scope != self.scope or (key == self.frame and not preview):
            raise ValueError("Unknown attachment")
        if key in self.urls:
            return await self.read_web(key, offset, preview)
        if key not in self.paths:
            if self.earlier:
                return await self.earlier.read(scope, key, offset, preview)
            raise ValueError("Unknown attachment")
        return await asyncio.to_thread(self.read_local, key, offset, preview)

    async def read_web(self, key: str, offset: int, preview: bool) -> dict:
        # Use the desktop's public-only fetcher and only URLs found in this reply.
        # Retain at most one in-progress original so chunks cannot mix revisions.
        if offset:
            if not self.transfer or self.transfer[0] != key or preview:
                raise ValueError("Transfer expired")
            original = self.transfer[1]
        else:
            try:
                async with asyncio.timeout(6):
                    original, mime = await fetch_media(self.urls[key])
                if not mime.startswith("image/"):
                    raise ValueError("Expected an image")
            except (TimeoutError, httpx.HTTPError) as error:
                raise ValueError("Image unavailable") from error
        if preview:
            try:
                part = await asyncio.to_thread(thumbnail, io.BytesIO(original))
            except (Image.DecompressionBombError, SyntaxError) as error:
                raise ValueError("Preview unavailable") from error
        else:
            part = original[offset : offset + CHUNK]
            self.transfer = (key, original) if offset + len(part) < len(original) else None
        return {"data": base64.b64encode(part).decode("ascii"), "total": len(original)}

    def read_local(self, key: str, offset: int, preview: bool) -> dict:
        path = self.paths[key]
        with open_regular(path) as handle:
            before = os.fstat(handle.fileno())
            if offset > before.st_size or version(self.scope, path, before) != key:
                raise ValueError("File changed")
            if preview:
                try:
                    content = thumbnail(handle)
                except (Image.DecompressionBombError, SyntaxError) as error:
                    raise ValueError("Preview unavailable") from error
            else:
                handle.seek(offset)
                content = handle.read(CHUNK)
            if version(self.scope, path, os.fstat(handle.fileno())) != key:
                raise ValueError("File changed")
        return {"data": base64.b64encode(content).decode("ascii")}

    def add(self, message: dict, root: Path, relative: str, name: str | None = None) -> None:
        if len(self.paths) >= 64 or not relative or len(relative) > 4096 or "\0" in relative:
            return
        with suppress(ValueError, OSError):
            path = root / relative
            parts = path.relative_to(root).parts
            if not parts or any(part.startswith(".") for part in parts):
                return
            with open_regular(path) as handle:
                info = os.fstat(handle.fileno())
            key = version(self.scope, path, info)
            if key not in self.paths and info.st_size < 2**31:
                self.paths[key] = path
                message.setdefault("files", []).append(
                    {"id": key, "name": Path(name or path.name).name[:255], "size": info.st_size}
                )

    def decorate(self, services, scope: dict, run_id: str, turns: list[dict]) -> None:
        repo = services.repository
        owner = services.coding_workspace.agent_id
        conversation = scope["conversation"]
        folder, results = repo.remote_outputs(owner, run_id)
        granted = scope["folder"] or scope.get("image_folder")
        root = Path(granted) if granted and folder and Path(folder).resolve() == Path(granted) else None
        private = private_folders() if root else []

        def linked(turn: dict, path: str):
            if not root or len(path) > 4096 or ".." in Path(path).parts:
                return
            if not scope["folder"] and Path(path).suffix.lower() not in PICTURES:
                return
            with suppress(OSError, ValueError, RuntimeError):
                candidate = root / path
                # An absolute link may spell the granted folder via a system
                # alias (e.g. /var vs /private/var). Only normalize the root.
                if not candidate.is_relative_to(root):
                    if len(candidate.parts) < 2:
                        return
                    prefix = Path(*candidate.parts[:2])
                    candidate = prefix.resolve() / candidate.relative_to(prefix)
                if candidate.is_relative_to(root) and not any(candidate.is_relative_to(p) for p in private):
                    self.add(turn, root, str(candidate))

        def upload(turn: dict, file_id: str):
            if file_id and (record := repo.conversation_file(owner, conversation, file_id)):
                self.add(
                    turn, services.files.project_dir(owner).resolve(), record["relative_path"], record["name"]
                )

        def link(turn: dict, target: str, image: bool):
            with suppress(ValueError):
                url = urlsplit(target)
                path = unquote(url.path)
                if url.scheme in {"http", "https"} and url.hostname and len(target) <= 2048:
                    if not image and Path(path).suffix.lower() not in PICTURES:
                        return
                    key = hashlib.sha256((self.scope + target).encode()).hexdigest()
                    if key not in self.urls and len(self.urls) < 8:
                        self.urls[key] = target
                        name = Path(path).name if Path(path).suffix.lower() in PICTURES else "image.jpg"
                        turn.setdefault("files", []).append(
                            {"id": key, "name": name[:255], "size": 0, "web": True}
                        )
                elif (
                    not url.scheme
                    and not url.netloc
                    or url.scheme == "file"
                    and url.netloc in ("", "localhost")
                ):
                    linked(turn, path)

        for turn in turns:
            for item in (turn.pop("_uploads", None) or [])[:32]:
                upload(turn, item["id"])
            if turn["role"] == "assistant":
                for target, image in links(turn["text"]):
                    link(turn, target, image)
        extra: dict = {"role": "media", "text": ""}
        for result in results:
            with suppress(ValueError, TypeError, KeyError, AttributeError):
                for image in json.loads(result)["images"]:
                    if "id" in image:
                        upload(extra, image["id"])
                    elif isinstance(image.get("path"), str):
                        linked(extra, image["path"])
        if extra.get("files"):
            turns.append(extra)

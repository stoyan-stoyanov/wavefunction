"""Preview and open files the agent links in a chat, limited to that chat's folders."""

from __future__ import annotations

import asyncio
import mimetypes
import os
import secrets
from collections import OrderedDict
from pathlib import Path
from typing import Literal
from urllib.parse import quote

from fastapi import HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import platforms
from . import responses as api
from .link_previews import register_link_previews
from .sandbox import private_folders

# The webview buffers the whole file before showing it.
MAX_PREVIEW_BYTES = 25 * 1024 * 1024
IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"}
VIDEO_TYPES = {".mp4", ".webm", ".mov", ".m4v"}
TABLE_TYPES = {".csv", ".tsv"}
# Opening these in their default app runs them, so they are only revealed in Finder.
# (Bundles such as .app are folders, which are never previewed or opened.)
# Scripts too: an interpreter such as Python Launcher can be their default app.
RUNNABLE_TYPES = {
    ".command",
    ".tool",
    ".terminal",
    ".scpt",
    ".applescript",
    ".pkg",
    ".mpkg",
    ".jar",
    ".shortcut",
    ".webloc",
    ".inetloc",
    ".fileloc",
    ".py",
    ".pyw",
    ".sh",
    ".bash",
    ".zsh",
    ".csh",
    ".ksh",
    ".fish",
    ".pl",
    ".rb",
    ".php",
    ".js",
    ".mjs",
    ".swift",
    ".osascript",
}


# An HTML page runs its scripts in the preview, framed at an address of its own with this policy.
# Sandboxed, it has no origin of its own, so it reaches neither the app nor the engine's API (which
# needs the app's token); it loads what sits beside it in the chat's folders, and nothing from the web.
PAGE_POLICY = (
    "sandbox allow-scripts; default-src 'self' data: blob:; "
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data:; "
    "form-action 'none'; base-uri 'none'"
)
# Pages opened since the engine started, each with its own address; the oldest are forgotten.
PAGES = 64


class OpenFile(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    target: Literal["finder", "app"]


class PagePath(BaseModel):
    path: str = Field(min_length=1, max_length=4096)


def link_path(link: str) -> Path:
    """The path a chat link names: absolute, or relative to the chat's folder."""
    return Path(link).expanduser()


def kind(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return "pdf"
    if suffix in IMAGE_TYPES:
        return "image"
    if suffix in VIDEO_TYPES:
        return "video"
    if suffix in TABLE_TYPES:
        return "table"
    with path.open("rb") as handle:
        sample = handle.read(8192)
    try:
        sample.decode("utf-8")
    except UnicodeDecodeError as error:
        # A sample can end inside a multibyte character.
        if error.start < len(sample) - 3:
            return "other"
    return "other" if b"\0" in sample else "text"


def attachment_image(ws, thread_id: str, file_id: str) -> tuple[Path, str]:
    """An image attached to this conversation's draft or sent with, or made in, its messages."""
    repo = ws.services.repository
    with ws.db() as db:
        drafted = db.execute(
            "SELECT 1 FROM coding_attachments WHERE thread_id = ? AND file_id = ?", (thread_id, file_id)
        ).fetchone()
    record = (
        repo.get_project_file(ws.agent_id, file_id)
        if drafted
        else repo.conversation_file(ws.agent_id, ws.thread(thread_id)["conversation_id"], file_id)
    )
    if record is None:
        raise KeyError("Attachment not found in this conversation")
    if not record["media_type"].startswith("image/"):
        raise ValueError("Only image attachments have a preview.")
    root = ws.services.files.project_dir(ws.agent_id).resolve()
    path = (root / record["relative_path"]).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise KeyError("Attachment not found in this conversation")
    return path, record["media_type"]


def register_file_previews(router, workspace, app):
    register_link_previews(router)
    # An address's token, and the chat and folder its page and the files beside it are read from.
    pages: OrderedDict[str, tuple[str, Path]] = OrderedDict()

    def resolve(thread_id: str, link: str) -> Path:
        ws = workspace()
        thread = ws.thread(thread_id)
        roots = [grant.path for grant in ws.services.grants()]
        folder = ws.effective_folder(thread)
        if folder:
            roots.insert(0, ws.root(thread_id))
        path = link_path(link)
        if not path.is_absolute():
            if not folder:
                raise ValueError("Choose a repository folder to open files from this chat.")
            path = roots[0] / path
        resolved = path.resolve()
        if (
            not any(resolved.is_relative_to(Path(root).resolve()) for root in roots)
            or ".git" in resolved.parts
            or any(resolved.is_relative_to(private) for private in private_folders())
        ):
            raise ValueError("Only files in this chat's folders can be opened.")
        if not resolved.is_file():
            raise KeyError("File not found")
        return resolved

    @router.get("/threads/{thread_id}/preview", response_model=api.FilePreview)
    async def preview(thread_id: str, path: str):
        target = resolve(thread_id, path)
        size = target.stat().st_size
        found = await asyncio.to_thread(kind, target)
        return {
            "path": str(target),
            "name": target.name,
            "kind": found,
            "size": size,
            "previewable": size <= MAX_PREVIEW_BYTES,
            "openable": target.suffix.lower() not in RUNNABLE_TYPES and not os.access(target, os.X_OK),
        }

    @router.get("/threads/{thread_id}/preview/content")
    async def preview_content(thread_id: str, path: str):
        target = resolve(thread_id, path)
        if target.stat().st_size > MAX_PREVIEW_BYTES:
            raise ValueError("This file is too large to preview.")
        media_type = (
            "text/plain; charset=utf-8"
            if target.suffix.lower() in TABLE_TYPES
            else (mimetypes.guess_type(target.name)[0] or "application/octet-stream")
        )
        # SVG is shown as an <img>, which never runs its scripts.
        return FileResponse(target, media_type=media_type, headers={"Content-Security-Policy": "sandbox"})

    @router.post("/threads/{thread_id}/preview/page", response_model=api.PreviewPage)
    async def preview_page(thread_id: str, payload: PagePath):
        """An address the app frames an HTML page at, where its relative links reach the files
        beside it: from the chat's folder, or the page's own folder outside it."""
        target = resolve(thread_id, payload.path)
        ws = workspace()
        root = Path(ws.root(thread_id)).resolve() if ws.effective_folder(ws.thread(thread_id)) else None
        base = root if root and target.is_relative_to(root) else target.parent
        token = secrets.token_urlsafe(18)
        pages[token] = (thread_id, base)
        while len(pages) > PAGES:
            pages.popitem(last=False)
        return {"url": f"/api/pages/{token}/{quote(target.relative_to(base).as_posix())}"}

    # Not behind the app's token, which a frame can't send: the address's own token stands in for
    # it, and every file passes the same checks as a preview.
    @app.get("/api/pages/{token}/{path:path}", include_in_schema=False)
    async def page_file(token: str, path: str):
        if token not in pages:
            raise HTTPException(404, "This preview has expired. Open the file again.")
        thread_id, base = pages[token]
        try:
            target = resolve(thread_id, str(base / path))
        except (KeyError, ValueError) as error:
            raise HTTPException(404, "File not found") from error
        if target.stat().st_size > MAX_PREVIEW_BYTES:
            raise HTTPException(413, "This file is too large to preview.")
        return FileResponse(
            target,
            media_type=mimetypes.guess_type(target.name)[0] or "application/octet-stream",
            headers={
                "Content-Security-Policy": PAGE_POLICY,
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "Cache-Control": "no-store",
                # The sandboxed page has no origin of its own, so its module scripts and fetches of
                # the files beside it are cross-origin; only those, behind the page's token.
                "Access-Control-Allow-Origin": "null",
            },
        )

    @router.get("/threads/{thread_id}/attachments/{file_id}/content")
    async def attachment_original(thread_id: str, file_id: str):
        """An attached or generated image at full size, for viewing it whole."""
        path, media_type = attachment_image(workspace(), thread_id, file_id)
        if path.stat().st_size > MAX_PREVIEW_BYTES:
            raise ValueError("This image is too large to preview.")
        return FileResponse(path, media_type=media_type, headers={"Content-Security-Policy": "sandbox"})

    @router.post("/threads/{thread_id}/preview/open", status_code=204)
    async def open_file(thread_id: str, payload: OpenFile):
        target = resolve(thread_id, payload.path)
        # Swapped for a link since it was checked: open only the checked file itself.
        if target.is_symlink():
            raise ValueError("The file changed. Open its link again.")
        if payload.target == "app" and (
            target.suffix.lower() in RUNNABLE_TYPES or os.access(target, os.X_OK)
        ):
            raise ValueError(
                f"Wavefunction won't run this file. Show it in {platforms.file_manager()} to open it yourself."
            )
        await platforms.show(target, reveal=payload.target == "finder")

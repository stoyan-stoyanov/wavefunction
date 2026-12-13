"""The complete remote command surface. Never accept a local API path or a task spec."""

from __future__ import annotations

import asyncio
import hashlib
import json
from contextlib import suppress
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from . import notifications
from .coding_workspace import CODING_PROMPT
from .remote_files import remote_git
from .remote_media import Media
from .repository import now_iso
from .spec_common import ModelSpec
from .spec_v2 import AgentSpecV2, ToolBinding


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    op: Literal["list", "chat", "changes", "diff", "send", "steer", "stop", "answer", "notifications", "file"]
    rich: bool = False
    preview: bool = False
    file: str = Field(default="", max_length=64)
    thread: str = Field(default="", max_length=100)
    run: str | None = Field(default=None, max_length=100)
    sequence: int = 0
    text: str = Field(default="", max_length=12000)
    answers: dict[str, str] = Field(default_factory=dict, max_length=30)
    path: str = Field(default="", max_length=4096)
    revision: str = Field(default="", max_length=64)
    scope: str = Field(default="", max_length=64)
    offset: int = Field(default=0, ge=0, le=2**31 - 1)


def granted_folder(ws, thread) -> tuple[str, bool]:
    if thread["parent_thread_id"] or thread["worktree_status"] == "deleted":
        raise ValueError("Unavailable chat")
    folder = ws.checked_folder(ws.effective_folder(thread, resolve=False))
    if not folder or not Path(folder).is_dir():
        raise ValueError("Choose a folder on the desktop first")
    grants = [g for g in ws.services.grants() if Path(folder).is_relative_to(g.path)]
    if not grants:
        raise ValueError("Folder access removed")
    return folder, any(g.writable for g in grants)


def capture(ws, thread_id: str) -> dict:
    thread = ws.thread(thread_id)
    if thread["archived"] or thread["mode"] == "full":
        raise ValueError("Unavailable chat")
    folder, writable = granted_folder(ws, thread)
    return {
        "conversation": thread["conversation_id"],
        "folder": folder,
        "mode": thread["mode"],
        "writable": thread["mode"] == "auto" and writable,
        "project": thread["project_id"],
        "model": ModelSpec.model_validate(thread["model"]).model_dump(mode="json"),
    }


def checked(ws, device: dict, thread_id: str) -> dict:
    if device.get("all_chats"):
        try:
            return capture(ws, thread_id)
        except (ValueError, OSError):
            # Keep the chat's history and model, never the desktop's tool permissions.
            thread = ws.thread(thread_id)
            image_folder = None
            if thread["mode"] == "full" or thread["archived"]:
                with suppress(ValueError, OSError):
                    image_folder, _ = granted_folder(ws, thread)
            return {
                "conversation": thread["conversation_id"],
                "mode": thread["mode"],
                "project": thread["project_id"],
                "model": ModelSpec.model_validate(thread["model"]).model_dump(mode="json"),
                "folder": None,
                "image_folder": image_folder,
                "writable": False,
            }
    # Older pairings remain limited to their original chats and folders.
    scope = device["chats"][thread_id]
    current = capture(ws, thread_id)
    if {k: v for k, v in current.items() if k != "model"} != {k: v for k, v in scope.items() if k != "model"}:
        raise ValueError("Chat changed")
    return current


def grants_for(scope: dict) -> list[dict]:
    return [{"path": scope["folder"], "writable": scope["writable"]}] if scope["folder"] else []


def can_continue(run: dict, scope: dict) -> bool:
    spec = run.get("spec") or {}
    return (
        run["kind"] == "remote"
        and spec.get("working_directory") == scope["folder"]
        and spec.get("model") == scope["model"]
        and run["input"].get("folder_grants") == grants_for(scope)
    )


def scope_id(tid: str, scope: dict) -> str:
    return hashlib.sha256(json.dumps([tid, scope], sort_keys=True).encode()).hexdigest()


def listing(ws, device: dict, offset: int) -> dict:
    if device.get("all_chats"):
        # Page lightweight sidebar fields only. Include empty projects and
        # avoid probing every chat's folder or reading any history here.
        page = 200
        with ws.db() as db:
            projects = db.execute(
                "SELECT id, substr(name,1,100) AS name, icon, icon_color FROM coding_projects "
                "ORDER BY position, created_at, id LIMIT ? OFFSET ?",
                (page + 1, offset),
            ).fetchall()
            rows = db.execute(
                "SELECT id, substr(title,1,120) AS title, project_id, archived, pinned, "
                "parent_thread_id, conversation_id FROM coding_threads "
                "ORDER BY pinned DESC, updated_at DESC, id LIMIT ? OFFSET ?",
                (page + 1, offset),
            ).fetchall()
        chats = [dict(row) for row in rows[:page]]
        states = (
            ws.services.repository.conversation_summaries(
                ws.agent_id, [chat["conversation_id"] for chat in chats]
            )
            if chats
            else {}
        )
        for chat in chats:
            chat["status"] = states[chat.pop("conversation_id")]["status"]
            chat["helper"] = bool(chat["parent_thread_id"])
        return {
            "projects": [dict(p) for p in projects[:page]],
            "chats": chats,
            "notifications": True,
            "next": offset + page if max(len(rows), len(projects)) > page else None,
        }
    chats = []
    for tid in device["chats"]:
        try:
            scope = checked(ws, device, tid)
            project = ws.project(scope["project"])["name"] if scope["project"] else ""
            chats.append({"id": tid, "project": project[:80], "title": ws.thread(tid)["title"][:120]})
        except (ValueError, KeyError):
            continue
    return {"chats": chats}


def notification_page(ws, after: str) -> dict:
    # A new subscription starts now. No chat titles, prompts or replies leave the desktop here.
    if not after:
        return {"cursor": now_iso(), "items": []}
    events = ws.services.repository.task_endings(
        ws.agent_id,
        after,
        notifications.FINISHED + tuple(notifications.NEEDS_INPUT),
        notifications.BATCH,
        remote=True,
    )
    if not events:
        return {"cursor": after, "items": []}
    with ws.db() as db:
        threads = dict(
            db.execute(
                "SELECT conversation_id, id FROM coding_threads WHERE conversation_id IN (SELECT value FROM json_each(?))",
                (json.dumps([e["conversation_id"] for e in events]),),
            ).fetchall()
        )
    items = {}
    for event in events:
        if tid := threads.get(event["conversation_id"]):
            kind = event["event_type"]
            items[tid] = {"thread": tid, "kind": kind if kind in notifications.FINISHED else "input"}
    return {"cursor": events[-1]["created_at"], "items": list(items.values())}


def excerpt(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "\n… [See the rest on the desktop]"


def transcript(
    services, tid: str, scope: dict, previous: str, control: bool, media: Media | None = None
) -> dict:
    repo = services.repository
    owner = services.coding_workspace.agent_id
    summary = repo.conversation_summary(owner, scope["conversation"])
    running = summary["active_run_id"]
    findings = [
        {"title": f["title"][:250], "severity": f["severity"], "summary": excerpt(f["summary"], 1500)}
        for f in services.sensor.findings(tid)
        if f["status"] == "open"
    ][-5:]
    versions = repo.recent_run_versions(owner, scope["conversation"], 6)
    model = services.coding_workspace.thread(tid)["model"]
    model_name = "Offline demo" if model["provider"] == "demo" else model["model"][:100]
    key = scope_id(tid, scope)
    revision = hashlib.sha256(
        json.dumps([tid, scope, summary, versions, findings, control, model_name, media is not None]).encode()
    ).hexdigest()
    if media and media.scope != key:
        previous = ""
    # A queued backlog can push the running task off the last page.
    if previous == revision and (not running or any(row[0] == running for row in versions)):
        return {"unchanged": True}
    rows = repo.conversation_page(owner, scope["conversation"], limit=6)["runs"]
    messages: list[dict] = []
    screen = {}
    if media:
        media.begin(key)
        screen = media.screen(services, scope["conversation"])
    questions = []
    remote = False
    compacting = False
    for row in rows:
        if row["kind"] == "compact":
            if row["id"] == running:
                compacting = True
            else:
                messages.append(
                    {"role": "compaction", "text": "done" if row["status"] == "completed" else "failed"}
                )
            continue
        data = row["input"]
        start = len(messages)
        messages.append(
            {"role": "user", "text": excerpt(str(data.get("display_text") or data.get("text") or ""), 4000)}
        )
        if media:
            messages[-1]["_uploads"] = data.get("initial_reference_files", data.get("reference_files", []))
        events = repo.list_run_events(
            row["id"],
            limit=60,
            tail=True,
            event_types=(
                "steering_requested",
                "assistant_message",
                "assistant_delta",
                "run_questions",
                "questions_answered",
                "summarization_finished",
                "summarization_failed",
            ),
        )
        if running == row["id"]:
            remote = row["kind"] == "remote" and can_continue(repo.get_run(running), scope)
        titles = {}
        for event in events:
            payload = event["payload"]
            kind = event["event_type"]
            if kind.startswith("summarization_"):
                messages.append(
                    {"role": "compaction", "text": "done" if kind == "summarization_finished" else "failed"}
                )
                continue
            if kind == "run_questions":
                titles[event["sequence"]] = {
                    f"{group['id']}:{q['id']}": q["title"]
                    for group in payload["groups"]
                    for q in group["questions"]
                }
                if running == row["id"] and summary["pause_sequence"] == event["sequence"]:
                    questions = payload["groups"]
                continue
            if kind == "questions_answered":
                # Composer replies already have their own steering event.
                if answers := payload.get("answers"):
                    labels = titles.get(payload["sequence"], {})
                    text = "\n\n".join(
                        f"{labels.get(key, 'Answer')}\n{value}" for key, value in answers.items()
                    )
                    messages.append({"role": "user", "text": excerpt(text, 8000)})
                continue
            text = str(payload.get("display_text") or payload.get("text") or "")
            if kind == "assistant_delta":
                if messages[-1]["role"] != "stream":
                    messages.append({"role": "stream", "text": ""})
                messages[-1]["text"] = (messages[-1]["text"] + text)[-8000:]
            else:
                if kind == "assistant_message" and messages[-1]["role"] == "stream":
                    messages.pop()
                role = "user" if kind == "steering_requested" else "assistant"
                messages.append({"role": role, "text": excerpt(text, 8000)})
                if media and role == "user":
                    messages[-1]["_uploads"] = payload.get("reference_files", [])
        if media:
            turns = messages[start:]
            media.decorate(services, scope, row["id"], turns)
            messages[start:] = turns
        if row["status"] in ("failed", "cancelled"):
            messages.append({"role": "status", "text": "Task " + row["status"]})
    return {
        "revision": revision,
        "scope": key,
        **screen,
        "control": control,
        "view_only": False,
        "chat_only": not scope["folder"],
        "messages": messages[-16:],
        "run": running,
        "activity": repo.remote_activity(owner, running) if running and not compacting else [],
        "compacting": compacting,
        "model": model_name,
        "status": summary["status"],
        "remote": remote,
        "latest": summary["last_run_id"],
        "questions": questions,
        "sequence": summary["pause_sequence"],
        "findings": findings,
        "mode": scope["mode"],
    }


async def start_task(services, tid: str, scope: dict, text: str) -> None:
    # A remote run never inherits the desktop's connectors, command tools, drafts,
    # previous helpers, or grants for unrelated folders. Rehydration uses this spec.
    ws = services.coding_workspace
    thread = ws.thread(tid)
    folder = ws.checked_folder(scope["folder"]) if scope["folder"] else None
    if folder != scope["folder"] or thread["conversation_id"] != scope["conversation"]:
        raise ValueError("Chat changed")
    write = scope["writable"]
    ws.cleanup.touch(folder)
    tools = ["read_file", "search_files", "find_files", "calculator"] if folder else []
    if write:
        tools += ["edit_file", "write_file"]
    spec = AgentSpecV2(
        name="Wavefunction",
        description="Remote chat",
        system_prompt=CODING_PROMPT + "\nConversation instructions:\n" + thread["instructions"],
        model=ModelSpec.model_validate(thread["model"]),
        working_directory=folder,
        tools=[ToolBinding(name=name) for name in tools],
    )
    await services.runtime.start_run(
        ws.agent_id,
        text + "\n\n[Sent via Remote Control. Desktop-only actions still require local authorization.]",
        display_text=text,
        spec=spec,
        kind="remote",
        conversation_id=scope["conversation"],
        desktop_copy=tid,
        queue_if_busy=False,
        local_read_only=not write,
        folder_grants=grants_for(scope),
    )
    with ws.db() as db:
        db.execute("UPDATE coding_threads SET updated_at = ? WHERE id = ?", (now_iso(), tid))


async def dispatch(services, device: dict, request: dict[str, Any], media: Media | None = None) -> dict:
    action = Action.model_validate(request)
    ws = services.coding_workspace
    tid = action.thread
    if not device.get("all_chats") or not device["control"]:
        media = None
    if action.op == "list":
        return {
            **listing(ws, device, action.offset),
            "control": device["control"],
            "media": media is not None,
        }
    if action.op == "notifications":
        if not device.get("all_chats"):
            raise ValueError("Unavailable")
        return notification_page(ws, action.revision)
    scope = checked(ws, device, tid)
    if action.op == "chat":
        if media and action.rich:
            result = await asyncio.to_thread(transcript, services, tid, scope, action.revision, True, media)
            if not device["control"] or checked(ws, device, tid) != scope:
                raise ValueError("Chat changed")
            return result
        return transcript(services, tid, scope, action.revision, device["control"])
    if (device.get("all_chats") or action.scope) and action.scope != scope_id(tid, scope):
        raise ValueError("Chat changed")
    if action.op == "file":
        if not media:
            raise ValueError("Files unavailable")
        result = await media.read(action.scope, action.file, action.offset, action.preview)
        if not device["control"] or checked(ws, device, tid) != scope:
            raise ValueError("Chat changed")
        return result
    if action.op in ("changes", "diff"):
        if not scope["folder"]:
            raise ValueError("Files unavailable")
        state = await remote_git(ws, scope["folder"], "state")
        paths = [f["path"] for f in state["files"]]
        if checked(ws, device, tid) != scope:
            raise ValueError("Chat changed")
        if action.op == "changes":
            return {"paths": paths, "total": state["total_files"]}
        if action.path not in paths:
            raise ValueError("Unknown path")
        diff = await remote_git(ws, scope["folder"], "diff", path=action.path)
        if checked(ws, device, tid) != scope:
            raise ValueError("Chat changed")
        return {"diff": excerpt(diff.get("diff") or diff.get("warning") or "No text changes.", 50000)}
    if not device["control"]:
        raise ValueError("View only")
    if not action.scope:
        raise ValueError("Chat changed")
    async with ws.checkpoints.locks.setdefault(tid, asyncio.Lock()):
        with ws.db() as db:
            if db.execute(
                "SELECT 1 FROM coding_recovery WHERE thread_id = ? AND state = 'rewinding'", (tid,)
            ).fetchone():
                raise ValueError("Finish recovery on the desktop")
        if not device["control"]:
            raise ValueError("View only")
        if checked(ws, device, tid) != scope:
            raise ValueError("Chat changed")
        repo = services.repository
        summary = repo.conversation_summary(ws.agent_id, scope["conversation"])
        running = summary["active_run_id"]
        if action.op == "send":
            if running or action.run != summary["last_run_id"] or not action.text.strip():
                raise ValueError("Chat changed")
            await start_task(services, tid, scope, action.text.strip())
        elif not running or action.run != running:
            raise ValueError("Task changed")
        elif action.op == "stop":
            if not scope["folder"] and not can_continue(repo.get_run(running), scope):
                raise ValueError("Continue on the desktop")
            await services.runtime.cancel(running)
        elif not can_continue(repo.get_run(running), scope):
            raise ValueError("Continue on the desktop")
        elif action.op == "steer" and action.text.strip():
            await services.runtime.steer(
                running,
                action.text.strip() + "\n\n[Sent via Remote Control.]",
                display_text=action.text.strip(),
                coding_context={"source": "remote"},
            )
        elif action.op == "answer":
            await services.runtime.answer_questions(running, action.answers, action.sequence, source="remote")
        else:
            raise ValueError("Invalid action")
    return {"accepted": True}

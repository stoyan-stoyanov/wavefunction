"""The complete remote command surface. Never accept a local API path or a task spec."""

from __future__ import annotations

import asyncio
import hashlib
import json
from contextlib import AsyncExitStack, suppress
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from . import notifications
from .remote_control import ControlSession, model_choices, options
from .remote_files import remote_git
from .remote_media import Media
from .repository import now_iso
from .spec_common import ModelSpec

PAGE_RUNS = 3
LEGACY_RUNS = 6


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    op: Literal[
        "list",
        "chat",
        "changes",
        "diff",
        "send",
        "steer",
        "stop",
        "answer",
        "notifications",
        "file",
        "approve",
        "decline",
        "configure",
        "upload",
    ]
    mode: Literal["plan", "auto", "full"] | None = None
    choice: str = Field(default="", max_length=64)
    credential: dict | None = None
    batch: str = Field(default="", max_length=64)
    index: int = Field(default=0, ge=0, lt=8)
    name: str = Field(default="", max_length=255)
    size: int = Field(default=0, ge=0, le=20 * 1024 * 1024)
    chunk: str = Field(default="", max_length=24576)
    rich: bool = False
    preview: bool = False
    file: str = Field(default="", max_length=64)
    thread: str = Field(default="", max_length=100)
    run: str | None = Field(default=None, max_length=100)
    target: str = Field(default="", max_length=100)
    sequence: int = 0
    text: str = Field(default="", max_length=12000)
    answers: dict[str, str] = Field(default_factory=dict, max_length=30)
    path: str = Field(default="", max_length=4096)
    revision: str = Field(default="", max_length=64)
    scope: str = Field(default="", max_length=64)
    before: str | None = Field(default=None, max_length=100)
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
        thread = ws.thread(thread_id)
        folder, writable = None, False
        with suppress(ValueError, OSError):
            folder, writable = granted_folder(ws, thread)
        return {
            "conversation": thread["conversation_id"],
            "mode": thread["mode"],
            "project": thread["project_id"],
            "model": ModelSpec.model_validate(thread["model"]).model_dump(mode="json"),
            "folder": folder,
            "checkout": ws.effective_folder(thread),
            "writable": writable and thread["mode"] != "plan",
            "independent": not (thread["archived"] or thread["parent_thread_id"]),
        }
    # Older pairings remain limited to their original chats and folders.
    scope = device["chats"][thread_id]
    current = capture(ws, thread_id)
    if {k: v for k, v in current.items() if k != "model"} != {k: v for k, v in scope.items() if k != "model"}:
        raise ValueError("Chat changed")
    return current


def can_continue(run: dict, scope: dict, tid: str) -> bool:
    spec = run.get("spec") or {}
    return (
        scope.get("independent", False)
        and run["kind"] == "user"
        and run["conversation_id"] == scope["conversation"]
        and run["input"].get("desktop_copy") == tid
        and spec.get("working_directory") == scope["checkout"]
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
            items[tid] = {
                "thread": tid,
                "kind": kind
                if kind in notifications.FINISHED
                else "approval"
                if kind == "run_waiting_for_approval" or event.get("helper_approval")
                else "input",
            }
    return {"cursor": events[-1]["created_at"], "items": list(items.values())}


def excerpt(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "\n… [See the rest on the desktop]"


def approval_cards(ws, tid: str, running: str, summary: dict) -> list[dict]:
    """One decision per pause, including each live helper's card in its owning chat."""
    repo = ws.services.repository
    with ws.db() as db:
        children = db.execute(
            "SELECT conversation_id,title FROM coding_threads WHERE parent_thread_id = ? AND parent_run_id = ?",
            (tid, running),
        ).fetchall()
    owners = [(summary, None)]
    if children:
        states = repo.conversation_summaries(ws.agent_id, [row["conversation_id"] for row in children])
        owners.extend((states[row["conversation_id"]], row["title"]) for row in children)
    cards = []
    for state, title in owners:
        if state["status"] != "waiting_approval" or state["asks_questions"]:
            continue
        target = state["active_run_id"]
        events = repo.list_run_events(target, limit=1, tail=True, event_types=("run_waiting_for_approval",))
        if not events or events[0]["sequence"] != state["pause_sequence"]:
            continue
        payload = events[0]["payload"]
        requests = payload["requests"]
        if not requests or payload.get("count", len(requests)) != len(requests):
            continue
        cards.append(
            {"target": target, "sequence": state["pause_sequence"], "title": title, "requests": requests}
        )
    return cards


def run_messages(repo, row: dict, pause: int | None, media: Media | None) -> tuple[list[dict], list]:
    if row["kind"] == "compact":
        if row["status"] in ("running", "queued"):
            return [], []
        state = "done" if row["status"] == "completed" else "failed"
        return [{"role": "compaction", "text": state}], []
    messages: list[dict] = []
    questions = []
    data = row["input"]
    messages.append({"role": "user", "text": str(data.get("display_text") or data.get("text") or "")})
    if media:
        messages[-1]["_uploads"] = data.get("initial_reference_files", data.get("reference_files", []))
    events = repo.list_run_events(
        row["id"],
        event_types=(
            "steering_requested",
            "assistant_message",
            "assistant_delta",
            "assistant_started",
            "run_questions",
            "questions_answered",
            "summarization_finished",
            "summarization_failed",
        ),
    )
    titles = {}
    # Match the desktop's run-transcript.ts. A steer can arrive between
    # chunks, and the provider may change its temporary ID on completion.
    replies: dict[str, dict] = {}
    streaming = None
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
            if pause == event["sequence"]:
                questions = payload["groups"]
            continue
        if kind == "questions_answered":
            # Composer replies already have their own steering event.
            if answers := payload.get("answers"):
                labels = titles.get(payload["sequence"], {})
                text = "\n\n".join(f"{labels.get(key, 'Answer')}\n{value}" for key, value in answers.items())
                messages.append({"role": "user", "text": text})
            continue
        text = str(payload.get("display_text") or payload.get("text") or "")
        if kind == "steering_requested":
            messages.append({"role": "user", "text": text})
            if media:
                messages[-1]["_uploads"] = payload.get("reference_files", [])
            continue
        if not text and kind != "assistant_started":
            continue
        final = kind == "assistant_message"
        identifier = payload.get("message_id")
        reply = replies.get(identifier) if identifier else streaming
        if reply is None:
            reply = streaming if final else None
        if reply is None:
            reply = {"role": "stream", "parts": []}
            messages.append(reply)
        if identifier:
            replies[identifier] = reply
        if final:
            reply.update(role="assistant", text=text)
            reply.pop("parts", None)
            if streaming is reply:
                streaming = None
            if payload.get("partial"):
                replies = {k: v for k, v in replies.items() if v is not reply}
        elif reply["role"] == "stream":
            reply["parts"].append(text)
            streaming = reply
    for message in messages:
        if message["role"] == "stream":
            message["text"] = "".join(message.pop("parts"))
    return [m for m in messages if m["role"] != "stream" or m["text"].strip()], questions


def message_page(services, scope, media, before, running=None, pause=None):
    repo = services.repository
    owner = services.coding_workspace.agent_id
    # Page by whole runs, never by token events or an offset from the moving tail.
    page = repo.conversation_page(
        owner,
        scope["conversation"],
        before=before or None,
        limit=LEGACY_RUNS if before is None else PAGE_RUNS,
        remote=before is not None,
    )
    messages = []
    questions = []
    for row in page["runs"]:
        run = row["id"]
        turns, pending = run_messages(repo, row, pause if run == running else None, media)
        if run == running:
            questions = pending
        if media and row["kind"] != "compact":
            media.decorate(services, scope, run, turns)
        if row["kind"] != "compact" and row["status"] in ("failed", "cancelled"):
            turns.append({"role": "status", "text": "Task " + row["status"]})
        for index, turn in enumerate(turns):
            turn["id"] = f"{run}:{index}"
        messages.extend(turns)
    if before is None:
        return {"messages": messages[-16:]}, questions
    return {"messages": messages, "older": page["older_cursor"]}, questions


def transcript(
    services,
    tid: str,
    scope: dict,
    previous: str,
    control: bool,
    media: Media | None = None,
    before: str | None = None,
) -> dict:
    repo = services.repository
    owner = services.coding_workspace.agent_id
    key = scope_id(tid, scope)
    if before:
        older_media = Media() if media else None
        if older_media:
            older_media.begin(key)
        page, _ = message_page(services, scope, older_media, before)
        if media and older_media:
            media.remember_history(older_media)
        return {"scope": key, **page}
    summary = repo.conversation_summary(owner, scope["conversation"])
    running = summary["active_run_id"]
    findings = [
        {"title": f["title"][:250], "severity": f["severity"], "summary": excerpt(f["summary"], 1500)}
        for f in services.sensor.findings(tid)
        if f["status"] == "open"
    ][-5:]
    versions = repo.recent_run_versions(
        owner, scope["conversation"], LEGACY_RUNS if before is None else PAGE_RUNS
    )
    model = scope["model"]
    models = (
        options(services.coding_workspace, scope["model"]) if control and scope.get("independent") else []
    )
    revision = hashlib.sha256(
        json.dumps(
            [tid, scope, summary, versions, findings, control, models, media is not None, before]
        ).encode()
    ).hexdigest()
    if media and media.scope != key:
        previous = ""
    # A queued backlog can push the running task off the last page.
    if previous == revision and (not running or any(row[0] == running for row in versions)):
        return {"unchanged": True}
    screen = {}
    if media:
        media.begin(key)
        screen = media.screen(services, scope["conversation"])
    page, questions = message_page(services, scope, media, before, running, summary["pause_sequence"])
    remote = compacting = False
    if running:
        task = repo.get_run(running)
        compacting = task["kind"] == "compact"
        remote = can_continue(task, scope, tid)
        # A running task keeps the model it started with.
        if remote and (captured := task["spec"].get("model")) and captured != model:
            model = captured
            if control:
                models = options(services.coding_workspace, model)
    return {
        "revision": revision,
        "scope": key,
        **screen,
        "control": control,
        "view_only": not scope.get("independent", False),
        "approvals": approval_cards(services.coding_workspace, tid, running, summary)
        if running and remote and control
        else [],
        "models": models,
        "chat_only": not scope["folder"],
        **page,
        "run": running,
        "activity": repo.remote_activity(owner, running) if running and not compacting else [],
        "compacting": compacting,
        "model": "Offline demo" if model["provider"] == "demo" else model["model"][:100],
        "status": summary["status"],
        "remote": remote,
        "latest": summary["last_run_id"],
        "questions": questions,
        "sequence": summary["pause_sequence"],
        "findings": findings,
        "mode": scope["mode"],
    }


def configure(ws, action: Action) -> None:
    thread = ws.thread(action.thread)
    if action.mode and not action.choice:
        column, value = "mode", action.mode
    elif action.choice and not action.mode:
        current = ModelSpec.model_validate(thread["model"]).model_dump(mode="json")
        model = model_choices(ws, current)[action.choice]
        ws.services.models.validate_reasoning(ModelSpec.model_validate(model))
        column, value = "model", json.dumps(model)
    else:
        raise ValueError("Choose one setting")
    with ws.db() as db:
        db.execute(
            f"UPDATE coding_threads SET {column} = ?, updated_at = ? WHERE id = ?",
            (value, now_iso(), action.thread),
        )


async def message(services, device, action, scope, session):
    ws = services.coding_workspace
    files = []
    async with AsyncExitStack() as stack:
        if action.batch:
            if session is None:
                raise ValueError("Uploads unavailable")
            files = await stack.enter_async_context(session.attachments(ws, action))
        if not device["control"] or checked(ws, device, action.thread) != scope:
            raise ValueError("Chat changed")
        summary = services.repository.conversation_summary(ws.agent_id, scope["conversation"])
        text = action.text.strip()
        if not text:
            raise ValueError("Empty message")
        if action.op == "send":
            if summary["active_run_id"] or action.run != summary["last_run_id"]:
                raise ValueError("Chat changed")
            # The chat lock is already held. Use the same tool discovery, grants and Plan policy as desktop.
            await ws._send(action.thread, text, source="remote", message_files=files)
        elif (
            action.run
            and action.run == summary["active_run_id"]
            and can_continue(services.repository.get_run(action.run), scope, action.thread)
        ):
            await services.runtime.steer(
                action.run,
                text,
                display_text=text,
                coding_context={"source": "remote"},
                reference_files=files,
            )
            ws.share_queued_files(scope["conversation"], action.run, files)
        else:
            raise ValueError("Task changed")


async def control_chat(services, device, action, scope, session):
    ws = services.coding_workspace
    repo = services.repository
    summary = repo.conversation_summary(ws.agent_id, scope["conversation"])
    running = summary["active_run_id"]
    if not scope.get("independent") or action.run != (running or summary["last_run_id"]):
        raise ValueError("Chat changed")
    if action.op == "upload" and session:
        return session.append(action)
    if action.op in ("send", "steer"):
        await message(services, device, action, scope, session)
    elif action.op == "configure" and not running:
        ranks = {"plan": 0, "auto": 1, "full": 2}
        if action.mode and ranks[action.mode] > ranks[scope["mode"]]:
            if not session:
                raise ValueError("Verification required")
            if challenge := session.verify(device, action):
                return challenge
        configure(ws, action)
    elif not running:
        raise ValueError("Task changed")
    elif action.op == "stop":
        await services.runtime.cancel(running)
    elif not can_continue(repo.get_run(running), scope, action.thread):
        raise ValueError("Task changed")
    elif action.op == "answer":
        await services.runtime.answer_questions(running, action.answers, action.sequence, source="remote")
    elif action.op in ("approve", "decline"):
        cards = approval_cards(ws, action.thread, running, summary)
        if not any(action.target == card["target"] and action.sequence == card["sequence"] for card in cards):
            raise ValueError("Approval changed")
        if action.op == "approve":
            if not session:
                raise ValueError("Verification required")
            if challenge := session.verify(device, action):
                return challenge
        await services.runtime.resume(
            action.target,
            "approve" if action.op == "approve" else "reject",
            expected_approval=action.sequence,
        )
    else:
        raise ValueError("Invalid action")
    return {"accepted": True}


async def dispatch(
    services,
    device: dict,
    request: dict[str, Any],
    media: Media | None = None,
    session: ControlSession | None = None,
) -> dict:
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
            "history": True,
        }
    if action.op == "notifications":
        if not device.get("all_chats"):
            raise ValueError("Unavailable")
        return notification_page(ws, action.revision)
    scope = checked(ws, device, tid)
    if action.op == "chat":
        if action.before and action.scope != scope_id(tid, scope):
            raise ValueError("Chat changed")
        result = await asyncio.to_thread(
            transcript,
            services,
            tid,
            scope,
            action.revision,
            device["control"],
            media if action.rich else None,
            action.before,
        )
        if checked(ws, device, tid) != scope or (media and action.rich and not device["control"]):
            raise ValueError("Chat changed")
        return result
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
        return await control_chat(services, device, action, scope, session)

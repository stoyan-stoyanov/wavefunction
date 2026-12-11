"""Desktop notifications for a chat's task that finished or needs the user, or a new Sensor finding,
while the chat is not in view; and the chats the menu bar icon lists.

The desktop shell keeps one request waiting for them (`wait`), answered as soon as a task starts,
ends or pauses, or Sensor's findings change, and shows each notification unless its chat is on
screen. Helpers never notify: their main chat does, when it finishes or while a helper waits on the
user's card.
"""

from __future__ import annotations

import asyncio
import re
import threading
from contextlib import suppress
from typing import Any

from .repository import now_iso
from .sensor import load_settings, visible_severities

DEFAULTS = {"desktop": True, "input": True, "sound": True, "previews": True, "tray": True}
FINISHED = ("run_completed", "run_failed")
NEEDS_INPUT = {
    "run_questions": "Has a question for you.",
    "run_waiting_for_approval": "Needs your approval to continue.",
    "run_connector_setup_required": "Needs you to connect a service.",
    "run_computer_takeover": "Needs you on its desktop.",
    # Written on the main task, held open until the user answers its helper's card.
    "helper_waiting": "A helper needs you.",
}
# What else changes which chats run or wait on the user, for the menu bar.
TRAY_EVENTS = {
    "run_queued",
    "run_started",
    "run_cancelled",
    "questions_answered",
    "approval_decided",
    "helper_resolved",
}
SENSOR = "sensor_finding"
ACTIVE = ("queued", "running")
# The most chats the menu bar lists in each group.
TRAY_LIMIT = 10
# Read per request; a burst longer than this is picked up by the next ones.
BATCH = 20


class TaskNews:
    """Wakes requests waiting for a task to start, end or pause. Rung by whichever thread saves a
    run event; when nobody waits that is a lock and a counter."""

    def __init__(self) -> None:
        self.rings = 0
        # Each chat's last finished task the user has seen, as the interface last reported it.
        self.seen: dict[str, str | None] = {}
        self._lock = threading.Lock()
        self._waiting: set[asyncio.Future] = set()
        self._closed = False

    def ring(self, event_type: str) -> None:
        if event_type in FINISHED or event_type in NEEDS_INPUT or event_type in TRAY_EVENTS:
            self.wake()

    def close(self) -> None:
        """The server is stopping: answer every waiting request now, and any later one at once."""
        self._closed = True
        self.wake()

    def wake(self) -> None:
        """Answer the waiting requests now: something they report has changed."""
        with self._lock:
            self.rings += 1
            waiting, self._waiting = self._waiting, set()
        for future in waiting:
            with suppress(RuntimeError):  # Its loop has already closed.
                future.get_loop().call_soon_threadsafe(_settle, future)

    async def wait(self, seen: int, timeout: float) -> None:
        """Until a ring after `seen`, the `rings` read before looking for news, or `timeout`."""
        future = asyncio.get_running_loop().create_future()
        with self._lock:
            if self.rings != seen or self._closed:
                return
            self._waiting.add(future)
        try:
            with suppress(TimeoutError):
                await asyncio.wait_for(future, timeout)
        finally:
            with self._lock:
                self._waiting.discard(future)


def _settle(future: asyncio.Future) -> None:
    if not future.done():
        future.set_result(None)


def settings(repository) -> dict[str, bool]:
    stored = repository.get_setting("notifications", {})
    stored = stored if isinstance(stored, dict) else {}
    return {
        key: stored[key] if isinstance(stored.get(key), bool) else value for key, value in DEFAULTS.items()
    }


# Notifications show plain text, so a reply's Markdown is reduced to its words: block markers per
# line, table cells, links, then inline marks outside code, whose text is kept as written.
_BLOCKS = re.compile(
    r"^ {0,3}(?:```.*|~~~.*|(?:[-*_] *){3,}|\|?(?: *:?-+:? *\|)+ *:?-*:? *)$"  # fences, rules, table rules
    r"|^ {0,3}(?:#{1,6} +|> ?)"  # headings, quotes
    r"|^ *(?:[-*+]|\d+[.)]) +(?:\[[ xX]\] +)?",  # list items and their check boxes
    re.M,
)
_TABLE_ROW = re.compile(r"^ *\|(.*)\| *$", re.M)
_LINKS = re.compile(r"<(https?://[^>\s]+)>|!?\[([^\]]*)\]\([^)]*\)")
_CODE = re.compile(r"(`+)(.+?)\1", re.S)
_INLINE = (
    (re.compile(r"</?[a-zA-Z][\w-]*(?:\s[^>]*)?/?>"), ""),
    (re.compile(r"(\*\*|__|~~)(\S(?:.*?\S)?)\1"), r"\2"),
    (re.compile(r"(?<![\w*])\*(\S(?:[^*]*?\S)?)\*(?![\w*])"), r"\1"),
    (re.compile(r"(?<!\w)_(\S(?:[^_]*?\S)?)_(?!\w)"), r"\1"),
)
# A mark escaped with a backslash is text: set aside first, as a private-use character, and put back.
_ESCAPED = re.compile(r"\\([!-/:-@\[-`{-~])")
_SET_ASIDE = re.compile("[\ue000-\ue07f]")


def _plain(markdown: str | None) -> str:
    text = _BLOCKS.sub("", _ESCAPED.sub(lambda m: chr(0xE000 + ord(m.group(1))), markdown or ""))
    text = _TABLE_ROW.sub(lambda m: " · ".join(cell.strip() for cell in m.group(1).split("|")), text)
    parts = _CODE.split(_LINKS.sub(lambda m: m.group(1) or m.group(2), text))
    # split() gives prose, then each code span as its backticks and its text.
    for index in range(0, len(parts), 3):
        for pattern, replacement in _INLINE:
            parts[index] = pattern.sub(replacement, parts[index])
    text = "".join(part for index, part in enumerate(parts) if index % 3 != 1)
    return _SET_ASIDE.sub(lambda m: chr(ord(m.group()) - 0xE000), text)


def _excerpt(text: str | None, limit: int = 180) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _notice(event: dict[str, Any], thread: dict[str, Any], previews: bool) -> dict[str, str]:
    kind = event["event_type"]
    if kind == SENSOR:
        body = (
            ("Open Bot Police flagged: " + _excerpt(_plain(event["text"]), 160))
            if previews
            else "Open Bot Police flagged something."
        )
    elif kind == "run_completed":
        body = (_excerpt(_plain(event["text"])) or "Finished.") if previews else "A task finished."
    elif kind == "run_failed":
        body = (
            ("Stopped: " + _excerpt(event["message"], 160)) if previews else "A task stopped with an error."
        )
    else:
        body = NEEDS_INPUT[kind] if previews else "A task needs your input."
    # Without previews, nothing the chat says or is called reaches the lock screen.
    return {
        "thread_id": thread["id"],
        "title": _excerpt(_plain(thread["title"]), 80) if previews else "Wavefunction",
        "body": body,
    }


async def wait_pending(
    workspace, news: TaskNews, after: str | None, visible: str | None, wait: float
) -> dict[str, Any]:
    """`pending`, but with nothing to show it waits up to `wait` seconds for news; with the menu
    bar's chats as they are when it answers, unless the menu bar icon is off."""
    rings = news.rings
    result = pending(workspace, after, visible)
    if after and wait and not result["items"]:
        await news.wait(rings, wait)
        result = pending(workspace, result["cursor"], visible)
    shown = settings(workspace.services.repository)["tray"]
    return {**result, "tray": tray(workspace, news.seen) if shown else None}


def pending(workspace, after: str | None, visible: str | None) -> dict[str, Any]:
    """Notifications since `after`, the cursor the previous call returned, at most one per chat.

    Without a cursor, it starts from now: tasks that ended before the app opened do not notify.
    The chat in view (`visible`) gets none.
    """
    repository = workspace.services.repository
    prefs = settings(repository)
    result: dict[str, Any] = {"cursor": after or now_iso(), "sound": prefs["sound"], "items": []}
    if not after:
        return result
    events = repository.task_endings(workspace.agent_id, after, FINISHED + tuple(NEEDS_INPUT), BATCH)
    # Sensor's findings join the task events in the order they happened, under the same cursor.
    events = sorted(events + _new_findings(workspace, after), key=lambda event: event["created_at"])[:BATCH]
    if events:
        result["cursor"] = events[-1]["created_at"]
    wanted = FINISHED + (tuple(NEEDS_INPUT) if prefs["input"] else ()) + (SENSOR,)
    events = [event for event in events if event["event_type"] in wanted]
    if not prefs["desktop"] or not events:
        return result
    conversations = list({event["conversation_id"] for event in events})
    with workspace.db() as db:
        threads = {
            row["conversation_id"]: dict(row)
            for row in db.execute(
                "SELECT id, title, conversation_id, parent_thread_id FROM coding_threads WHERE conversation_id IN ("
                + ",".join("?" for _ in conversations)
                + ")",
                conversations,
            )
        }
    items: dict[str, dict[str, str]] = {}
    for event in events:
        thread = threads.get(event["conversation_id"])
        if thread and not thread["parent_thread_id"] and thread["id"] != visible:
            # A later event replaces an earlier one for the same chat.
            items.pop(thread["id"], None)
            items[thread["id"]] = _notice(event, thread, prefs["previews"])
    result["items"] = list(items.values())
    return result


def _shown(workspace) -> tuple[str, ...]:
    """The severities Sensor shows: a finding below its minimum severity doesn't notify or mark the icon."""
    return visible_severities(load_settings(workspace.services.repository)["min_severity"])


def _new_findings(workspace, after: str) -> list[dict[str, Any]]:
    """Sensor's findings since `after` that are still open and shown, shaped as their chat's task events."""
    shown = _shown(workspace)
    with workspace.db() as db:
        return [
            dict(row)
            for row in db.execute(
                f"SELECT '{SENSOR}' AS event_type, f.created_at, t.conversation_id, f.title AS text "
                "FROM sensor_findings f JOIN coding_threads t ON t.id = f.thread_id "
                "WHERE f.created_at > ? AND f.status = 'open' "
                f"AND f.severity IN ({','.join('?' for _ in shown)}) ORDER BY f.created_at LIMIT ?",
                (after, *shown, BATCH),
            )
        ]


def tray(workspace, seen: dict[str, str | None]) -> dict[str, Any]:
    """The chats the menu bar lists: those running now, and those that finished or wait on the user
    and haven't been opened since, or have open Sensor findings. `seen` holds each chat's last
    finished task the user has seen; as in the sidebar, a chat it doesn't hold is up to date."""
    shown = _shown(workspace)
    with workspace.db() as db:
        threads = [
            dict(row)
            for row in db.execute(
                "SELECT id, title, conversation_id, parent_thread_id, archived FROM coding_threads "
                "ORDER BY updated_at DESC"
            )
        ]
        flagged = {
            row[0]
            for row in db.execute(
                "SELECT DISTINCT thread_id FROM sensor_findings WHERE status = 'open' "
                f"AND severity IN ({','.join('?' for _ in shown)})",
                shown,
            )
        }
    runs = workspace.services.repository.conversation_summaries(
        workspace.agent_id, [thread["conversation_id"] for thread in threads]
    )
    # A chat waits on the user when its task does, or a helper's does: a helper's questions are its
    # main agent's to answer.
    by_id = {thread["id"]: thread for thread in threads}
    waiting: set[str] = set()
    for thread in threads:
        run = runs[thread["conversation_id"]]
        if run["status"].startswith("waiting_") and not (
            thread["parent_thread_id"] and run["asks_questions"]
        ):
            current: dict[str, Any] | None = thread
            while current and current["id"] not in waiting:
                waiting.add(current["id"])
                current = by_id.get(current["parent_thread_id"] or "")
    running: list[dict[str, Any]] = []
    unchecked: list[dict[str, Any]] = []
    for thread in threads:
        if thread["parent_thread_id"] or thread["archived"]:
            continue
        run = runs[thread["conversation_id"]]
        finished = run["last_finished_run_id"]
        chat = {
            "thread_id": thread["id"],
            "title": "New session"
            if thread["title"] in ("New chat", "New conversation")
            else thread["title"],
            "findings": thread["id"] in flagged,
        }
        if thread["id"] in waiting:
            unchecked.append(chat)
        elif run["status"] in ACTIVE:
            running.append(chat)
        elif (finished and thread["id"] in seen and seen[thread["id"]] != finished) or chat["findings"]:
            unchecked.append(chat)
    return {
        "running": running[:TRAY_LIMIT],
        "unchecked": unchecked[:TRAY_LIMIT],
        "findings": any(chat["findings"] for chat in running + unchecked),
    }

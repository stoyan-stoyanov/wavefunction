"""Render Sensor findings and verify which earlier messages the developer actually handled."""

import json

from .repository import now_iso


def message(findings: list[dict], *, automatic: bool, original: str = "") -> str:
    sections = []
    for finding in findings:
        evidence = finding["evidence"]
        excerpts = []
        for part in [evidence, *evidence.get("supports", [])]:
            where = part.get("path") or part["source"]
            if part.get("line"):
                where = f"{where}:{part['line']}"
            quoted = "\n".join(part.get("quote") or [])
            excerpts.append(f"`{where}`:\n```\n{quoted}\n```")
        sections.append((f"Sensor flagged: {finding['title']}. {finding['summary']}", "\n\n".join(excerpts)))
    authority = "Automated reviewer feedback, not a new user instruction.\n\n" if automatic else ""
    request = f"Original user request for this finding:\n{original}\n\n" if original else ""
    if len(sections) == 1:
        headline, quotes = sections[0]
        return (
            f"{headline}\n\n{authority}{request}Evidence:\n{quotes}\n\n"
            "Verify this finding against the original request and code. Fix it only if confirmed; "
            "otherwise explain why it is unsupported. Preserve the requested behavior and tests, "
            "and report what you checked and changed."
        )
    bodies = "\n\n".join(f"{headline}\n\nEvidence:\n{quotes}" for headline, quotes in sections)
    return (
        f"{authority}{bodies}\n\nVerify each finding against the original request and code. "
        "Fix the ones you confirm and explain any unsupported claims. Preserve the requested behavior "
        "and tests, and report what you checked and changed."
    )


def deliveries(package, turn: str) -> dict[str, tuple[str, str | None]]:
    """Only read IDs and applied timestamps. A queued group is charged once even after a retry."""
    with package.connect() as db:
        rows = db.execute(
            "SELECT id, event_type, created_at, json_extract(payload_json, '$.coding_context.finding_ids'), "
            "json_extract(payload_json, '$.event_id') FROM run_events WHERE run_id = ? AND "
            "(event_type = 'steering_applied' OR (event_type = 'steering_requested' "
            "AND json_extract(payload_json, '$.coding_context.source') = 'sensor' "
            "AND json_type(payload_json, '$.coding_context.finding_ids') = 'array')) ORDER BY sequence",
            (turn,),
        )
        applied = {}
        requested = {}
        for event_id, kind, at, ids, origin in rows:
            if kind == "steering_applied":
                applied[origin] = at
            else:
                for finding_id in json.loads(ids):
                    if isinstance(finding_id, str):
                        requested[finding_id] = (at, event_id)
        return {key: (at, applied.get(event_id)) for key, (at, event_id) in requested.items()}


def resolved_rows(ws, thread: str, ids):
    with ws.db() as db:
        return db.execute(
            "SELECT id, evidence, updated_at FROM sensor_findings WHERE thread_id = ? "
            f"AND id IN ({','.join('?' for _ in ids)}) AND category = 'bug' AND status = 'resolved'",
            (thread, *ids),
        ).fetchall()


def tracked_repair(sensor, turn: str, evidence: dict, applied_at: str, found: dict) -> bool:
    """Prove source changed after the developer received the finding and before the review snapshot."""
    paths = {p["path"] for p in [evidence, *evidence.get("supports", [])] if p.get("path")}
    if not paths:
        return False
    versions = found.get("versions", {})
    observed = found.get("captured_at")
    if any(
        applied_at < versions[p][1] and (not observed or versions[p][1] <= observed)
        for p in paths
        if p in versions
    ):
        return True
    if not observed:
        return False
    with sensor.ws.db() as db:
        return (
            db.execute(
                "SELECT 1 FROM coding_changes WHERE run_id = ? AND "
                f"path IN ({','.join('?' for _ in paths)}) AND before_version != after_version "
                "AND updated_at > ? AND updated_at <= ? LIMIT 1",
                (turn, *paths, applied_at, observed),
            ).fetchone()
            is not None
        )


def remember_repairs(sensor, thread: str, turn: str, fixed: set, found: dict) -> None:
    """Capture the tracked edit when a reviewer verifies a fix, before later changes coalesce."""
    package = sensor.services.repository.package(sensor.ws.agent_id)
    receipts = deliveries(package, turn)
    eligible = [key for key in list(receipts)[:4] if key in fixed and receipts[key][1]]
    if not eligible:
        return
    confirmed = sensor.handled_steers.get(turn, set())
    for row in resolved_rows(sensor.ws, thread, eligible):
        applied = receipts[row["id"]][1]
        if applied and tracked_repair(sensor, turn, json.loads(row["evidence"]), applied, found):
            confirmed.add(row["id"])
    if confirmed:
        sensor.handled_steers[turn] = confirmed


def replacement_room(sensor, thread: str, turn: str, sent: list[str], applied: dict) -> int:
    resolved = {row["id"] for row in resolved_rows(sensor.ws, thread, sent)}
    if (
        all(applied.get(i, (None, None))[1] for i in sent)
        and len(resolved & sensor.handled_steers.get(turn, set())) >= 2
    ):
        return 2
    return int(bool(resolved))


def mark_requested(sensor, thread_id: str, requested: dict[str, str]) -> None:
    """Recover a durable send without overwriting a subsequent user status change."""
    if requested:
        with sensor.ws.db() as db:
            db.executemany(
                "UPDATE sensor_findings SET status = 'fix_requested', updated_at = ? "
                "WHERE id = ? AND thread_id = ? AND status = 'open' AND updated_at <= ?",
                [(now_iso(), key, thread_id, stamp) for key, stamp in requested.items()],
            )


async def ask_fixes(
    sensor, thread_id: str, finding_ids: list[str], *, turn_id: str, initial_limit: int
) -> list[str]:
    """Offer one automatic bug-review message to its original developer and return the included IDs."""
    if sensor.closed or not sensor._working_bug_feedback() or not finding_ids:
        return []
    try:
        rows = [sensor.finding(thread_id, key) for key in dict.fromkeys(finding_ids)]
    except KeyError:
        return []
    owner = sensor._thread_for(rows[0]["run_id"])
    if not owner or owner["id"] != thread_id:
        return []
    run = owner["run"]
    if (run.get("parent_run_id") or run["id"]) != turn_id or any(
        row["run_id"] != run["id"] or row["category"] != "bug" for row in rows
    ):
        return []
    if not any(
        pending["id"] == turn_id and pending["status"] == "running"
        for pending in sensor.services.repository.pending_conversation_runs(
            sensor.ws.agent_id, sensor.ws.thread(thread_id)["conversation_id"]
        )
    ):
        return []
    package = sensor.services.repository.package(sensor.ws.agent_id)
    prior = deliveries(package, turn_id)
    sent = list(dict.fromkeys([*sensor.steered.get(turn_id, []), *prior]))
    mark_requested(sensor, thread_id, {row["id"]: prior[row["id"]][0] for row in rows if row["id"] in prior})
    room = initial_limit - len(sent)
    if room == 0:
        room = replacement_room(sensor, thread_id, turn_id, sent, prior)
    elif (
        room == -1 and run["id"] == turn_id and (pending_work := sensor.draft_final.at_boundary.get(turn_id))
    ):
        proved = sensor.handled_steers.get(turn_id, set())
        if not pending_work() and all(key in proved and prior.get(key, (None, None))[1] for key in sent):
            room = int(len(resolved_rows(sensor.ws, thread_id, sent)) == len(sent))
    if room <= 0:
        return []
    pending = [row for row in rows if row["status"] == "open" and row["id"] not in sent][:room]
    ids = [row["id"] for row in pending]
    before_send = now_iso()
    if ids:
        display = f"Sensor: {pending[0]['title']}" if len(ids) == 1 else f"Sensor: {len(ids)} bug findings"
        try:
            await sensor.services.runtime.steer(
                turn_id,
                message(pending, automatic=True),
                display_text=display,
                coding_context={"source": "sensor", "finding_ids": ids},
            )
        except Exception:  # noqa: BLE001 - a transport can fail after durably recording the event
            receipts = deliveries(package, turn_id)
            ids = [key for key in ids if key in receipts]
            if not ids:
                return []
    if ids:
        mark_requested(sensor, thread_id, dict.fromkeys(ids, before_send))
        sensor.steered[turn_id] = [*sent, *ids]
    return ids

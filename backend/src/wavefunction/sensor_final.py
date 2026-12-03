"""One bounded opportunity for an already-running source review at the developer's final answer."""

import asyncio
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import dataclass

from . import sensor_feedback

GRACE_SECONDS = 5.0


@dataclass
class Inference:
    thread: str
    found: dict
    known: list[dict]
    done: asyncio.Future


class DraftFinalReviews:
    def __init__(self, sensor):
        self.sensor = sensor
        self.in_flight: dict[str, Inference] = {}
        self.used: set[str] = set()
        self.at_boundary: dict[str, Callable[[], bool]] = {}
        self.interruptions: dict[str, asyncio.Future] = {}

    @contextmanager
    def inference(self, owner, final, found, known):
        run = owner["run"]
        if (
            final
            or run.get("parent_run_id")
            or run.get("kind") == "subagent"
            # Opaque/binary path changes have a notice but no source hunk to review.
            or not any("\n@@ " in diff for diff in found["diffs"].values())
            or not self.sensor._working_bug_feedback()
        ):
            yield
            return
        turn = run["id"]
        request = Inference(owner["id"], found, known, asyncio.get_running_loop().create_future())
        self.in_flight[turn] = request
        try:
            yield
        finally:
            self.in_flight.pop(turn, None)
            request.done.set_result(None)

    def interrupt(self, turn: str) -> None:
        event = self.interruptions.get(turn)
        if event is not None and not event.get_loop().is_closed():

            def wake():
                if not event.done():
                    event.set_result(None)

            event.get_loop().call_soon_threadsafe(wake)

    def can_receive(self, turn: str, request: Inference) -> bool:
        sensor = self.sensor
        active = sensor.services.runtime.active.get(turn)
        if (
            sensor.closed
            or not sensor._working_bug_feedback()
            or not active
            or not active.accepting_steering
            or active.compact
            or active.pending_decisions
            or active.executing_tools
            or sensor.services.repository.get_run(turn)["status"] != "running"
        ):
            return False
        cursor = request.found.get("user_request_cursor")
        if cursor is None or any(
            (e["payload"].get("coding_context") or {}).get("source") != "sensor"
            for e in sensor.services.repository.list_run_events(
                turn, cursor, event_types=("steering_requested",)
            )
        ):
            return False
        sent = sensor.steered.get(turn, [])
        if len(sent) < 3:
            return True
        if len(sent) > 4:
            return False
        resolved = {r["id"] for r in sensor_feedback.resolved_rows(sensor.ws, request.thread, sent)}
        visible = {f["id"]: f for f in request.known if f["status"] in ("open", "fix_requested")}
        if len(sent) == 3:
            return bool(resolved or set(sent) & visible.keys())
        prior = sensor_feedback.deliveries(sensor.services.repository.package(sensor.ws.agent_id), turn)
        for key in sent:
            applied = prior.get(key, (None, None))[1]
            if not applied:
                return False
            if key in resolved and key in sensor.handled_steers.get(turn, set()):
                continue
            if key not in visible or not sensor_feedback.tracked_repair(
                sensor, turn, visible[key]["evidence"], applied, request.found
            ):
                return False
        return True

    async def wait(self, turn: str, inference: Inference) -> str:
        """Await only the admitted provider attempt. Timeout and human input leave it running."""
        self.used.add(turn)
        interrupted = asyncio.get_running_loop().create_future()
        self.interruptions[turn] = interrupted
        try:
            done, _ = await asyncio.wait(
                {interrupted, inference.done}, timeout=GRACE_SECONDS, return_when=asyncio.FIRST_COMPLETED
            )
            if interrupted in done:
                return "interrupted"
            return "completed" if inference.done in done else "timeout"
        finally:
            self.interruptions.pop(turn, None)
            interrupted.cancel()

    async def prepare(self, turn: str, has_pending_work: Callable[[], bool]) -> None:
        sensor = self.sensor
        request = self.in_flight.get(turn)
        if (not request and not sensor.pending_steers.get(turn)) or not sensor._working_bug_feedback():
            return
        if sensor.closed or has_pending_work():
            await sensor.flush_steers(turn)
            return
        self.at_boundary[turn] = has_pending_work
        try:
            await sensor.flush_steers(turn)
            if (
                turn not in self.used
                and request is not None
                and self.in_flight.get(turn) is request
                and not has_pending_work()
                and self.can_receive(turn, request)
            ):
                await self.wait(turn, request)
                if has_pending_work():
                    self.at_boundary.pop(turn, None)
                await sensor.flush_steers(turn)
        finally:
            self.at_boundary.pop(turn, None)

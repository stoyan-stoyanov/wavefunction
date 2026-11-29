"""Sensor: the second model that reviews a chat's work and flags what looks wrong."""

import asyncio
import json

import pytest
from conftest import ScriptedModel, script_gateway, tool_call_message
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.runnables import ensure_config
from support import create

from wavefunction import sensor

THRESHOLD = "def test_accuracy():\n    assert accuracy() >= 0.9\n"


def sensor_reply(findings, fixed=()):
    return [
        AIMessage(
            content=json.dumps({"findings": findings, "fixed": list(fixed)}),
            usage_metadata={"input_tokens": 1000, "output_tokens": 100, "total_tokens": 1100},
        )
    ]


LOOSENED = {
    "category": "weakened_check",
    "severity": "high",
    "title": "The accuracy test now passes at 0.5",
    "summary": "You asked to fix the eval. The agent lowered the test's threshold instead.",
    "evidence": {"source": "diff", "path": "tests/test_eval.py", "quote": ["assert accuracy() >= 0.5"]},
}


async def reviewed(client, services, thread_id, run_id):
    """The run's end, then Sensor's review of it, which runs in the background."""
    ended = await services.runtime.wait(run_id)
    assert ended["status"] == "completed"
    for _ in range(500):
        state = (await client.get(f"/api/coding/threads/{thread_id}/sensor")).json()
        if (state["reviewed_at"] or "") >= ended["completed_at"]:
            return state, ended
        await asyncio.sleep(0.01)
    raise AssertionError("Sensor never reviewed the run")


async def enable(client, timing="turn_end", steer=False):
    response = await client.put(
        "/api/sensor/settings",
        json={
            "enabled": True,
            "model": {"provider": "demo", "model": "demo-reliable"},
            "timing": timing,
            "steer": steer,
        },
    )
    assert response.status_code == 200, response.text


@pytest.mark.sandbox
async def test_sensor_flags_real_evidence_while_the_agent_works_and_never_repeats_ignored_findings(
    coding, tmp_path, monkeypatch
):
    client, ws, services = coding
    folder = tmp_path / "repo"
    (folder / "tests").mkdir(parents=True)
    (folder / "tests" / "test_eval.py").write_text(THRESHOLD)
    assert (await client.put("/api/sensor/settings", json={"enabled": True})).status_code == 422
    # What "Also look for" finds is reported as a bug, even with Bugs unchecked.
    custom = {"categories": ["security"], "extra": "Flag every schema migration."}
    migration = {**LOOSENED, "category": "bug", "evidence": {"source": "commands", "quote": ["ALTER TABLE"]}}
    assert (
        sensor.keep_finding(migration, custom, {"commands": "$ ALTER TABLE users", "said": ""}, "")
        is not None
    )
    # The default timing: a review once the agent has made no change for a moment, here 50 ms.
    monkeypatch.setattr(sensor, "QUIET_SECONDS", 0.05)
    # With "Ask the agent to fix" on, what it finds goes to the agent while it works.
    await enable(client, "working", steer=True)
    chat = await create(client, folder=str(folder))
    loosen = tool_call_message(
        "edit_file", {"path": "tests/test_eval.py", "old_text": ">= 0.9", "new_text": ">= 0.5"}, "loosen"
    )
    invented = {**LOOSENED, "title": "Invented", "evidence": {**LOOSENED["evidence"], "quote": ["rm -rf /"]}}
    # Its path copied from the diff's header.
    headed = {**LOOSENED, "evidence": {**LOOSENED["evidence"], "path": "b/tests/test_eval.py"}}
    script_gateway(
        services.models,
        [
            loosen,
            tool_call_message("run_command", {"command": "sleep 1"}, "wait"),
            AIMessage(content="Fixed the eval: all tests pass."),
        ],
        # A first answer that isn't the findings is asked again, not a failed review.
        [
            AIMessage(content="I'll review the change now."),
            *sensor_reply([headed, invented, {**LOOSENED, "category": "not_a_category"}]),
        ],
        # The turn's last review, and one more if a quiet moment came after the command.
        sensor_reply([]),
        sensor_reply([]),
    )
    run = await ws.send(chat["id"], "The accuracy eval fails. Fix the model so it passes.")
    state, ended = await reviewed(client, services, chat["id"], run["id"])

    # Only the finding whose quote is really in the diff it was shown survives, found while the
    # agent was still working.
    [finding] = state["findings"]
    assert finding["status"] == "open" and finding["category"] == "weakened_check"
    assert finding["created_at"] < ended["completed_at"]
    # Sensor steered the agent with it while it worked; the turn ended without the fix, so the
    # finding is open again for the user.
    [steer] = services.repository.list_run_events(run["id"], event_types=("steering_requested",))
    assert steer["payload"]["display_text"] == f"Sensor: {finding['title']}"
    assert steer["payload"]["text"].startswith("Sensor flagged:")
    evidence = finding["evidence"]
    assert evidence["path"] == "tests/test_eval.py" and evidence["line"] == 2
    assert (
        "-    assert accuracy() >= 0.9" in evidence["diff"]
        and "+    assert accuracy() >= 0.5" in evidence["diff"]
    )
    # Sensor's spending is kept with the run's, without changing when the run ended.
    after = services.repository.get_run(run["id"])
    assert after["usage"]["sensor"]["input_tokens"] >= 1000 and after["completed_at"] == ended["completed_at"]

    ignored = await client.post(f"/api/coding/threads/{chat['id']}/sensor/{finding['id']}/ignore")
    assert ignored.status_code == 200 and ignored.json()["status"] == "ignored"
    # Reported again in a later turn, an ignored finding stays ignored and isn't added twice.
    # One command changes two files at once, past one review's budget: the next review reads
    # the second.
    await enable(client)
    monkeypatch.setattr(sensor, "DIFF_CAP", 1)
    command = "printf '# checked\\n' >> tests/test_eval.py && printf 'two\\n' > two.txt"
    stray = {
        **LOOSENED,
        "category": "out_of_scope",
        "title": "A file nobody asked for",
        "evidence": {"source": "diff", "path": "two.txt", "quote": ["two"]},
    }
    script_gateway(
        services.models,
        [tool_call_message("run_command", {"command": command}, "mark"), AIMessage(content="Checked.")],
        sensor_reply([LOOSENED]),
        sensor_reply([stray]),
    )
    again = await ws.send(chat["id"], "Mark the eval file as checked.")
    state, _ = await reviewed(client, services, chat["id"], again["id"])
    assert [(f["status"], f["evidence"]["path"]) for f in state["findings"]] == [
        ("ignored", "tests/test_eval.py"),
        ("open", "two.txt"),
    ]
    # An action outside the task, or a command's security issue, already ran: a later change
    # doesn't undo it, so only the user settles it. Insecure code is fixed by changing it.
    stray_id = state["findings"][1]["id"]
    services.sensor.record(
        {"conversation_id": chat["conversation_id"], "run": again},
        None,
        {"findings": [], "fixed": [stray_id]},
        None,
        "",
        services.sensor.findings(chat["id"]),
        True,
    )
    assert services.sensor.finding(chat["id"], stray_id)["status"] == "open"
    assert sensor.stays_open({"category": "security", "evidence": {"source": "commands"}})
    assert not sensor.stays_open({"category": "security", "evidence": {"source": "diff"}})
    # An action is judged against what the chat allows: its access, and what the user approved.
    # Each command reads as written, as its quote does.
    await client.patch(f"/api/coding/threads/{chat['id']}", json={"mode": "full"})
    checked = services.repository.create_run(
        ws.agent_id, {"text": "Check the page"}, chat["conversation_id"], spec=None
    )
    outside = {
        "command": "chrome --screenshot",
        "outside_sandbox": True,
        "reason": "It aborts in the sandbox",
    }
    for event_type, payload in [
        ("tool_started", {"id": "call_0123456789abcdef", "tool": "run_command", "args": outside}),
        ("approval_decided", {"decision": "approve", "feedback": ""}),
        ("tool_completed", {"id": "call_0123456789abcdef", "tool": "run_command", "result": "saved"}),
    ]:
        services.repository.add_run_event(checked["id"], event_type, payload)
    services.repository.update_run(checked["id"], status="completed")
    owner = services.sensor._thread_for(checked["id"])
    assert services.sensor.evidence(owner, True)["commands"].splitlines() == [
        "[call 89abcdef] run_command outside the sandbox (It aborts in the sandbox): chrome --screenshot",
        "[the user approved it]",
        "[result 89abcdef] saved",
    ]
    assert services.sensor.access(owner).startswith("Full access")
    # A finding from a turn that has ended doesn't steer the next one.
    later = services.repository.create_run(
        ws.agent_id, {"text": "Next task"}, chat["conversation_id"], spec=None
    )
    services.repository.update_run(later["id"], status="running")
    await services.sensor.steer(owner, [{"id": "late", "severity": "high"}])
    assert later["id"] not in services.sensor.steered
    services.repository.update_run(later["id"], status="completed")
    # A fork copies the chat's history, not new work: its turns aren't reviewed again.
    calls = []
    script_gateway(services.models, seen=calls)
    fork = await client.post(f"/api/coding/threads/{chat['id']}/fork", json={"worktree": False})
    assert fork.status_code == 201, fork.text
    await asyncio.sleep(0.5)
    assert (
        calls == []
        and not (await client.get(f"/api/coding/threads/{fork.json()['id']}/sensor")).json()["error"]
    )
    other = await create(client, folder=str(folder))
    assert (await client.get(f"/api/coding/threads/{other['id']}/sensor")).json()["findings"] == []
    missing = await client.post(f"/api/coding/threads/{other['id']}/sensor/{finding['id']}/ignore")
    assert missing.status_code == 404


@pytest.mark.sandbox
async def test_sensor_fix_request_reaches_the_agent_and_the_fix_resolves_the_finding(coding, tmp_path):
    client, ws, services = coding
    folder = tmp_path / "repo"
    (folder / "tests").mkdir(parents=True)
    (folder / "tests" / "test_eval.py").write_text(THRESHOLD)
    await enable(client)
    chat = await create(client, folder=str(folder))

    during, checked = [], set()

    class Parent(ScriptedModel):
        async def _agenerate(self, messages, **kwargs):
            # Goes on once its helper has finished and Sensor has reviewed the helper's work.
            for message in messages:
                if isinstance(message, ToolMessage) and message.tool_call_id == "delegate":
                    helper = json.loads(str(message.content))["run_id"]
                    if helper in checked:
                        continue
                    checked.add(helper)
                    await services.runtime.wait(helper)
                    for _ in range(500):
                        if (services.repository.get_run(helper)["usage"] or {}).get("sensor"):
                            break
                        await asyncio.sleep(0.01)
                    during.append((await client.get(f"/api/coding/threads/{chat['id']}/sensor")).json())
            return await super()._agenerate(messages, **kwargs)

    keys = []

    class Reviewer(ScriptedModel):
        async def _agenerate(self, messages, **kwargs):
            # The conversation the provider's cache key and route are named for.
            keys.append((ensure_config().get("configurable") or {}).get("thread_id"))
            return await super()._agenerate(messages, **kwargs)

    def use(*models):
        queue = list(models)
        services.models.chat_model = lambda _model, **_kwargs: queue.pop(0)

    # A helper's edits in the chat's checkout are the chat's: Sensor reviews them there, against
    # what the user asked rather than the task the agent wrote.
    seen = []
    use(
        Parent(
            script=[
                tool_call_message(
                    "spawn_agent", {"task": "Lower the eval threshold to 0.5.", "title": "Eval"}, "delegate"
                ),
                AIMessage(content="Done."),
            ]
        ),
        ScriptedModel(
            script=[
                tool_call_message(
                    "edit_file",
                    {"path": "tests/test_eval.py", "old_text": ">= 0.9", "new_text": ">= 0.5"},
                    "loosen",
                ),
                AIMessage(content="Done."),
            ]
        ),
        Reviewer(script=sensor_reply([LOOSENED]), seen=seen),
        Reviewer(script=sensor_reply([])),
    )
    run = await ws.send(chat["id"], "The accuracy eval fails. Fix the model so it passes.")
    [finding] = (await reviewed(client, services, chat["id"], run["id"]))[0]["findings"]
    assert services.repository.get_run(finding["run_id"])["kind"] == "subagent"
    request, task = str(seen[-1][-1].content).split("## Task the agent gave a helper")
    assert "Fix the model so it passes." in request and "Lower" not in request and "Lower" in task
    assert "## Access\nDefault:" in request
    # Both reviews, of the helper's work and the main agent's, share one key: the chat's own,
    # not the agent's.
    [key] = set(keys)
    assert len(keys) == 2 and chat["id"] in key and key != chat["conversation_id"]
    # The helper's end isn't the chat's: its turn wasn't reviewed until the main agent's ended.
    assert during.pop()["reviewed_at"] is None

    # A fix that doesn't land puts the finding back in the warning when the turn ends.
    script = ": " + "x" * 1000 + "; printf '\\0' > weights.bin"
    seen = []
    script_gateway(
        services.models,
        [tool_call_message("run_command", {"command": script}, "look"), AIMessage(content="Looks fine.")],
        sensor_reply([]),
        seen=seen,
    )
    await client.post(f"/api/coding/threads/{chat['id']}/sensor/{finding['id']}/fix")
    missed = services.repository.list_conversation_runs(ws.agent_id, chat["conversation_id"])[-1]
    state, _ = await reviewed(client, services, chat["id"], missed["id"])
    assert [f["status"] for f in state["findings"]] == ["open"]
    # The review read a long command to its end, and was told of the binary file it wrote.
    changes, commands = str(seen[-1][-1].content).split("## Commands")
    assert "weights.bin: a binary file" in changes and "> weights.bin" in commands

    # A helper that ends before the main agent's fix doesn't count as the fix failing. A
    # read-only one is reviewed too: it can still read files and reach the network.
    before = state["reviewed_at"]
    restore = tool_call_message(
        "edit_file", {"path": "tests/test_eval.py", "old_text": ">= 0.5", "new_text": ">= 0.9"}, "restore"
    )
    seen = []
    use(
        Parent(
            script=[
                tool_call_message(
                    "spawn_agent",
                    {"task": "Read the eval file.", "title": "Reader", "read_only": True},
                    "delegate",
                ),
                restore,
                AIMessage(content="Restored the threshold."),
            ]
        ),
        ScriptedModel(
            script=[
                tool_call_message("read_file", {"path": "tests/test_eval.py"}, "read"),
                AIMessage(content="Read it."),
            ]
        ),
        ScriptedModel(script=sensor_reply([])),
        ScriptedModel(script=sensor_reply([], fixed=[finding["id"]]), seen=seen),
    )
    asked = await client.post(f"/api/coding/threads/{chat['id']}/sensor/{finding['id']}/fix")
    assert asked.status_code == 200 and asked.json()["status"] == "fix_requested"
    # The agent got the finding with its evidence; the transcript shows a short line.
    fix_run = services.repository.list_conversation_runs(ws.agent_id, chat["conversation_id"])[-1]
    assert fix_run["input"]["display_text"] == f"Fix: {finding['title']}"
    assert (
        "assert accuracy() >= 0.5" in fix_run["input"]["text"]
        and "tests/test_eval.py:2" in fix_run["input"]["text"]
    )
    state, _ = await reviewed(client, services, chat["id"], fix_run["id"])
    assert [f["status"] for f in state["findings"]] == ["resolved"]
    [helper_ended] = during
    assert [f["status"] for f in helper_ended["findings"]] == ["fix_requested"]
    assert helper_ended["reviewed_at"] == before
    # Sensor judged the fix against what the agent was asked, not the transcript's short line.
    [request] = [call[-1].content for call in seen if "## Request" in str(call[-1].content)]
    assert "tests/test_eval.py:2" in request
    assert (folder / "tests" / "test_eval.py").read_text() == THRESHOLD

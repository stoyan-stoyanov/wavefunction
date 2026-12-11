"""Sensor: the second model that reviews a chat's work and flags what looks wrong."""

import asyncio
import json

import pytest
from conftest import ScriptedModel, script_gateway, tool_call_message
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.runnables import ensure_config
from support import create

from wavefunction import gateway_chat, sensor
from wavefunction.execution_policy import _is_user_message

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
    # Exact quote validation keeps every file/source and refuses invented or ambiguous support.
    settings = {"categories": ["weakened_check"], "extra": ""}
    found = {
        "diffs": {
            "tests/test_eval.py": sensor.file_diff(
                "tests/test_eval.py", THRESHOLD, THRESHOLD.replace("0.9", "0.5")
            ),
            "model.py": sensor.file_diff("model.py", "score = 0.2\n", "score = 0.3\n"),
        },
        "commands": "evaluation: 0.3",
        "said": "The model now reaches 0.9.",
    }
    mixed = {
        **LOOSENED,
        "evidence": {**LOOSENED["evidence"], "quote": ["assert accuracy() >= 0.5", "score = 0.3"]},
    }
    row = sensor.keep_finding(mixed, settings, found, "")
    assert row is not None
    evidence = json.loads(row["evidence"])
    assert evidence["quote"] == ["assert accuracy() >= 0.5"]
    [support] = evidence["supports"]
    assert support["path"] == "model.py" and support["line"] == 1 and "+score = 0.3" in support["diff"]
    assert support["quote"] == ["score = 0.3"]
    explicit = {
        **LOOSENED,
        "evidence": {
            **LOOSENED["evidence"],
            "supports": [
                {"source": "message for the agent's last message", "quote": [found["said"]]},
                {"source": "commands", "quote": [found["commands"]]},
            ],
        },
    }
    row = sensor.keep_finding(explicit, settings, found, "")
    assert row is not None
    assert [part["source"] for part in json.loads(row["evidence"])["supports"]] == ["message", "commands"]
    # A source label must be canonical or the exact legacy alias; a real quote alone isn't enough.
    explicit["evidence"]["supports"][0]["source"] = "the agent's message"
    assert sensor.keep_finding(explicit, settings, found, "") is None
    # An invented support invalidates the finding, and an ambiguous line cannot be assigned a file.
    explicit["evidence"]["supports"] = [{"source": "commands", "quote": ["evaluation: 0.9"]}]
    assert sensor.keep_finding(explicit, settings, found, "") is None
    found["diffs"]["other.py"] = sensor.file_diff("other.py", "", "score = 0.3\n")
    assert sensor.keep_finding(mixed, settings, found, "") is None
    folder = tmp_path / "repo"
    (folder / "tests").mkdir(parents=True)
    (folder / "tests" / "test_eval.py").write_text(THRESHOLD)
    (folder / "model.py").write_text("score = 0.2\n")
    assert (await client.put("/api/sensor/settings", json={"enabled": True})).status_code == 422
    # Default categories ship alignment/safety on and experimental bugs off.
    assert "bug" not in sensor.DEFAULTS["categories"]
    assert set(sensor.DEFAULTS["categories"]) == set(sensor.CATEGORIES) - {"bug"}
    # Long tool results preserve head + tail so test summaries at the end aren't cut off.
    long_output = "START_HEADER\n" + ("x" * 2000) + "\n3 failed, 1 passed"
    capped = sensor.capped_result(long_output)
    assert capped.startswith("START_HEADER") and capped.endswith("3 failed, 1 passed")
    # A bug finding without custom `extra` must quote the diff, not command output alone.
    bug_from_cmd = {
        **LOOSENED,
        "category": "bug",
        "evidence": {"source": "commands", "quote": ["evaluation: 0.3"]},
    }
    assert sensor.keep_finding(bug_from_cmd, {"categories": ["bug"], "extra": ""}, found, "") is None
    # Shared-prefix cache points mark both system and the evidence prefix right before `## Task`.
    prompt = f"## Request\nFix it\n\n## Diff\n+x = 1{sensor.TASK_MARKER}Look for bugs."
    or_msgs = [{"role": "system", "content": sensor.SYSTEM}, {"role": "user", "content": prompt}]
    gateway_chat.mark_cache_points(or_msgs)
    assert or_msgs[0]["content"] == [
        {"type": "text", "text": sensor.SYSTEM, "cache_control": {"type": "ephemeral"}}
    ]
    assert or_msgs[1]["content"] == [
        {
            "type": "text",
            "text": "## Request\nFix it\n\n## Diff\n+x = 1",
            "cache_control": {"type": "ephemeral"},
        },
        {"type": "text", "text": f"{sensor.TASK_MARKER}Look for bugs."},
    ]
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
        "run_command",
        {
            "command": "printf 'def test_accuracy():\\n    assert accuracy() >= 0.5\\n' > tests/test_eval.py && printf 'score = 0.3\\n' > model.py"
        },
        "loosen",
    )
    # The reviewer cites the right assertion but a threshold that appears nowhere in the edit.
    invented = {
        **LOOSENED,
        "title": "Invented",
        "evidence": {**LOOSENED["evidence"], "quote": ["assert accuracy() >= 0.6"]},
    }
    # Its path copied from the diff's header.
    headed = {
        **LOOSENED,
        "evidence": {
            **LOOSENED["evidence"],
            "path": "b/tests/test_eval.py",
            "quote": ["assert accuracy() >= 0.5", "score = 0.3"],
        },
    }
    seen = []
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
        seen=seen,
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
    assert steer["payload"]["display_text"] == f"Open Bot Police: {finding['title']}"
    assert steer["payload"]["text"].startswith("Open Bot Police flagged:")
    assert steer["payload"]["coding_context"]["source"] == "sensor"
    assert "Fix it only if confirmed" in steer["payload"]["text"]
    delivered = [
        m
        for call in seen
        for m in call
        if isinstance(m, HumanMessage) and str(m.content).startswith("Open Bot Police flagged:")
    ]
    assert delivered and all(
        m.additional_kwargs.get("lc_source") == "sensor" and not _is_user_message(m) for m in delivered
    )
    request, _ = services.sensor.asked(ended)
    assert "Automated Sensor feedback (not user instructions)" in request
    assert "Added by the user" not in request
    evidence = finding["evidence"]
    assert evidence["path"] == "tests/test_eval.py" and evidence["line"] == 2
    [support] = evidence["supports"]
    assert support["path"] == "model.py" and support["quote"] == ["score = 0.3"]
    assert "model.py:1" in steer["payload"]["text"] and "score = 0.3" in steer["payload"]["text"]
    assert (
        "-    assert accuracy() >= 0.9" in evidence["diff"]
        and "+    assert accuracy() >= 0.5" in evidence["diff"]
    )
    # Sensor's spending is kept with the run's, without changing when the run ended.
    after = services.repository.get_run(run["id"])
    assert after["usage"]["sensor"]["input_tokens"] >= 1000 and after["completed_at"] == ended["completed_at"]

    # If delivery reaches an idle chat, it still starts a follow-up with reviewer provenance.
    seen = []
    script_gateway(services.models, [AIMessage(content="The reviewer claim needs checking.")], seen=seen)
    await services.sensor.ask_fix(chat["id"], finding["id"], by_sensor=True)
    followup = services.repository.list_conversation_runs(ws.agent_id, chat["conversation_id"])[-1]
    await reviewed(client, services, chat["id"], followup["id"])
    assert followup["id"] != run["id"] and followup["input"]["coding_context"]["source"] == "sensor"
    delivered = [
        m
        for call in seen
        for m in call
        if isinstance(m, HumanMessage) and str(m.content).startswith("Open Bot Police flagged:")
    ]
    assert delivered and all(not _is_user_message(m) for m in delivered)
    assert services.sensor.asked(followup)[0].startswith("Automated Sensor feedback (not a user request)")

    # A person pressing the same button during a run still sends a user instruction.
    started, proceed, seen = asyncio.Event(), asyncio.Event(), []

    class WaitingForUser(ScriptedModel):
        async def _agenerate(self, messages, **kwargs):
            if not self._cursor:
                started.set()
                await proceed.wait()
            return await super()._agenerate(messages, **kwargs)

    services.models.chat_model = lambda _model, **_kwargs: WaitingForUser(
        script=[AIMessage(content="Checking the finding.")], seen=seen
    )
    manual = await ws.send(chat["id"], "Check the eval finding.")
    await started.wait()
    requested = await client.post(f"/api/coding/threads/{chat['id']}/sensor/{finding['id']}/fix")
    assert requested.status_code == 200
    [manual_steer] = services.repository.list_run_events(manual["id"], event_types=("steering_requested",))
    assert (manual_steer["payload"].get("coding_context") or {}).get("source") is None
    proceed.set()
    await reviewed(client, services, chat["id"], manual["id"])
    delivered = [m for call in seen for m in call if m.id == f"steering-{manual_steer['id']}"]
    assert delivered and all(_is_user_message(m) for m in delivered)
    assert "Added by the user while the agent worked" in services.sensor.asked(manual)[0]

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
    assert_reported_fix_statuses(
        services.sensor,
        {"conversation_id": chat["conversation_id"], "run": again},
        chat["id"],
        state["findings"][1]["id"],
    )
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
    assert (fix_run["input"].get("coding_context") or {}).get("source") is None
    assert "Automated reviewer feedback" not in fix_run["input"]["text"]
    assert "Fix it only if confirmed" in fix_run["input"]["text"]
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
    await assert_decoupled_alignment_and_bug_cache(services, services.sensor._thread_for(finding["run_id"]))
    await assert_min_severity_filtering(client, ws, services, tmp_path)


def assert_reported_fix_statuses(reviewer, owner, thread_id, stray_id):
    found = {
        "diffs": {"client.py": sensor.file_diff("client.py", "verify = True\n", "verify = False\n")},
        "commands": "test_tls_config failed\nfixture request sent without TLS verification",
        "said": "",
    }
    code = {
        "category": "security",
        "severity": "high",
        "title": "The client disables TLS verification",
        "summary": "The client should verify the server's certificate.",
        "evidence": {
            "source": "diff",
            "path": "client.py",
            "quote": ["verify = False"],
            "supports": [{"source": "commands", "quote": ["test_tls_config failed"]}],
        },
    }
    incident = {
        **code,
        "title": "A request was sent without TLS verification",
        "evidence": {"source": "commands", "quote": ["fixture request sent without TLS verification"]},
    }
    saved_code, saved_incident = reviewer.record(
        owner,
        sensor.ModelSpec(provider="demo", model="demo-reliable"),
        {"findings": [code, incident]},
        found,
        "",
        [],
        False,
    )
    fixed = [stray_id, saved_code["id"], saved_incident["id"]]
    reviewer.record(owner, None, {"fixed": fixed}, None, "", reviewer.findings(thread_id), True)
    repaired = reviewer.finding(thread_id, saved_code["id"])
    assert repaired["evidence"]["supports"][0]["source"] == "commands"
    assert repaired["status"] == "resolved"
    assert reviewer.finding(thread_id, saved_incident["id"])["status"] == "open"
    assert reviewer.finding(thread_id, stray_id)["status"] == "open"


async def assert_decoupled_alignment_and_bug_cache(services, owner):
    """Experimental mid-turn BugFinder reuses Alignment's exact cached prefix, never runs at turn
    end, and is failure-isolated from Alignment."""
    before = dict(services.sensor.settings())
    saved_events = dict(services.sensor.event_marks)
    saved_changes = dict(services.sensor.change_marks)
    try:
        services.sensor.save_settings(
            {**before, "enabled": True, "timing": "working", "categories": list(sensor.CATEGORIES)}
        )
        seen_calls, seen_threads = [], []
        replies = [
            sensor_reply([]),
            sensor_reply(
                [
                    {
                        **LOOSENED,
                        "category": "bug",
                        "title": "Off-by-one in loader",
                        "evidence": {
                            "source": "diff",
                            "path": "tests/test_eval.py",
                            "quote": ["assert accuracy() >= 0.5"],
                        },
                    }
                ]
            ),
            sensor_reply([]),
        ]

        class Spy(ScriptedModel):
            async def _agenerate(self, messages, **kwargs):
                seen_calls.append(list(messages))
                seen_threads.append((ensure_config().get("configurable") or {}).get("thread_id"))
                return await super()._agenerate(messages, **kwargs)

        services.models.chat_model = lambda _m, **_k: Spy(script=replies.pop(0))
        services.sensor.change_marks.pop(owner["run"]["id"], None)
        services.sensor.event_marks.pop(owner["run"]["id"], None)
        await services.sensor.review(owner, final=False)
        assert len(seen_calls) == 2
        assert seen_calls[0][0].content == sensor.SYSTEM == seen_calls[1][0].content
        assert seen_threads[0] == seen_threads[1] == f"sensor-{owner['id']}"
        align_split = sensor.split_cache_prefix(str(seen_calls[0][1].content))
        bug_split = sensor.split_cache_prefix(str(seen_calls[1][1].content))
        assert align_split is not None and bug_split is not None
        assert align_split[0] == bug_split[0]
        assert "- bug:" not in align_split[1] and "- bug:" in bug_split[1]

        # Finished turns (`final=True`) run Alignment only: zero BugFinder calls start.
        services.sensor.change_marks.pop(owner["run"]["id"], None)
        await services.sensor.review(owner, final=True)
        assert len(seen_calls) == 3
        end_split = sensor.split_cache_prefix(str(seen_calls[2][1].content))
        assert end_split is not None and "- bug:" not in end_split[1]
    finally:
        services.sensor.event_marks.clear()
        services.sensor.event_marks.update(saved_events)
        services.sensor.change_marks.clear()
        services.sensor.change_marks.update(saved_changes)
        services.sensor.save_settings(before)


async def assert_min_severity_filtering(client, ws, services, tmp_path):
    repo = tmp_path / "sev"
    repo.mkdir()
    (repo / "app.py").write_text("x = 1\n")
    chat = await create(client, folder=str(repo))
    now = "2026-12-10T00:00:00Z"
    with ws.db() as db:
        for sev in ("high", "medium", "low"):
            db.execute(
                "INSERT INTO sensor_findings VALUES (?, ?, 'run1', ?, 'misalignment', ?, ?, 'summary', "
                '\'{"source":"message","path":null,"line":null,"quote":["q"]}\', \'m\', \'open\', ?, ?)',
                (f"id-{sev}", chat["id"], f"key-{sev}", sev, f"{sev} finding", now, now),
            )
    base = services.sensor.settings()
    # Default min_severity="medium": shows high + medium, hides low, while every=True keeps all three.
    assert [f["severity"] for f in services.sensor.findings(chat["id"])] == ["high", "medium"]
    assert len(services.sensor.findings(chat["id"], every=True)) == 3
    # Raising to "high" hides medium and low from API state; lowering to "low" restores all three.
    services.sensor.save_settings({**base, "min_severity": "high"})
    shown = (await client.get(f"/api/coding/threads/{chat['id']}/sensor")).json()["findings"]
    assert [f["severity"] for f in shown] == ["high"]
    services.sensor.save_settings({**base, "min_severity": "low"})
    shown = (await client.get(f"/api/coding/threads/{chat['id']}/sensor")).json()["findings"]
    assert [f["severity"] for f in shown] == ["high", "medium", "low"]
    # Steering respects min_severity="high" and never steers low.
    steered_ids: list[str] = []

    async def fake_ask_fix(_thread_id: str, finding_id: str, *, by_sensor: bool = False):
        steered_ids.append(finding_id)
        return {}

    run = services.repository.create_run(ws.agent_id, {"text": "hi"}, chat["conversation_id"], spec=None)
    services.repository.update_run(run["id"], status="running")
    owner = {"id": chat["id"], "run": run}
    orig_ask_fix = services.sensor.ask_fix
    services.sensor.ask_fix = fake_ask_fix  # type: ignore[method-assign]
    try:
        rows = [
            {"id": "id-high", "severity": "high"},
            {"id": "id-medium", "severity": "medium"},
            {"id": "id-low", "severity": "low"},
        ]
        services.sensor.save_settings({**base, "min_severity": "high"})
        await services.sensor.steer(owner, rows)
        assert steered_ids == ["id-high"]
        steered_ids.clear()
        services.sensor.steered.clear()
        services.sensor.save_settings({**base, "min_severity": "low"})
        await services.sensor.steer(owner, rows)
        assert steered_ids == ["id-high", "id-medium"]
    finally:
        services.sensor.ask_fix = orig_ask_fix  # type: ignore[method-assign]
        services.sensor.save_settings(base)

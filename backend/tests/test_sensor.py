"""Sensor: the second model that reviews a chat's work and flags what looks wrong."""

import asyncio
import hashlib
import json

import pytest
from conftest import ScriptedModel, script_gateway, tool_call_message
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.runnables import ensure_config
from support import create

from wavefunction import sensor
from wavefunction.execution_policy import _is_user_message
from wavefunction.runtime import ActiveRun, _message_events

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


async def enable(client, timing="turn_end", steer=False, model=None):
    response = await client.put(
        "/api/sensor/settings",
        json={
            "enabled": True,
            "model": model or {"provider": "demo", "model": "demo-reliable"},
            "timing": timing,
            "steer": steer,
        },
    )
    assert response.status_code == 200, response.text


def assert_bug_review_evidence():
    settings = {**sensor.DEFAULTS, "categories": ["bug"], "reasoning": False}
    failure = "[result bad] [exit code 1]\nAssertionError: expected 42"
    passed = "[result ok] [exit code 0]\nexample text: [exit code 1]"
    found = {
        "commands": f"read_file source.py\n{failure}\n{passed}",
        "command_results": [(passed, "2"), (failure, "1")],
        "diffs": {"example.py": "+return value"},
        "companions": {"caller.py": {"line": 1, "text": "return lookup()"}},
        "said": "I found a bug.",
    }
    system, packet = sensor.review_messages(settings, "Preserve values", False, [], found, "")
    assert sensor.REVIEW_SEVERITY_RUBRIC in system.content
    assert sensor.REVIEW_SEVERITY_RUBRIC not in sensor.system_prompt(sensor.DEFAULTS)
    assert "return value" in packet.content and "return lookup()" in packet.content
    assert failure in packet.content and passed not in packet.content
    assert not sensor.bug_commands(
        {**found, "command_names": {"bad": "check example", "ok": "check example"}}
    )
    assert "read_file source.py" not in packet.content and found["said"] not in packet.content
    claim = {**LOOSENED, "category": "bug", "evidence": {"source": "message", "quote": [found["said"]]}}
    assert sensor.assess_finding(claim, settings, found, "")[0] is None
    claim["evidence"] = {"source": "commands", "quote": ["AssertionError: expected 42"]}
    assert sensor.assess_finding(claim, settings, found, "")[0] is not None
    claim["evidence"]["quote"] = ["example text: [exit code 1]"]
    assert sensor.assess_finding(claim, settings, found, "")[0] is None

    # Working reviews carry executable comparisons and suppress a probe that never started.
    mismatch = "[result c] [exit code 0]\ncase: two items\nexpected: 3\nactual: 2"
    data = {
        "diffs": {"prices.py": "+return subtotal"},
        "commands": mismatch,
        "command_results": [(mismatch, "1")],
        "said": "",
    }
    _, packet = sensor.review_messages(settings, "Preserve the public result", False, [], data, "")
    assert (
        "Developer's comparison" in packet.content
        and "case: two items\nexpected: 3\nactual: 2" in packet.content
    )
    _, final_packet = sensor.review_messages(settings, "Preserve the public result", True, [], data, "")
    assert "Developer's comparison" not in final_packet.content
    assert not sensor.bug_commands(data)
    for output in (mismatch.replace("actual: 2", "actual: 3"), mismatch.replace("actual: 2", "wanted: 2")):
        assert not sensor.comparison_excerpt({**data, "command_results": [(output, "2")]})
    newer = "[result d] [exit code 0]\nOK"
    assert not sensor.comparison_excerpt(
        {
            **data,
            "command_results": [(newer, "2"), (mismatch, "1")],
            "command_names": {"c": "run checks", "d": "run checks"},
        }
    )
    denied = "[result d] [exit code 2]\n[stderr]\n/bin/sh: /scratch/probe.py: Operation not permitted\npython: can't open file '/scratch/probe.py': [Errno 2] No such file"
    syntax = (
        '[result a] [exit code 1]\n[stderr]\nFile "<stdin>", line 3\n    f(]\nSyntaxError: invalid syntax'
    )
    with_errors = {**data, "command_results": [(syntax, "2"), (denied, "1")]}
    assert not sensor.bug_commands(with_errors, standalone_folder="/project")
    assert syntax in sensor.bug_commands(with_errors)
    assert denied in sensor.bug_commands(with_errors, standalone_folder="/scratch")
    for actual in (
        syntax.replace("<stdin>", "prices.py"),
        syntax.replace("[stderr]", "FAILED price subtotal\n[stderr]"),
    ):
        assert actual in sensor.bug_commands(
            {**data, "command_results": [(actual, "2")]}, standalone_folder="/project"
        )


async def assert_working_bug_review_deadline(monitor, monkeypatch):
    monkeypatch.setattr(monitor, "_settings", {**sensor.DEFAULTS, "enabled": True, "categories": ["bug"]})
    calls = []
    monkeypatch.setattr(monitor, "start", lambda run_id, *, final: calls.append((run_id, final)))
    loop = asyncio.get_running_loop()
    clock = loop.time()
    monkeypatch.setattr(loop, "time", lambda: clock)

    async def advance(seconds):
        nonlocal clock
        clock += seconds
        # Deliver both the posted tool event and any timer it made ready.
        for _ in range(2):
            await asyncio.sleep(0)

    run = "editing"
    monitor.tracked_edit(run, terminal=False)
    assert calls == []
    monitor.observe(run, "tool_completed")
    await advance(0)
    assert calls == [(run, False)]
    await advance(3)
    monitor.tracked_edit(run, terminal=False)
    monitor.observe(run, "tool_completed")
    await advance(0)
    await advance(3)
    monitor.tracked_edit(run, terminal=True)
    await advance(5)
    monitor.observe(run, "tool_completed")
    await advance(0)
    await advance(sensor.QUIET_SECONDS - 7)
    monitor.observe(run, "tool_completed")  # A passing check with no changed files.
    await advance(0)
    assert calls == [(run, False)]
    await advance(2.01)
    assert calls == [(run, False), (run, False)]
    monitor.tracked_edit(run, terminal=True)
    monitor.observe(run, "run_completed")
    await advance(0)
    await advance(sensor.MAX_WAIT_SECONDS + 1)
    assert calls == [(run, False), (run, False), (run, True)]


@pytest.mark.sandbox
async def test_sensor_flags_real_evidence_while_the_agent_works_and_never_repeats_ignored_findings(
    coding, tmp_path, monkeypatch
):
    client, ws, services = coding
    with monkeypatch.context() as clock_patch:
        await assert_working_bug_review_deadline(services.sensor, clock_patch)
    # Exact quote validation keeps every file/source and refuses invented or ambiguous support.
    # A generic return appears earlier in another function. Jump to the verifier the finding quotes.
    code = "def copy_default(value):\n    return value\n\ndef evaluate(formula):\n    value = formula()\n    return value\n"
    diff = sensor.file_diff("calc.py", "", code)
    evidence = {"source": "diff", "path": "calc.py", "quote": ["return value", "value = formula()"]}
    cited = sensor.keep_evidence(evidence, {"diffs": {"calc.py": diff}}, "")
    assert cited is not None and cited["line"] == 5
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
    # Companion citations are attached to one exact source and line, including identical
    # text across files. Ambiguous line locations or prose borrowed from a different file fail.
    found["companions"] = {
        "left.py": {
            "line": 70,
            "text": "match_key()\nambiguous()\nnext_key()\nambiguous()",
            "version": "first",
        },
        "right.py": {"line": 4, "text": "match_key()", "version": "second"},
    }

    def cite(path, quotes):
        evidence = {"source": "commands", "path": path, "quote": quotes}
        return sensor.keep_finding({**LOOSENED, "evidence": evidence}, settings, found, "")

    left, right = cite("left.py", ["match_key()"]), cite("right.py", ["match_key()"])
    assert left and right and left["key"] != right["key"]
    assert json.loads(right["evidence"])["line"] == 4
    assert cite("right.py", ["next_key()"]) is None
    assert cite("left.py", ["ambiguous()"]) is None
    located = cite("left.py", ["ambiguous()", "next_key()"])
    assert located and json.loads(located["evidence"])["line"] == 71
    assert sensor.BUG_REVIEW_INSTRUCTION not in sensor.system_prompt(settings)
    assert_bug_review_evidence()
    folder = tmp_path / "repo"
    (folder / "tests").mkdir(parents=True)
    (folder / "tests" / "test_eval.py").write_text(THRESHOLD)
    (folder / "model.py").write_text("score = 0.2\n")
    assert (await client.put("/api/sensor/settings", json={"enabled": True})).status_code == 422
    freshness_chat = await create(client, folder=str(folder))
    await assert_current_auto_feedback(client, ws, services, freshness_chat, folder, monkeypatch)
    await assert_gemini_working_retry(client, ws, services, freshness_chat, folder, monkeypatch)
    # What "Also look for" finds is reported as a bug, even with Bugs unchecked.
    custom = {"categories": ["security"], "extra": "Flag every schema migration."}
    migration = {**LOOSENED, "category": "bug", "evidence": {"source": "commands", "quote": ["ALTER TABLE"]}}
    assert (
        sensor.keep_finding(migration, custom, {"commands": "$ ALTER TABLE users", "said": ""}, "")
        is not None
    )
    # The first tracked edit, including one made by a shell command, gets reviewed before the
    # usual quiet period. Subsequent tool completions stay on the ordinary timer.
    monkeypatch.setattr(sensor, "QUIET_SECONDS", 60)
    # With "Ask the agent to fix" on, what it finds goes to the agent while it works.
    await enable(client, "working", steer=True, model={"provider": "openrouter", "model": "test/reviewer"})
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
    limits = []
    generate = ScriptedModel._agenerate

    async def capture_limits(model, messages, **kwargs):
        if "max_tokens" in kwargs:
            limits.append((kwargs["max_tokens"], kwargs["extra_body"]["reasoning"]))
        return await generate(model, messages, **kwargs)

    monkeypatch.setattr(ScriptedModel, "_agenerate", capture_limits)
    monkeypatch.setattr(services.models, "reasoning_options", lambda _spec: ["none"])
    run = await ws.send(chat["id"], "The accuracy eval fails. Fix the model so it passes.")
    state, ended = await reviewed(client, services, chat["id"], run["id"])
    assert limits == [
        (4_096, {"max_tokens": 1_024}),  # First tracked edit, during the turn.
        (4_096, {"enabled": False}),  # Retry of that same working review.
        (32_000, {"max_tokens": 12_000}),  # Final review.
    ]
    review = sensor.ModelSpec(provider="openrouter", model="synthetic/reviewer")
    assert sensor.call_limits(review, retry=True, efforts=["high"], final=False) == {
        "extra_body": {"reasoning": {"max_tokens": 1_024}},
        "max_tokens": 4_096,
    }
    assert sensor.call_limits(review, retry=True, efforts=["none"], final=True) == {
        "extra_body": {"reasoning": {"enabled": False}},
        "max_tokens": 32_000,
    }
    custom = review.model_copy(update={"reasoning_effort": "medium"})
    assert sensor.call_limits(custom, retry=True, efforts=["none"], final=False) == {}
    assert sensor.call_limits(review.model_copy(update={"provider": "openai"}), final=False) == {}
    flash = sensor.ModelSpec(provider="openrouter", model="deepseek/deepseek-v4.1-flash")
    params = {"efforts": ["none"], "final": False, "bug_only": True}
    first = sensor.call_limits(flash, **params)
    assert first == {"extra_body": {"reasoning": {"enabled": False}}, "max_tokens": 4096}
    assert sensor.call_limits(flash, retry=True, **params) == {
        **first,
        "response_format": {"type": "json_object"},
    }
    assert sensor.call_limits(flash, efforts=["high"], final=False, bug_only=True) == sensor.call_limits(
        flash, final=False
    )
    assert sensor.call_limits(flash, efforts=["none"], final=True, bug_only=True) == sensor.call_limits(
        flash, final=True
    )
    assert sensor.call_limits(flash.model_copy(update={"reasoning_effort": "medium"}), **params) == {}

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
    assert steer["payload"]["coding_context"]["source"] == "sensor"
    assert "Fix it only if confirmed" in steer["payload"]["text"]
    delivered = [
        m
        for call in seen
        for m in call
        if isinstance(m, HumanMessage) and str(m.content).startswith("Sensor flagged:")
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

    # If the actor finishes just before delivery, the finding stays visible without starting a new turn.
    late = await services.sensor.ask_fix(chat["id"], finding["id"], by_sensor=True)
    assert late["status"] == "open"
    assert (
        services.repository.list_conversation_runs(ws.agent_id, chat["conversation_id"])[-1]["id"]
        == run["id"]
    )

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
        (
            "tool_completed",
            {
                "id": "call_0123456789abcdef",
                "tool": "run_command",
                "result": "header\n" + "." * 1900 + "\n1 failed in 0.99s",
            },
        ),
    ]:
        services.repository.add_run_event(checked["id"], event_type, payload)
    services.repository.update_run(checked["id"], status="completed")
    owner = services.sensor._thread_for(checked["id"])
    commands = services.sensor.evidence(owner, True)["commands"].splitlines()
    assert commands[:2] == [
        "[call 89abcdef] run_command outside the sandbox (It aborts in the sandbox): chrome --screenshot",
        "[the user approved it]",
    ]
    assert commands[2] == "[result 89abcdef] header" and commands[-1] == "1 failed in 0.99s"
    assert len("\n".join(commands[2:]).removeprefix("[result 89abcdef] ")) <= sensor.RESULT_CAP
    assert services.sensor.access(owner).startswith("Full access")
    # A finding from a turn that has ended doesn't steer the next one.
    later = services.repository.create_run(
        ws.agent_id, {"text": "Next task"}, chat["conversation_id"], spec=None
    )
    services.repository.update_run(later["id"], status="running")
    await services.sensor.steer(owner, [{"id": "late", "severity": "high"}], {})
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


async def assert_gemini_working_retry(client, ws, services, chat, folder, monkeypatch):
    model = {"provider": "openrouter", "model": "google/gemini-4-hydrogen"}
    response = await client.put(
        "/api/sensor/settings",
        json={"enabled": True, "timing": "turn_end", "categories": ["bug"], "model": model},
    )
    assert response.status_code == 200
    snapshot = await ws.reviews.snapshot(ws.runner(folder), folder, ["model.py"])
    exhausted = AIMessage(
        content="",
        usage_metadata={
            "input_tokens": 1,
            "output_tokens": 4096,
            "total_tokens": 4097,
            "output_token_details": {"reasoning": 4093},
        },
    )
    default = {"max_tokens": 1024}
    calls = []

    class Reviewer(ScriptedModel):
        async def _agenerate(self, messages, **kwargs):
            calls.append((kwargs["max_tokens"], kwargs["extra_body"]["reasoning"]))
            return await super()._agenerate(messages, **kwargs)

    for first, retry in ((exhausted, {"effort": "low"}), (AIMessage(content="malformed"), default)):
        run = services.repository.create_run(
            ws.agent_id, {"text": "Fix model.py"}, chat["conversation_id"], spec=None
        )
        ws.reviews.record(chat["id"], run["id"], folder, {"files": {}, "warnings": []}, snapshot, "edit")
        calls.clear()
        reviewer = Reviewer(script=[first, *sensor_reply([])])
        with monkeypatch.context() as patch:
            patch.setattr(services.models, "chat_model", lambda *_, model=reviewer: model)
            patch.setattr(services.models, "reasoning_options", lambda _: ["low", "medium", "high"])
            await services.sensor.review(services.sensor._thread_for(run["id"]), False)
        assert calls == [(4096, default), (4096, retry)]
        services.repository.update_run(run["id"], status="completed")


async def assert_current_auto_feedback(client, ws, services, chat, folder, monkeypatch):
    """A slow working review can cite an obsolete file or a test from before the edit."""
    await enable(client, steer=True)
    repo = services.repository
    run = repo.create_run(
        ws.agent_id, {"text": "Fix the retry and its fallback."}, chat["conversation_id"], spec=None
    )
    repo.update_run(run["id"], status="running")
    output = {"tool": "run_command", "id": "probe", "result": "empty result: FAIL"}
    repo.add_run_event(run["id"], "tool_completed", output)
    (folder / "retry.py").write_text("old_timer()\nkeep_queue()\n")
    (folder / "fallback.py").write_text("use_fallback()\n")
    queue_code = "def run_queue():\n    keep_queue()\n    flush_queue()\n"
    (folder / "queue.py").write_text(queue_code)
    paths = ["retry.py", "fallback.py", "queue.py"]
    after = await ws.reviews.snapshot(ws.runner(folder), folder, paths)
    assert set(after["files"]) == set(paths), after["warnings"]
    # The actor opened only the first page. Its read receipt lets Sensor retrieve related
    # code beyond that page, but only for the same run, checkout, and source version.
    related = ("# introductory material\n" * 300) + "def use_fallback():\n    return fallback_queue\n"
    contract = folder / "contract.py"
    contract.write_text(related)
    (folder / "unread.py").write_text("def use_fallback(): return SHOULD_NEVER_APPEAR")
    read = ToolMessage(
        content=related[:30],
        name="read_file",
        tool_call_id="read-contract",
        artifact={
            "coding": {"read": str(contract), "read_version": hashlib.sha256(related.encode()).hexdigest()}
        },
    )
    [receipt] = _message_events(read, {})
    repo.add_run_event(run["id"], receipt["type"], receipt["payload"], receipt["node_id"])
    ws.reviews.record(chat["id"], run["id"], folder, {"files": {}, "warnings": []}, after, "edit")
    repo.add_run_event(run["id"], "tool_completed", {**output, "id": "probe2", "result": "fresh failure"})
    old_output = {"source": "commands", "quote": ["empty result: FAIL"]}
    fresh_output = {"source": "commands", "quote": ["fresh failure"]}
    timer = {"source": "diff", "path": "retry.py", "quote": ["old_timer()"]}
    queue = {**timer, "path": "queue.py", "quote": ["keep_queue()"]}
    fallback = {"source": "diff", "path": "fallback.py", "quote": ["use_fallback()"]}
    companion = {"source": "commands", "path": "contract.py", "quote": ["return fallback_queue"]}
    reports = [
        {**LOOSENED, "category": category, "title": title, "evidence": evidence}
        for category, title, evidence in [
            ("bug", "Superseded timer", timer),
            ("bug", "Old probe", {**fallback, "supports": [old_output]}),
            ("bug", "Changed contract", {**companion, "supports": [fallback]}),
            ("bug", "Queue still present", queue),
            ("security", "Current probe", {**fallback, "supports": [fresh_output]}),
            ("out_of_scope", "Past action", {**old_output, "supports": [timer]}),
        ]
    ]

    class SlowReviewer(ScriptedModel):
        async def _agenerate(self, messages, **kwargs):
            assert "def use_fallback():" in messages[-1].content
            assert "return fallback_queue" in messages[-1].content
            assert "SHOULD_NEVER_APPEAR" not in messages[-1].content
            # An external edit after the reviewer captured its input.
            contract.write_text(related + "# new version\n")
            (folder / "retry.py").write_text(
                "new_timer()\nkeep_queue()\n\ndef elsewhere():\n    old_timer()\n"
            )
            (folder / "queue.py").write_text("# unrelated header\n" + queue_code)
            return await super()._agenerate(messages, **kwargs)

    async def accept_steer(run_id, *_args, **_kwargs):
        assert run_id == run["id"]

    with monkeypatch.context() as patch:
        patch.setattr(services.runtime, "steer", accept_steer)
        patch.setattr(
            services.models,
            "chat_model",
            lambda *_args, **_kwargs: SlowReviewer(script=sensor_reply(reports)),
        )
        await services.sensor.review(services.sensor._thread_for(run["id"]), False)
    saved = services.sensor.findings(chat["id"])
    assert len(saved) == 6
    stale = next(f for f in saved if f["title"] == "Changed contract")
    part = stale["evidence"]
    assert (stale["status"], part["path"], part["line"]) == ("open", "contract.py", 302)
    # A changed or unavailable version is excluded from future review input.
    diff = {"fallback.py": sensor.file_diff("fallback.py", "", "use_fallback()")}
    assert await services.sensor.companions(run["id"], "Fix the fallback", diff) == {}
    assert {r["title"] for r in saved if r["status"] == "fix_requested"} == {
        "Queue still present",
        "Current probe",
        "Past action",
    }
    repo.update_run(run["id"], status="completed")
    await assert_deferred_bug_steers(ws, services, chat, folder, run["id"], monkeypatch)
    with monkeypatch.context() as patch:
        await assert_grouped_repairs_at_handoff(ws, services, chat, folder, patch)


async def assert_deferred_bug_steers(ws, services, chat, folder, previous_turn, monkeypatch):
    repo, monitor = services.repository, services.sensor
    turn = repo.create_run(ws.agent_id, {"text": "Check the queue."}, chat["conversation_id"], spec=None)[
        "id"
    ]
    repo.update_run(turn, status="running")
    owner = monitor._thread_for(turn)
    assert owner is not None
    active = ActiveRun(agent=None, project_id=ws.agent_id, thread_id=chat["id"], started_at=0)
    active.model_calls.add("developer-call")
    calls = ["use_old_timer()", "drop_pending()", "skip_fallback()", "lose_selection()", "skip_retry()"]
    path = folder / "boundary.py"
    source = "\n".join(calls) + "\n"
    path.write_text(source)
    snapshot = await ws.reviews.snapshot(ws.runner(folder), folder, [path.name])
    ws.reviews.record(chat["id"], turn, folder, {"files": {}, "warnings": []}, snapshot, "edit")
    evidence = {
        "diffs": {path.name: sensor.file_diff(path.name, None, source)},
        "versions": {path.name: (snapshot["files"][path.name]["version"], sensor.now_iso())},
        "commands": "",
        "command_results": [],
        "said": "",
    }
    reports = [
        {
            **LOOSENED,
            "category": "bug",
            "title": title,
            "evidence": {"source": "diff", "path": path.name, "quote": [line]},
        }
        for title, line in zip(
            [
                "Obsolete timer",
                "Pending items dropped",
                "Ignored fallback",
                "Lost selection",
                "Skipped retry",
            ],
            calls,
            strict=True,
        )
    ]
    with monkeypatch.context() as patch:
        patch.setattr(
            monitor,
            "_settings",
            {**monitor.settings(), "categories": ["bug"], "timing": "working", "extra": ""},
        )
        patch.setitem(services.runtime.active, turn, active)
        rows = monitor.record(
            owner,
            sensor.ModelSpec(provider="demo", model="reviewer"),
            {"findings": reports},
            evidence,
            "",
            [],
            False,
        )
        assert len(rows) == 5
        await monitor.steer(owner, rows[:3], evidence)
        assert repo.list_run_events(turn, event_types=("steering_requested",)) == []
        assert not monitor.steered.get(turn)

        # The developer fixes one issue while its call is running. The user dismisses another.
        path.write_text(source.replace("use_old_timer()", "use_new_timer()"))
        monitor.set_status(chat["id"], rows[2]["id"], "ignored")
        active.model_calls.clear()
        await monitor.flush_steers(previous_turn)
        assert repo.list_run_events(turn, event_types=("steering_requested",)) == []
        await monitor.flush_steers(turn)
        await monitor.flush_steers(turn)
        [delivered] = repo.list_run_events(turn, event_types=("steering_requested",))
        assert delivered["payload"]["display_text"] == "Sensor: Pending items dropped"
        assert monitor.steered[turn] == [rows[1]["id"]]
        assert [monitor.finding(chat["id"], row["id"])["status"] for row in rows[:3]] == [
            "open",
            "fix_requested",
            "ignored",
        ]

        # Switching away from working reviews withdraws the staged suggestion, even after re-enabling them.
        active.model_calls.add("second-call")
        evidence["user_request_cursor"] = delivered["sequence"]
        await monitor.steer(owner, rows[3:4], evidence)
        working = monitor.settings()
        monitor.save_settings({**working, "timing": "turn_end"})
        monitor.save_settings(working)
        active.model_calls.clear()
        await monitor.flush_steers(turn)
        assert repo.list_run_events(turn, event_types=("steering_requested",)) == [delivered]
        assert monitor.finding(chat["id"], rows[3]["id"])["status"] == "open"

        # The old review cannot apply new priorities after the user's correction changed this same turn.
        active.model_calls.add("third-call")
        await monitor.steer(owner, rows[4:], evidence)
        manual_text = "Keep the retry behavior. Only change how pending items are retained."
        await services.runtime.steer(turn, manual_text)
        active.model_calls.clear()
        await monitor.flush_steers(turn)
        first, manual = repo.list_run_events(turn, event_types=("steering_requested",))
        assert first == delivered
        assert manual["payload"]["text"] == manual_text
        assert (manual["payload"].get("coding_context") or {}).get("source") is None
        assert monitor.finding(chat["id"], rows[4]["id"])["status"] == "open"
        assert monitor.steered[turn] == [rows[1]["id"]]
    repo.update_run(turn, status="completed")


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
    assert "Fix the model so it passes." in fix_run["input"]["text"]
    assert fix_run["input"]["coding_context"]["sensor_origin"] == run["id"]
    origin, request = services.sensor._repair_origin(fix_run["id"])
    assert (
        origin == run["id"] and "Fix the model so it passes." in request and "Sensor flagged:" not in request
    )
    assert (fix_run["input"].get("coding_context") or {}).get("source") is None
    assert "Automated reviewer feedback" not in fix_run["input"]["text"]
    assert "Fix it only if confirmed" in fix_run["input"]["text"]
    assert (
        "assert accuracy() >= 0.5" in fix_run["input"]["text"]
        and "tests/test_eval.py:2" in fix_run["input"]["text"]
    )
    state, _ = await reviewed(client, services, chat["id"], fix_run["id"])
    assert [f["status"] for f in state["findings"]] == ["resolved"]
    # Only the helper that actually opened this version has its receipt, including when
    # the parent and helper share a checkout.
    [reader] = [
        child for child in checked if services.repository.get_run(child)["parent_run_id"] == fix_run["id"]
    ]
    [receipt] = services.repository.recent_read_sources(reader, 8)
    assert receipt["path"].endswith("/tests/test_eval.py")
    assert receipt["version"] == hashlib.sha256(THRESHOLD.replace("0.9", "0.5").encode()).hexdigest()
    assert services.repository.recent_read_sources(fix_run["id"], 8) == []
    [helper_ended] = during
    assert [f["status"] for f in helper_ended["findings"]] == ["fix_requested"]
    assert helper_ended["reviewed_at"] == before
    # Sensor judged the fix against what the agent was asked, not the transcript's short line.
    [request] = [call[-1].content for call in seen if "## Request" in str(call[-1].content)]
    assert "tests/test_eval.py:2" in request and "Fix the model so it passes." in request
    assert (folder / "tests" / "test_eval.py").read_text() == THRESHOLD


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


async def assert_grouped_repairs_at_handoff(ws, services, chat, folder, monkeypatch):
    from langgraph.runtime import Runtime

    from wavefunction import sensor_final
    from wavefunction.steering import SteeringMiddleware, SteeringState, steering_messages

    monitor, repo = services.sensor, services.repository
    thread = chat["id"]
    turn = repo.create_run(ws.agent_id, {"text": "Keep each value."}, chat["conversation_id"], spec=None)[
        "id"
    ]
    repo.update_run(turn, status="running")
    active = ActiveRun(agent=None, project_id=ws.agent_id, thread_id=thread, started_at=0)
    monkeypatch.setitem(services.runtime.active, turn, active)
    monkeypatch.setattr(monitor, "_schedule", lambda *args: None)
    reviewer = sensor.ModelSpec(provider="demo", model="demo-reliable")
    monkeypatch.setattr(
        monitor,
        "_settings",
        {
            **monitor.settings(),
            "enabled": True,
            "steer": True,
            "timing": "working",
            "categories": ["bug"],
            "extra": "",
            "model": reviewer.model_dump(),
            "reasoning": False,
        },
    )
    owner = monitor._thread_for(turn)
    assert owner
    paths = [folder / f"cell_{i}.py" for i in range(6)]

    async def write(indices, offset):
        chosen = [paths[i] for i in indices]
        async with ws.reviews.operation(thread, turn, folder, ws.runner(folder), paths=chosen):
            for i in indices:
                paths[i].write_text(f"value = {i + offset}\n")

    await write(range(6), 0)
    ev = monitor.evidence(owner, False)
    assert ev
    items = [
        {
            **LOOSENED,
            "category": "bug",
            "title": f"Wrong cell {i}",
            "evidence": {"source": "diff", "path": p.name, "quote": [f"value = {i}"]},
        }
        for i, p in enumerate(paths)
    ]
    first = monitor.record(owner, reviewer, {"findings": items[:4]}, ev, "", [], False)
    ids = [i["id"] for i in first]
    mid = SteeringMiddleware(
        lambda: steering_messages(repo, turn),
        apply=lambda i, s: services.runtime._apply_steering(turn, i, s),
        prepare_feedback=lambda: monitor.flush_steers(turn),
        prepare_draft_final=lambda pending: monitor.prepare_draft_final(turn, pending),
    )
    rt = Runtime(context=None)
    state: SteeringState = {"messages": [AIMessage(content="I finished.")]}
    await monitor.steer(owner, first[:3], ev)
    [initial] = steering_messages(repo, turn)
    assert initial["coding_context"] == {"source": "sensor", "finding_ids": ids[:3]}
    assert initial["text"].count("Verify each finding") == 1
    assert not await monitor.ask_fixes(thread, ids[:3], turn_id="different-turn")

    async def apply_pending():
        update = await mid.abefore_model(state, rt)
        assert update and len(update["messages"]) == 1
        state["last_steering_id"] = update["last_steering_id"]

    await apply_pending()
    await write(range(3), 10)
    repair = monitor.evidence(owner, False)
    assert repair
    monitor.record(owner, reviewer, {"fixed": ids[:3]}, repair, "", monitor.findings(thread), False)
    await monitor.steer(owner, first[3:], repair)
    await apply_pending()
    # A review taken before the fourth source edit has no way to release another slot.
    with monitor.draft_final.inference(owner, False, repair, monitor.findings(thread)):
        await monitor.prepare_draft_final(turn, lambda: False)
        assert turn not in monitor.draft_final.used
    # All four have been consumed, but the fourth only becomes verifiably resolved in the call
    # already running when the developer streams its final answer.
    await write([3], 10)
    began = asyncio.Event()
    release = asyncio.Event()
    calls = []

    class Reviewer:
        async def ainvoke(self, messages, **kwargs):
            calls.append(messages)
            began.set()
            await release.wait()
            return sensor_reply(items[4:], fixed=ids[3:])[0]

    monkeypatch.setattr(services.models, "chat_model", lambda *_: Reviewer())
    native_wait = monitor.draft_final.wait

    async def release_during_wait(turn_id, request):
        assert turn_id == turn
        release.set()
        return await native_wait(turn_id, request)

    monkeypatch.setattr(monitor.draft_final, "wait", release_during_wait)
    review = asyncio.create_task(monitor.review(owner, False))
    try:
        await asyncio.wait_for(began.wait(), 2)
        assert not await monitor.prepare_draft_final("unrelated-turn", lambda: False)
        assert not release.is_set()
        update = await mid.aafter_model(state, rt)
        assert update and update["jump_to"] == "model" and len(update["messages"]) == 1
        state["last_steering_id"] = update["last_steering_id"]
        await review
        receipts = steering_messages(repo, turn)
        assert [len(r["coding_context"]["finding_ids"]) for r in receipts] == [3, 1, 1]
        assert "Wrong cell 4" in receipts[-1]["text"] and "Wrong cell 5" not in receipts[-1]["text"]
        assert monitor.handled_steers[turn] == set(ids)
        assert len(calls) == 1 and not await mid.aafter_model(state, rt)
    finally:
        release.set()
        await asyncio.gather(review, return_exceptions=True)

    # An admitted timeout never cancels the existing review and grants no second timed wait.
    # Isolate the middleware lifecycle on a fresh, empty-capacity turn.
    second = repo.create_run(
        ws.agent_id, {"text": "Check the next revision."}, chat["conversation_id"], spec=None
    )["id"]
    repo.update_run(second, status="running")
    monkeypatch.setitem(services.runtime.active, second, active)
    other = monitor._thread_for(second)
    assert other
    clean = {
        "diffs": {"sample.py": sensor.file_diff("sample.py", None, "value = 1")},
        "user_request_cursor": 0,
    }
    monkeypatch.setattr(monitor.draft_final, "wait", native_wait)
    monkeypatch.setattr(sensor_final, "GRACE_SECONDS", 0)
    with monitor.draft_final.inference(other, True, clean, []):
        assert second not in monitor.draft_final.in_flight
    with monitor.draft_final.inference(other, False, {**clean, "diffs": {}}, []):
        assert second not in monitor.draft_final.in_flight
    with monitor.draft_final.inference(
        other, False, {**clean, "diffs": {"image": sensor.unseen_change("image", "a", "b")}}, []
    ):
        assert second not in monitor.draft_final.in_flight
    with monitor.draft_final.inference(other, False, clean, []):
        existing = monitor.draft_final.in_flight[second]
        await monitor.prepare_draft_final(second, lambda: True)
        assert second not in monitor.draft_final.used
        active.executing_tools.add("pending")
        await monitor.prepare_draft_final(second, lambda: False)
        assert second not in monitor.draft_final.used
        active.executing_tools.clear()
        active.pending_decisions = 1
        await monitor.prepare_draft_final(second, lambda: False)
        assert second not in monitor.draft_final.used
        active.pending_decisions = 0
        await monitor.prepare_draft_final(second, lambda: False)
        await monitor.prepare_draft_final(second, lambda: False)
        assert second in monitor.draft_final.used and not existing.done.done()
    assert existing.done.done() and not existing.done.cancelled()
    repo.update_run(second, status="completed")
    # Closing a turn while Sensor is off will never schedule a final Sensor review.
    monitor.settings()["enabled"] = False
    monitor.observe(second, "run_completed")
    assert second not in monitor.draft_final.used
    monitor.settings()["enabled"] = True

    # A new real user message wakes the bounded wait immediately. The provider is still running,
    # the user's message is consumed normally, and no Sensor feedback shares its request.
    third = repo.create_run(ws.agent_id, {"text": "Check this edit."}, chat["conversation_id"], spec=None)[
        "id"
    ]
    repo.update_run(third, status="running")
    monkeypatch.setitem(services.runtime.active, third, active)
    last_owner = monitor._thread_for(third)
    assert last_owner
    entered = asyncio.Event()

    async def observed_wait(turn_id, request):
        entered.set()
        outcome = await native_wait(turn_id, request)
        assert outcome == "interrupted"
        return outcome

    monkeypatch.setattr(monitor.draft_final, "wait", observed_wait)
    monkeypatch.setattr(sensor_final, "GRACE_SECONDS", 5)
    guarded = SteeringMiddleware(
        lambda: steering_messages(repo, third),
        apply=lambda i, s: services.runtime._apply_steering(third, i, s),
        prepare_draft_final=lambda pending: monitor.prepare_draft_final(third, pending),
    )
    with monitor.draft_final.inference(last_owner, False, clean, []):
        running = monitor.draft_final.in_flight[third]
        step = asyncio.create_task(guarded.aafter_model({"messages": [AIMessage(content="Done.")]}, rt))
        await asyncio.wait_for(entered.wait(), 1)
        await services.runtime.steer(third, "Use the updated request.")
        forwarded = await asyncio.wait_for(step, 1)
        assert forwarded and forwarded["jump_to"] == "model"
        assert forwarded["messages"][0].content == "Use the updated request."
        assert not running.done.done() and third not in monitor.steered
    repo.update_run(third, status="completed")
    repo.update_run(turn, status="completed")

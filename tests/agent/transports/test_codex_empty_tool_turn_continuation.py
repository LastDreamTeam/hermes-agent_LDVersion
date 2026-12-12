"""A tool-only Codex completion must not launch another tool-capable turn (#167843)."""

from types import SimpleNamespace

import pytest

from agent.codex_runtime import run_codex_app_server_turn
from tests.agent.transports.test_codex_app_server_session import FakeClient, make_session


def _make_agent(client, *, on_event=None):
    session = make_session(client, on_event=on_event)
    return SimpleNamespace(
        model="openai-codex/gpt-5.5",
        provider="openai-codex",
        requested_provider="openai-codex",
        base_url=None,
        api_key="",
        reasoning_config=None,
        session_id="sess-codex-cont",
        _session_db=None,
        _codex_session=session,
        _codex_session_model_provider=None,
        _cached_system_prompt="",
        ephemeral_system_prompt=None,
        context_compressor=None,
        valid_tool_names=set(),
        _skill_nudge_interval=0,
        _iters_since_skill=0,
        session_api_calls=0,
        session_input_tokens=0,
        session_output_tokens=0,
        session_cache_read_tokens=0,
        session_cache_write_tokens=0,
        session_reasoning_tokens=0,
        session_prompt_tokens=0,
        session_completion_tokens=0,
        session_total_tokens=0,
        session_estimated_cost_usd=0.0,
        _interrupt_requested=False,
        _interrupt_message=None,
    )


def _run(client, agent, *, status="completed", items=(), review=False):
    client.queue_notification("turn/completed", threadId="t", turn={"id": "tu1", "status": status, "items": list(items)})
    # A regression issuing a second turn should fail the request-count assertion without waiting for a timeout.
    client.queue_notification("turn/completed", threadId="t", turn={"id": "tu1", "status": "failed"})
    result = run_codex_app_server_turn(
        agent, user_message="Run once", original_user_message="Run once",
        messages=[{"role": "user", "content": "Run once"}], effective_task_id="task-1", should_review_memory=review,
    )
    assert [method for method, _ in client.requests] == ["thread/start", "turn/start"]
    assert result["api_calls"] == agent.session_api_calls == 1
    assert result["codex_thread_id"] == "thread-fake-001"
    assert result["codex_turn_id"] == "turn-fake-001"
    return result


def _tool_call(client):
    client.queue_notification("item/completed", threadId="t", turnId="tu1",
                              item={"type": "userMessage", "content": [{"type": "text", "text": "Run once"}]})
    client.queue_notification("item/completed", threadId="t", turnId="tu1", item={
        "type": "mcpToolCall", "server": "remote", "tool": "ssh", "id": "call",
        "arguments": {"command": "PRIVATE-ARG"}, "result": {"text": "PRIVATE-OUTPUT"},
    })


@pytest.mark.parametrize("text", [None, " \t ", "Actual reply."])
def test_tool_turn_ends_with_one_visible_reply_and_no_tool_replay(text):
    client = FakeClient()
    _tool_call(client)
    if text is not None:
        client.queue_notification("item/completed", threadId="t", turnId="tu1",
                                  item={"type": "agentMessage", "text": text})
    result = _run(client, _make_agent(client))
    assert result["completed"] and not result["error"]
    rows = result["messages"]
    assert [m["role"] for m in rows] == ["user", "assistant", "tool", "assistant"]
    assert rows[1]["tool_calls"][0]["id"] == rows[2]["tool_call_id"]
    assert "PRIVATE-OUTPUT" in rows[2]["content"]
    assert rows[-1]["content"] == result["final_response"]
    assert result["final_response"].strip() and "PRIVATE" not in result["final_response"]
    if text and text.strip():
        assert result["final_response"] == text


def test_terminal_snapshot_recovers_final_answer_without_replaying_tools():
    client = FakeClient()
    _tool_call(client)
    result = _run(client, _make_agent(client), items=[
        {"type": "mcpToolCall", "id": "call"},
        {"type": "agentMessage", "phase": "final_answer", "text": "Changes checked."},
    ])
    assert result["final_response"] == "Changes checked."
    assert [m["role"] for m in result["messages"]] == ["user", "assistant", "tool", "assistant"]


@pytest.mark.parametrize("extra", [{"turnId": "foreign"}, {"threadId": "foreign"}, {"phase": "commentary"}])
def test_notice_never_echoes_foreign_snapshot_or_forks_background_review(extra, monkeypatch):
    client = FakeClient()
    _tool_call(client)
    agent = _make_agent(client)
    agent._spawn_background_review = lambda **kw: pytest.fail("local notice triggered a review")
    agent._sync_external_memory_for_turn = lambda **kw: pytest.fail("local notice sent to memory")
    monkeypatch.setattr("agent.i18n.get_language", lambda: "zh")
    result = _run(client, agent, items=[{"type": "agentMessage", "text": "PRIVATE", **extra}], review=True)
    assert "1 条工具结果" in result["final_response"] and "PRIVATE" not in result["final_response"]


def test_empty_item_does_not_erase_real_final_answer():
    client = FakeClient()
    _tool_call(client)
    for text in ("Final answer.", "  "):
        client.queue_notification("item/completed", threadId="t", turnId="tu1",
                                  item={"type": "agentMessage", "text": text})
    result = _run(client, _make_agent(client))
    assert result["final_response"] == "Final answer."
    assert len(result["messages"]) == 4


@pytest.mark.parametrize("status", ["interrupted", "failed"])
def test_no_tool_summary_when_server_reports_stop_or_failure(status):
    client = FakeClient()
    _tool_call(client)
    result = _run(client, _make_agent(client), status=status)
    assert result["partial"] and not result["final_response"]
    assert result["messages"][-1]["role"] == "tool"


def test_stop_at_completion_suppresses_tool_summary_and_clears_interrupt():
    client = FakeClient()
    _tool_call(client)

    def stop_on_completion(note):
        if note["method"] == "turn/completed":
            agent._interrupt_requested = True
            agent._codex_session.request_interrupt()

    agent = _make_agent(client, on_event=stop_on_completion)
    agent.clear_interrupt = lambda: setattr(agent, "_interrupt_requested", False)
    result = _run(client, agent)
    assert result["interrupted"] and not result["final_response"]
    assert not agent._interrupt_requested


@pytest.mark.parametrize("model, wire, effort", [
    ("gpt-6.3-astra", "gpt-6.3-astra", "ultra"),
    ("openai-codex/gpt-6.3-astra-900k", "gpt-6.3-astra", "ultra"),
    ("gpt-6.3-astra-unknown", "gpt-6.3-astra-unknown", "xhigh"),
    ("gpt-5.5", "gpt-5.5", "xhigh"),
])
def test_codex_turn_start_effort_and_non_tool_empty_turn(model, wire, effort):
    client = FakeClient()
    agent = _make_agent(client)
    agent.model = model
    agent.reasoning_config = {"enabled": True, "effort": "ultra"}
    result = _run(client, agent)
    params = client.requests[-1][1]
    assert params["model"] == wire and params["effort"] == effort
    assert result["final_response"] == ""

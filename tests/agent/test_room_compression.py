"""Room prompts should compact before a long-window model can accrue several turns of expensive input."""

from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from agent.agent_init import _build_context_engine, _parse_compression_config
from agent.compaction.turn.preflight_flow import CompactionOutcome, _preflight_compression
from agent.compaction.context_accounting import capture_usage_anchor
from gateway.hosted_room_execution_policy import (
    RoomExecutionPolicy,
    bind_room_execution_policy,
    execution_policy_mapping,
    reset_room_execution_policy,
)


def _member(platform="bot_room", **compression):
    agent = SimpleNamespace(
        model="grok-4.7", provider="xai-oauth", platform=platform, api_mode="chat_completions",
        base_url="http://127.0.0.1:9/v1", max_tokens=8192, quiet_mode=True, session_id="room-test",
        _memory_manager=None, _session_db=None, _interrupt_requested=False,
        prefill_messages=[], ephemeral_system_prompt=None, _turn_base_usage_anchor=None,
        _turn_preflight_display_snapshot=None, _current_turn_message_uid=None,
    )
    config = {"compression": compression}
    settings = _parse_compression_config(agent, config)
    _build_context_engine(agent, config, settings, [], 500_000, None)
    return agent


def test_room_compacts_existing_history_across_grok_fallbacks():
    agent = _member(threshold_tokens=None)
    engine = agent.context_compressor
    assert not engine.should_compress(119_999)
    assert engine.should_compress(120_000)
    for provider, model in [("opencode-go", "grok-4.7"), ("nous", "x-ai/grok-4.7")]:
        engine.update_model(model, 500_000, provider=provider)
        assert engine.should_compress(159_000)

    # Only the model-facing view is compacted. The caller's history and latest receipt stay intact.
    history = [{"role": "system", "content": "Bookkeeping"}]
    for i in range(165):
        history.extend([{"role": "user", "content": f"Entry {i} " + "amount " * 500},
                        {"role": "assistant", "content": f"Logged {i} " + "detail " * 500}])
    history.extend([
        {"role": "user", "content": "Save this entry"},
        {"role": "assistant", "content": "", "tool_calls": [
            {"type": "function", "id": "call_1", "function": {"name": "save", "arguments": "{}"}}]},
        {"role": "tool", "tool_call_id": "call_1", "content": "receipt: #166"},
    ])
    # A resumed room carries the last response's confirmed usage. Exercise the actual turn-start
    # gate before the first request, including the protection against unanchored rough estimates.
    before = deepcopy(history)
    agent._usage_anchor = capture_usage_anchor(159_000, 128, history[:-1])
    agent._emit_status = lambda message: None
    agent._compress_context = lambda rows, prompt, **kw: (engine.compress(rows, kw["approx_tokens"]), prompt)
    outcome = CompactionOutcome(history, "Bookkeeping", history, len(history) - 3)
    with patch.object(engine, "_generate_summary", return_value=engine._with_summary_prefix("Earlier entries.")):
        _preflight_compression(agent, outcome, "Bookkeeping", "Save this entry", "task-1")
    compacted = outcome.messages
    assert history == before
    assert len(compacted) < len(history)
    for original, tail in zip(history[-3:], compacted[-3:], strict=True):
        assert {key: tail[key] for key in original} == original
    engine.update_model("smaller", 64_000)
    assert engine.threshold_tokens < 64_000


@pytest.mark.parametrize("limit", [64_000, 240_000])
def test_explicit_profile_cap_wins_in_rooms(limit):
    assert _member(threshold_tokens=limit).context_compressor.threshold_tokens == limit


def test_room_does_not_reenable_disabled_compression():
    assert not _member(enabled=False).compression_enabled


def test_roomlink_member_is_scoped_to_the_admitted_api_turn():
    policy = RoomExecutionPolicy.from_mapping(execution_policy_mapping(target_profile="default", config={}))
    token = bind_room_execution_policy(policy)
    try:
        assert _member("api_server").context_compressor.should_compress(159_000)
        assert not _member("subagent").context_compressor.should_compress(159_000)
    finally:
        reset_room_execution_policy(token)
    for platform in ("api_server", "desktop", "telegram", "cron"):
        assert not _member(platform).context_compressor.should_compress(159_000)

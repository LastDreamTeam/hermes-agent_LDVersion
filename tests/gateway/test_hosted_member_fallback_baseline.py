"""A hosted room member switched by a profile edit keeps its cached agent after a successful turn.

The member resolves its route from the owning profile only inside the turn's policy scope; the
post-turn fallback check runs after that scope exits. Reading the frozen model there made the new
route look like a provider fallback, so every reply after a switch rebuilt the agent.
"""
import json
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import MagicMock

from persistence_assembly import profile_scope


def _write_profile(home, model):
    (home / 'config.yaml').write_text(json.dumps({'model': {
        'provider': 'custom', 'base_url': 'http://127.0.0.1:9/v1', 'default': model}}), encoding='utf-8')


def test_switched_room_member_is_not_evicted_as_a_fallback(tmp_path, monkeypatch):
    from gateway import session_policy
    from gateway.config import GatewayConfig, Platform
    from gateway.run import GatewayRunner
    from gateway.session import SessionSource
    from gateway.turn_context import TurnContext

    frozen = {'model': {'provider': 'custom', 'base_url': 'http://127.0.0.1:9/v1', 'default': 'old-model'}}
    policy = replace(session_policy.build_policy({'source': 'gui', 'cwd': str(tmp_path), 'model': 'old-model'}, frozen),
                     source='bot_room', platform='bot_room')
    _write_profile(tmp_path, 'new-model')
    monkeypatch.setattr(session_policy, 'policy_for_source', lambda runner, source: policy)

    runner = object.__new__(GatewayRunner)
    runner.config = GatewayConfig()
    runner._session_model_overrides = {}
    runner.session_authority = SimpleNamespace(persistence=SimpleNamespace(scope=profile_scope(home=tmp_path)))  # type: ignore[attr-defined]
    runner._evict_cached_agent = MagicMock()
    source = SessionSource(platform=Platform.LOCAL, user_id='u', chat_id='member', chat_type='dm')
    ctx = TurnContext(source=source, session_key='agent:main:local:dm:member')
    ctx.agent_holder[0] = SimpleNamespace(model='new-model', provider='custom')
    ctx.result_holder[0] = {'final_response': 'ok'}

    runner._run_agent_evict_on_fallback(ctx)
    assert not runner._evict_cached_agent.called

    # A real fallback off the profile's current model still evicts.
    ctx.agent_holder[0] = SimpleNamespace(model='fallback-model', provider='custom')
    runner._run_agent_evict_on_fallback(ctx)
    assert runner._evict_cached_agent.called


def test_existing_member_follows_compression_edits_only_during_turns(tmp_path):
    from gateway import session_policy
    from gateway.run import GatewayRunner

    frozen = {'model': {'default': 'grok-4.7', 'provider': 'xai-oauth'},
              'compression': {'threshold_tokens': 240_000}, 'approvals': {'mode': 'manual'}}
    policy = replace(session_policy.build_policy({'source': 'gui', 'cwd': str(tmp_path)}, frozen),
                     source='bot_room', platform='bot_room')
    authority = SimpleNamespace(persistence=SimpleNamespace(scope=profile_scope(home=tmp_path)))
    snapshot = policy.config(authority, secrets=False)
    assert snapshot['compression']['threshold_tokens'] == 240_000
    config_file = tmp_path / 'config.yaml'
    config_file.write_text(json.dumps({**frozen, 'compression': {'threshold_tokens': 64_000},
                                       'approvals': {'mode': 'off'}}), encoding='utf-8')
    with session_policy.profile_read_scope(policy, authority, for_turn=True):
        live = policy.config(authority, secrets=False)
        assert live['compression']['threshold_tokens'] == 64_000
        assert live['approvals'] == snapshot['approvals']
        assert GatewayRunner._extract_cache_busting_config(live) != GatewayRunner._extract_cache_busting_config(snapshot)
    assert policy.config(authority, secrets=False) == snapshot

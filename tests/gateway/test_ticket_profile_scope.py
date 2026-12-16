"""An issued interactive ticket keeps its profile scope across sibling selectors (#106742 W1)."""
import json
from pathlib import Path

import pytest

from tests.gateway.test_session_authorities_multiplex import _reserve_homes, _runner
from persistence_assembly import close_stores_under
from tests.fixtures.storage_seed import seed_messages, seed_session


class _Transport:
    def write(self, frame):
        return True

    def close(self):
        pass


async def _check_relay_mailboxes(call, host, homes):
    """Desktop selects a mailbox with the outer profile. Each agent still names a remote profile."""
    from bots import relay

    for name in ('default', 'beta'):
        home = homes[name]
        target = {'profile': f'peer-{name}', 'handle': 'remote', 'connection_id': 'peer'}
        roster = await call(host, 'bot_relay.roster.sync', profile=name, agents=[target])
        assert roster.get('result') == {'count': 1}, roster
        assert [row['profile'] for row in relay.read_remote_roster(home)] == [target['profile']]

        envelope = relay.enqueue_envelope(home, target=target, message='hello', sender_profile=name,
                                          sender_handle='sender')
        pending = await call(host, 'bot_relay.roster.sync', profile=name, agents=[target])
        assert pending.get('result') == {'count': 1, 'outbox_pending': True}
        drained = await call(host, 'bot_relay.outbox.drain', profile=name)
        assert [row['id'] for row in drained['result']['envelopes']] == [envelope['id']]
        claimed = await call(host, 'bot_relay.roster.sync', profile=name, agents=[target])
        assert claimed.get('result') == {'count': 1}
        reply = await call(host, 'bot_relay.reply', profile=name, id=envelope['id'], reply='ack')
        assert reply.get('result') == {'ok': True}, reply
        path = Path(relay.REPLIES_DIR) / (envelope['id'] + '.json')
        assert json.loads((relay.relay_root(home) / path).read_text(encoding='utf-8'))['reply'] == 'ack'
        assert not any((relay.relay_root(other) / path).exists() for other in homes.values() if other != home)

    invalid = await call(host, 'bot_relay.roster.sync', profile='beta', agents=[], extra=True)
    assert invalid['error']['message'] == 'invalid_params'
    assert [row['profile'] for row in relay.read_remote_roster(homes['beta'])] == ['peer-beta']
    assert [row['profile'] for row in relay.read_remote_roster(homes['default'])] == ['peer-default']


@pytest.mark.asyncio
async def test_profile_bound_ticket_never_reaches_a_sibling_authority(tmp_path, monkeypatch):
    from gateway.config import Platform
    from gateway.run_runtime import initialize_gateway_runtime
    from gateway.runtime_ownership import process_ownership
    from gateway.session import SessionSource
    from gateway.session_authorities import authority_for_profile_id, owner_scope
    from gateway.session_authority import LiveSession
    from gateway.session_controls import AuthorityConnection
    root, homes = _reserve_homes(tmp_path, monkeypatch)
    process_ownership.reserve([home for _, home in homes])
    connections, runner = [], None
    try:
        runner = _runner(root, homes)
        await initialize_gateway_runtime(runner)
        store = runner.session_ticket_store
        alpha_id, beta_id = (str(home.resolve()) for _, home in homes[1:])
        beta = authority_for_profile_id(runner, beta_id)
        seed_session(beta.persistence, 'beta-private', 'api_server')
        seed_messages(beta.persistence, 'beta-private', {'role': 'user', 'content': 'PRIVATE_BETA_MARKER'})
        beta.sessions['beta-private'] = LiveSession(
            SessionSource(platform=Platform.LOCAL, chat_id='local-x', user_id='uid:other'), 'route')

        def connect(profile_id, **scope):
            # Exactly gateway/run_api.py's redeem → identity → operator connection binding.
            ticket = store.mint(profile_id=profile_id, subject='uid:attacker', purpose='interactive', **scope)
            grant = store.redeem(ticket, profile_id=None, purpose='interactive')
            authority = authority_for_profile_id(runner, grant['profile_id'])
            identity = {'user_id': grant['subject'], 'provider': 'local', 'profile_id': grant['profile_id'],
                        'instance_id': grant['instance_id'], 'capabilities': grant['capabilities'],
                        'native_bootstrap': True, 'profile_scope': grant.get('scope', 'profile')}
            with owner_scope(authority):
                connection = AuthorityConnection(authority, _Transport(), identity, operator=True)
            connections.append(connection)
            return connection

        async def call(connection, method, **params):
            with owner_scope(connection.authority):
                return await connection.dispatch({'id': 1, 'method': method, 'params': params})

        alpha, root_ticket = connect(alpha_id), connect(str(root.resolve()))
        for connection in (alpha, root_ticket):
            for method, params in (('session.list', {}), ('session.resume', {'session_id': 'beta-private'}),
                                   ('prompt.submit', {'session_id': 'beta-private', 'submission_id': 'x', 'text': 't'}),
                                   ('session.interrupt', {'session_id': 'beta-private'}),
                                   ('session.mutate', {'session_id': 'beta-private'}), ('session.create', {}),
                                   ('bot_relay.roster.sync', {'agents': []}), ('bot_relay.outbox.drain', {}),
                                   ('bot_relay.reply', {'id': 'a' * 32, 'reply': 'forbidden'})):
                reply = await call(connection, method, profile='beta', **params)
                assert reply.get('error', {}).get('message') == 'profile_mismatch', (method, reply)
                assert 'PRIVATE_BETA_MARKER' not in json.dumps(reply)
            assert (await call(connection, 'session.list', profile='gamma'))['error']['message'] == 'profile_mismatch'
        assert 'result' in await call(alpha, 'session.list')
        assert 'result' in await call(alpha, 'session.list', profile='alpha')  # own-profile selector
        assert (await call(alpha, 'session.list', profile='default'))['error']['message'] == 'profile_mismatch'
        # The Desktop's shared-primary socket asks for a host-scoped grant and keeps its sibling route.
        host = connect(str(root.resolve()), scope='host')
        listed = await call(host, 'session.list', profile='beta')
        assert [row['session_id'] for row in listed['result']['sessions']] == ['beta-private'], listed
        assert (await call(host, 'session.list', profile='gamma'))['error']['message'] == 'profile_mismatch'
        await _check_relay_mailboxes(call, host, dict(homes))
        with pytest.raises(PermissionError):
            store.mint(profile_id=alpha_id, subject='uid:1', purpose='native-http', scope='host')
    finally:
        for connection in connections:
            with owner_scope(connection.authority):
                await connection.close()
        for authority in list(getattr(runner, 'session_authorities', []) or []):
            close_stores_under(authority.persistence.scope.profile_dir)
        for _, home in homes:
            process_ownership.release(Path(home))

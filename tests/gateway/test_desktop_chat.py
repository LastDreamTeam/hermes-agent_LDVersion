"""Desktop sharing over real, ticketed gateway WebSockets on an isolated loopback listener."""
import asyncio
from contextlib import asynccontextmanager
import json
from pathlib import Path
import subprocess
import sys

import pytest
from websockets.asyncio.client import connect

from tests.fixtures.child_env import hermes_child_env
from tests.gateway.test_session_authorities_multiplex import _reserve_homes, _runner
from tests.gateway.test_unified_gateway_native_live import _CHILD_ENV_KEYS, ok, rpc


@asynccontextmanager
async def _gateway(root, homes):
    from gateway.run_api import start_gateway_api, stop_gateway_api
    from gateway.run_runtime import initialize_gateway_runtime
    from gateway.runtime_ownership import process_ownership
    from persistence_assembly import close_stores_under

    runner = _runner(root, homes)
    process_ownership.reserve([home for _, home in homes])
    listener = None
    try:
        await initialize_gateway_runtime(runner)
        listener = await start_gateway_api(runner)
        runner.session_runtime_descriptor['state'] = 'ready'

        def open_socket(*, name='default', purpose='interactive', scope='host', subject='uid:desktop'):
            ticket = runner.session_ticket_store.mint(
                profile_id=str(dict(homes)[name].resolve()), subject=subject, purpose=purpose, scope=scope)
            return connect(listener.api_origin.replace('http:', 'ws:') + '/api/ws',
                           subprotocols=['hermes-gateway-v1', 'hermes-gateway-ticket.' + ticket])

        yield open_socket
    finally:
        if listener is not None:
            await stop_gateway_api(listener)
        for authority in getattr(runner, 'session_authorities', []) or []:
            close_stores_under(authority.persistence.scope.profile_dir)
        for _, home in homes:
            process_ownership.release(home)


async def _chat(ws, op, **params):
    return await ok(ws, 'desktop.chat', op=op, **params)


async def _enroll(ws):
    entry = await _chat(ws, 'enroll', name='Laptop', bots=[{'profile': 'work', 'title': 'Writer'}])
    assert entry['state'] == 'ok'
    return {'device': entry['device'], 'key': entry['key']}


@pytest.mark.asyncio
async def test_desktop_chat_requires_a_host_operator_on_default(tmp_path, monkeypatch):
    async with _gateway(*_reserve_homes(tmp_path, monkeypatch)) as dial:
        for ticket, selector in (({'scope': 'profile'}, {}), ({'name': 'alpha'}, {}),
                                 ({}, {'profile': 'alpha'}), ({'scope': 'profile', 'purpose': 'worker-adoption'}, {})):
            async with dial(**ticket) as ws:
                for op in ('identify', 'list', 'enroll', 'poll', 'send', 'progress', 'answer', 'status', 'leave', 'remove'):
                    refused = await rpc(ws, 'desktop.chat', op=op, **selector)
                    assert refused['error']['message'] == 'permission_denied', (ticket, selector, op, refused)


@pytest.mark.asyncio
async def test_identify_returns_the_install_not_a_ticket_or_device(tmp_path, monkeypatch):
    from hermes_cli.install_identity import read_or_create_install_id

    root, homes = _reserve_homes(tmp_path, monkeypatch)
    install = read_or_create_install_id(root)
    assert install
    async with _gateway(root, homes) as dial, dial() as desk, dial() as browser:
        expected = {'state': 'ok', 'install': install, 'version': 2}
        assert await _chat(desk, 'identify', profile='default') == expected
        await _enroll(desk)
        assert await _chat(browser, 'identify') == expected


@pytest.mark.asyncio
async def test_desktop_chat_rejects_malformed_fields_without_queuing(tmp_path, monkeypatch, caplog):
    async with _gateway(*_reserve_homes(tmp_path, monkeypatch)) as dial, dial() as ws:
        peer = await _enroll(ws)
        await _chat(ws, 'poll', **peer)
        valid = {'op': 'send', 'device': peer['device'], 'request': 'c' * 32, 'target': 'work', 'text': 'hello'}
        marker = 'private-message-marker'
        for bad in ({'op': ['send']}, {'profile': {}}, {'profile': ''}, {'target': ['work']},
                    {'text': [marker]}, {'key': [peer['key']]}):
            refused = await rpc(ws, 'desktop.chat', **{**valid, **bad})
            assert (refused.get('result', {}).get('state') == 'invalid'
                    or refused.get('error', {}).get('message') == 'invalid_params'), refused
            assert marker not in str(refused) and peer['key'] not in str(refused)
        assert await _chat(ws, 'poll', **peer) == {'state': 'ok'}
        assert marker not in caplog.text and peer['key'] not in caplog.text


@pytest.mark.asyncio
async def test_desktop_chat_one_claim_and_revocation(tmp_path, monkeypatch):
    async with _gateway(*_reserve_homes(tmp_path, monkeypatch)) as dial, dial() as desk, dial() as browser:
        peer = await _enroll(desk)
        other = await _enroll(desk)
        assert peer['device'] != other['device']
        task = {'device': peer['device'], 'request': 'a' * 32}
        send = dict(task, target='work', text='hello')
        assert (await _chat(browser, 'send', **send))['state'] == 'offline'
        for identity in (peer, other):
            assert (await _chat(desk, 'poll', **identity))['state'] == 'ok'
        peers = (await _chat(browser, 'list', profile='default'))['peers']
        assert {p['id'] for p in peers} == {peer['device'], other['device']}
        assert all(p['online'] and 'key' not in p and 'digest' not in p for p in peers)
        assert peers[0]['scope'] != peers[1]['scope']
        assert peers[0]['scope'] == (await _chat(desk, 'list'))['peers'][0]['scope']
        async with dial(subject='uid:other') as another:
            changed = (await _chat(another, 'list'))['peers'][0]['scope']
            assert len(changed) == 64 and changed != peers[0]['scope']
        assert 'uid:desktop' not in str(peers) and peer['key'] not in str(peers)
        assert (await _chat(browser, 'send', **dict(send, target='private')))['state'] == 'invalid'
        assert (await _chat(browser, 'send', **dict(send, text=' /reset')))['state'] == 'invalid'
        assert (await _chat(browser, 'send', **send))['state'] == 'queued'
        assert (await _chat(browser, 'send', **dict(send, request='e' * 32)))['state'] == 'busy'
        assert (await _chat(browser, 'send', **dict(send, text='other')))['state'] == 'invalid'
        assert (await _chat(desk, 'poll', **other))['state'] == 'ok'
        assert (await _chat(desk, 'poll', device=peer['device'], key=other['key']))['state'] == 'removed'
        async with dial() as reconnected:
            polls = await asyncio.gather(_chat(desk, 'poll', **peer), _chat(reconnected, 'poll', **peer))
        assert {'state': 'ok'} in polls
        assert {'state': 'claimed', 'request': task['request'], 'target': 'work', 'text': 'hello'} in polls
        assert (await _chat(browser, 'send', **send))['state'] == 'running'
        assert (await _chat(desk, 'poll', **peer))['state'] == 'ok'
        assert (await _chat(desk, 'answer', **other, request=task['request'], text='wrong'))['state'] == 'invalid'
        await _chat(desk, 'answer', **peer, request=task['request'], text='hello back')
        await _chat(desk, 'answer', **peer, request=task['request'], text='late reply')
        assert await _chat(browser, 'status', **task) == {'state': 'done', 'text': 'hello back'}
        assert (await _chat(browser, 'remove', device=peer['device']))['state'] == 'removed'
        assert (await _chat(desk, 'poll', **peer))['state'] == 'removed'
        assert await _chat(browser, 'status', **task) == {'state': 'removed'}
        assert [p['id'] for p in (await _chat(browser, 'list'))['peers']] == [other['device']]


@pytest.mark.asyncio
async def test_restarted_gateway_keeps_the_device_but_does_not_replay_a_claim(tmp_path, monkeypatch):
    root, homes = _reserve_homes(tmp_path, monkeypatch, names=())
    async with _gateway(root, homes) as dial, dial() as ws:
        peer = await _enroll(ws)
        await _chat(ws, 'poll', **peer)
        await _chat(ws, 'send', device=peer['device'], request='b' * 32, target='work', text='once')
        assert (await _chat(ws, 'poll', **peer))['state'] == 'claimed'

    # A new interpreter has only the saved registration, not the previous owner's in-memory leases.
    env = hermes_child_env(_CHILD_ENV_KEYS)
    env.update(HOME=str(tmp_path), USERPROFILE=str(tmp_path), HERMES_HOME=str(root),
               PYTHONPATH=str(Path(__file__).resolve().parents[2]))
    child = await asyncio.to_thread(
        subprocess.run, [sys.executable, '-m', 'tests.gateway.test_desktop_chat', str(root)], cwd=tmp_path, env=env,
        input=json.dumps(peer), capture_output=True, text=True, timeout=90, check=False)
    assert child.returncode == 0, child.stderr


@pytest.mark.asyncio
async def test_shared_thread_wakes_paired_socket_and_progress_is_not_a_receipt(tmp_path, monkeypatch):
    root, homes = _reserve_homes(tmp_path, monkeypatch)
    async with _gateway(root, homes) as dial, dial() as desk, dial() as web:
        peer = await _enroll(desk)
        request, thread = 'f' * 32, 'd' * 32
        task = {'device': peer['device'], 'request': request}
        send = dict(task, target='work', text='first turn', thread=thread, fresh=True)
        await _chat(desk, 'poll', **peer)
        # A named thread must never fall back to the canonical chat on an older Desktop.
        assert (await _chat(web, 'send', **send))['state'] == 'invalid'
        assert await _chat(desk, 'poll', **peer, version=2) == {'state': 'ok'}
        assert (await _chat(web, 'send', **dict(send, thread='..')))['state'] == 'invalid'
        assert (await _chat(web, 'send', **dict(send, thread=None)))['state'] == 'invalid'
        assert await _chat(web, 'send', **send) == {'state': 'queued'}
        async with asyncio.timeout(8):
            while True:
                frame = json.loads(await desk.recv())
                if frame.get('params', {}).get('type') == 'desktop.chat.pending':
                    assert frame['params']['payload'] == {}
                    break
        assert await _chat(desk, 'poll', **peer) == {'state': 'ok'}
        claim = await _chat(desk, 'poll', **peer, version=2)
        assert claim == {'state': 'claimed', 'request': request, 'target': 'work',
                         'text': 'first turn', 'thread': thread, 'fresh': True}
        assert await _chat(web, 'send', **send) == {'state': 'running'}
        for changed in ({'fresh': False}, {'thread': 'a' * 32}):
            assert await _chat(web, 'send', **{**send, **changed}) == {'state': 'invalid'}
        assert await _chat(desk, 'poll', **peer, version=2) == {'state': 'ok'}
        assert await _chat(web, 'progress', **task, text='spoof') == {'state': 'removed'}
        partial = {'text': 'first fragment', 'request': request}
        assert (await _chat(desk, 'progress', **peer, **partial))['state'] == 'running'
        assert await _chat(web, 'status', **task) == {'state': 'running', 'text': 'first fragment'}
        await _chat(desk, 'answer', **peer, request=request, text='complete')
        await _chat(desk, 'progress', **peer, **partial)
        assert await _chat(web, 'status', **task) == {'state': 'done', 'text': 'complete'}
        assert 'first fragment' not in (root / 'desktop-chat-peers.json').read_text()
        assert 'first turn' not in (root / 'desktop-chat-peers.json').read_text()
        await _chat(web, 'remove', device=peer['device'])
        assert await _chat(desk, 'progress', **peer, **partial) == {'state': 'removed'}


@pytest.mark.asyncio
async def test_desktop_metadata_keeps_grant_and_omits_external_avatars(tmp_path, monkeypatch):
    avatar = ('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQ'
              'VR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')
    async with _gateway(*_reserve_homes(tmp_path, monkeypatch)) as dial, dial() as desk, dial() as web:
        peer = await _enroll(desk)
        bot = {'profile': 'work', 'title': 'Updated', 'avatar': avatar}
        await _chat(desk, 'poll', **peer, version=2, bots=[bot])
        [row] = (await _chat(web, 'list'))['peers']
        assert row['bots'] == [bot] and row['version'] == 2
        extras = [dict(bot, profile='extra')]
        await _chat(desk, 'poll', **peer, version=2, bots=extras)
        for bad in ('https://example.invalid', 'data:image/svg+xml;base64,PHN2Zy8+',
                    'data:image/png;base64,PHN2Zy8+', avatar + 'a' * 32768):
            await _chat(desk, 'poll', **peer, version=2, bots=[dict(bot, avatar=bad)])
            assert (await _chat(web, 'list'))['peers'][0]['bots'] == [bot]
        await _chat(desk, 'poll', **peer, version=2, bots=[dict(bot, avatar='')])
        assert (await _chat(web, 'list'))['peers'][0]['bots'] == [{'profile': 'work', 'title': 'Updated'}]


@pytest.mark.asyncio
async def test_thumbnail_limits_preserve_grants_and_prefer_online_without_evicting(tmp_path, monkeypatch):
    from gateway import desktop_chat

    avatar = ('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQ'
              'VR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')
    monkeypatch.setattr(desktop_chat, '_PEER_AVATAR_BYTES', len(avatar))
    monkeypatch.setattr(desktop_chat, '_LIST_AVATAR_BYTES', len(avatar))
    bots = [{'profile': name, 'title': name, 'avatar': avatar} for name in ('a', 'b')]
    async with _gateway(*_reserve_homes(tmp_path, monkeypatch)) as dial, dial() as desk, dial() as web:
        await _chat(desk, 'enroll', name='offline', bots=bots)
        peer = await _chat(desk, 'enroll', name='online', bots=bots)
        await _chat(desk, 'poll', device=peer['device'], key=peer['key'], version=2)
        offline, online = (await _chat(web, 'list'))['peers']
        labels = [{'profile': name, 'title': name} for name in ('a', 'b')]
        assert offline['bots'] == labels
        assert online['bots'] == [bots[0], labels[1]]
        grant = await _chat(web, 'send', device=peer['device'], target='b', text='hello', request='a' * 32)
        assert grant == {'state': 'queued'}
        await _chat(web, 'remove', device=peer['device'])
        [restored] = (await _chat(web, 'list'))['peers']
        assert restored['bots'] == [bots[0], labels[1]]


async def _after_restart(root, peer):
    async with _gateway(root, [('default', root)]) as dial, dial() as ws:
        [saved] = (await _chat(ws, 'list'))['peers']
        assert saved['id'] == peer['device'] and not saved['online']
        assert (await _chat(ws, 'poll', **peer))['state'] == 'ok'
        assert (await _chat(ws, 'status', device=peer['device'], request='b' * 32))['state'] == 'unknown'
        assert (await _chat(ws, 'poll', **peer))['state'] == 'ok'


if __name__ == '__main__':
    asyncio.run(_after_restart(Path(sys.argv[1]), json.load(sys.stdin)))

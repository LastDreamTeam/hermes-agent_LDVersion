"""An adapter reset lets a prepared reply finish. An admitted stop must not replay it."""
import asyncio
from unittest.mock import AsyncMock

import pytest

from gateway import delivery_ledger as ledger
from gateway.config import Platform
from gateway.platforms.base import SendResult
from gateway.platforms.event import MessageEvent
from gateway.session import SessionSource
from persistence_assembly import profile_scope
from tests.gateway.restart_test_helpers import RestartTestAdapter


def _start(adapter, key="session"):
    source = SessionSource(platform=Platform.TELEGRAM, user_id=key, chat_id=key, chat_type="dm")
    event = MessageEvent(text="question", source=source, message_id=key)

    async def turn():
        await adapter._final_text_deliveries.deliver(
            adapter._send_final_text, event, key, "answer", {}, False, 0, lambda _result: None)

    task = asyncio.create_task(turn())
    adapter._track_session_task(key, task)
    return task


@pytest.mark.asyncio
@pytest.mark.parametrize("shutdown", [False, True])
async def test_cancelled_turn_still_delivers_the_final(shutdown):
    adapter = RestartTestAdapter()
    sending, release = asyncio.Event(), asyncio.Event()

    async def send(*args, **kwargs):
        sending.set()
        await release.wait()
        adapter.sent.append("answer")

    adapter._send_final_text = send
    turn = _start(adapter)
    await asyncio.wait_for(sending.wait(), timeout=5)
    child, = adapter._final_text_deliveries.pending
    if shutdown:
        drain = asyncio.create_task(adapter.cancel_background_tasks())
    else:
        turn.cancel()
    with pytest.raises(asyncio.CancelledError):
        await turn
    release.set()
    await asyncio.wait_for(child, timeout=5)
    if shutdown:
        await drain
    assert adapter.sent == ["answer"]
    assert not adapter._final_text_deliveries.pending


@pytest.mark.asyncio
async def test_failed_final_delivery_is_logged_without_payload(caplog):
    adapter = RestartTestAdapter()
    adapter._send_final_text = AsyncMock(side_effect=RuntimeError("private contents"))
    with caplog.at_level("ERROR"), pytest.raises(RuntimeError):
        await _start(adapter)
    assert not adapter._final_text_deliveries.pending
    assert "Final delivery task failed" in caplog.text
    assert "private contents" not in caplog.text


@pytest.mark.asyncio
@pytest.mark.parametrize("at", ["record", "send"])
async def test_accepted_stop_abandons_only_its_own_delivery(tmp_path, monkeypatch, at):
    adapter = RestartTestAdapter()
    home = tmp_path / "profile"
    home.mkdir()
    monkeypatch.setattr(ledger, "_scope", lambda: profile_scope(home=home))
    monkeypatch.setattr(ledger, "ledger_enabled", lambda: True)
    paused, release = asyncio.Event(), asyncio.Event()
    original = adapter._record_delivery_obligation

    async def record(event, *args, **kwargs):
        row = await original(event, *args, **kwargs)
        assert row
        if event.source.chat_id == "a" and at == "record":
            paused.set()
            await release.wait()
        return row

    async def send(chat_id, content, **kwargs):
        if chat_id == "a":
            paused.set()
            await release.wait()
        adapter.sent.append(chat_id)
        return SendResult(success=True, message_id="1")

    adapter._record_delivery_obligation = record
    adapter.send = send
    turn = _start(adapter, "a")
    await asyncio.wait_for(paused.wait(), timeout=5)
    child, = adapter._final_text_deliveries.pending
    other = _start(adapter, "b")
    await adapter.cancel_session_processing("a")
    release.set()
    with pytest.raises(asyncio.CancelledError):
        await child
    await other
    assert turn.cancelled()
    assert adapter.sent == ["b"]
    assert not adapter._final_text_deliveries.pending
    monkeypatch.setattr(ledger, "_owner_alive", lambda *args: False)
    assert not ledger.sweep_recoverable()


@pytest.mark.asyncio
async def test_refused_stop_cannot_cancel_another_senders_answer():
    adapter = RestartTestAdapter()
    adapter._authorization_check = lambda *_: False
    adapter._dispatch_inline_reply = AsyncMock()  # no accept_interrupt verdict
    adapter._active_sessions["shared"] = asyncio.Event()
    sending, release = asyncio.Event(), asyncio.Event()

    async def send(*args, **kwargs):
        sending.set()
        await release.wait()
        adapter.sent.append("answer")

    adapter._send_final_text = send
    owner = _start(adapter, "shared")
    await asyncio.wait_for(sending.wait(), timeout=5)
    source = SessionSource(platform=Platform.TELEGRAM, user_id="other", chat_id="shared")
    await adapter._dispatch_active_session_command(MessageEvent(text="/stop", source=source), "shared", "stop")
    release.set()
    await asyncio.wait_for(owner, timeout=5)
    assert adapter.sent == ["answer"]


@pytest.mark.asyncio
async def test_timeout_after_transport_teardown_does_not_resend():
    adapter = RestartTestAdapter()
    started, release = asyncio.Event(), asyncio.Event()
    adapter._record_delivery_obligation = AsyncMock(return_value="test")
    adapter._finalize_delivery_obligation = AsyncMock()

    async def timeout(**kwargs):
        adapter.sent.append(kwargs["content"])
        started.set()
        await release.wait()
        return SendResult(success=False, error="Timed out")

    adapter.send = timeout
    turn = _start(adapter)
    await asyncio.wait_for(started.wait(), timeout=5)
    child, = adapter._final_text_deliveries.pending
    turn.cancel()
    with pytest.raises(asyncio.CancelledError):
        await turn
    release.set()
    await asyncio.wait_for(child, timeout=5)
    assert adapter.sent == ["answer"]
    adapter._finalize_delivery_obligation.assert_awaited_once()

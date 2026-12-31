"""A control verb must never wait behind a long handler on the same socket.

``handle_ws`` dispatches the connection's frames one at a time in arrival order
(``_dispatch_loop``). The verbs a user reaches for *during* a running turn — ``session.interrupt``,
``session.redirect``, ``session.steer``, ``prompt.cancel`` — ride that same lane, so any slow frame
ahead of them (a ``shell.exec`` that runs a real command for tens of seconds, a cold
``session.resume``, a model-list refresh) parks Stop and mid-thinking corrections until the
client's 30 s request deadline expires. The desktop then reports "Prompt failed: request timed
out after 30s: session.redirect", its own force-close drops the queued frame, and the message the
user typed never reaches the agent.

Ordering does not require the parking: the authority fences these verbs on the session's
``execution_generation`` under the event-stream lock (``gateway/session_busy_controls.py::correct``
-> ``authority.check_approval_generation``), so a control verb that arrives late is refused as
stale rather than silently mis-ordered.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
from types import SimpleNamespace

import pytest

from tests.waiting import async_wait_until
from tui_gateway import server
from tui_gateway import ws as ws_mod


class Socket:
    def __init__(self) -> None:
        self.inbound: asyncio.Queue = asyncio.Queue()
        self.sent: list[dict] = []
        self.fail_ids: set[int] = set()

    async def accept(self) -> None:
        pass

    async def send_text(self, line: str) -> None:
        frame = json.loads(line)
        if frame.get("id") in self.fail_ids:
            raise RuntimeError("peer gone")
        self.sent.append(frame)

    async def receive_text(self) -> str:
        item = await self.inbound.get()
        if item is None:
            raise ws_mod._WebSocketDisconnect()
        return json.dumps(item)

    async def close(self, code: int = 1000) -> None:
        pass


@pytest.fixture
def rig(monkeypatch):
    gates: dict[str, asyncio.Event] = {}
    started: dict[str, asyncio.Event] = {}
    finished: dict[str, asyncio.Event] = {}
    log: list[str] = []

    def event_for(table: dict[str, asyncio.Event], method: str) -> asyncio.Event:
        ev = table.get(method)
        if ev is None:
            ev = asyncio.Event()
            table[method] = ev
        return ev

    async def dispatch(authority, req, method, transport):
        log.append(f"start:{method}")
        event_for(started, method).set()
        gate = gates.get(method)
        if gate is not None:
            try:
                await gate.wait()
            except asyncio.CancelledError:
                log.append(f"cancel:{method}")
                raise
        log.append(f"done:{method}")
        event_for(finished, method).set()
        return {"jsonrpc": "2.0", "id": req["id"], "result": {}}

    monkeypatch.setattr(ws_mod, "_dispatch_request", dispatch)
    monkeypatch.setattr(ws_mod, "_start_backend_liveness", lambda: None)
    monkeypatch.setattr(server, "_ensure_skin_watcher", lambda: None)
    monkeypatch.setattr(server, "_ensure_lease_watcher", lambda: None)
    monkeypatch.setattr(server, "_WS_ORPHAN_REAP_GRACE_S", 0)
    monkeypatch.setattr(server, "_close_sessions_for_transport", lambda *a, **k: (0, 0))
    return Socket(), gates, started, finished, log


def rpc(req_id: int, method: str) -> dict:
    return {"jsonrpc": "2.0", "id": req_id, "method": method, "params": {}}


@pytest.fixture
def canonical(monkeypatch, rig):
    class Connection:
        actor = SimpleNamespace(profile_id="default")
        starting: asyncio.Event | None = None
        start_checked = asyncio.Event()
        authority = SimpleNamespace(sessions={})  # a cold mount, before adoption

        def serving_connection(self, params):
            return self

        def awaits_profile_start(self, req, held):
            if req["params"].get("profile") == "other" and self.starting and not self.starting.is_set():
                self.start_checked.set()
                return "other", self.starting
            return None

        async def close(self):
            rig[-1].append("closed")

    authority = Connection()
    monkeypatch.setattr(ws_mod, "_authority_connection", lambda *a, **k: authority)
    monkeypatch.setattr(server, "_skin_home_for", lambda _pid: None)
    return authority


def room_rpc(req_id: int, method: str) -> dict:
    params = {"profile": "other"}
    if method != "groups.capabilities":
        params["room_id"] = "room"
    return {**rpc(req_id, method), "params": params}


def mount() -> dict:
    return {**rpc(1, "session.resume"), "params": {
        "session_id": "chat", "cols": 96, "source": "desktop", "defer_history": True, "omit_messages": True,
    }}


@pytest.mark.asyncio
async def test_cold_resume_does_not_stall_a_group_open_but_fences_mutations(rig, canonical):
    """A cold Bot Chat and a new room on one Webapp socket. An earlier write still fences later reads."""
    sock, gates, started, finished, log = rig
    gates["session.resume"] = release = asyncio.Event()
    started["session.resume"] = mounting = asyncio.Event()
    gates["groups.state"] = release_room = asyncio.Event()
    started["groups.state"] = opening = asyncio.Event()
    finished["groups.log"] = loaded = asyncio.Event()
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(mount())
        await asyncio.wait_for(mounting.wait(), timeout=3)
        for number, method in enumerate(("groups.capabilities", "groups.state", "groups.log",
                                         "groups.send", "groups.state"), 2):
            sock.inbound.put_nowait(room_rpc(number, method))
        sock.inbound.put_nowait(rpc(7, "gateway.ping"))
        await asyncio.wait_for(opening.wait(), timeout=3)
        await async_wait_until(lambda: any(m.get("id") == 7 for m in sock.sent),
                               timeout=3, what="ping after the room requests")
        assert "start:groups.log" not in log
        release_room.set()
        await asyncio.wait_for(loaded.wait(), timeout=3)
        await async_wait_until(lambda: {2, 3, 4, 7} <= {m.get("id") for m in sock.sent},
                               timeout=3, what="group replies while the session is still mounting")
        assert "start:groups.send" not in log and log.count("start:groups.state") == 1
    finally:
        release_room.set()
        release.set()
        sock.inbound.put_nowait(None)
        await asyncio.wait_for(task, timeout=5)
    assert log.index("done:groups.state") < log.index("start:groups.log")
    assert log.index("done:session.resume") < log.index("start:groups.send")
    assert log[-3:] == ["start:groups.state", "done:groups.state", "closed"]


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["legacy", "editor", "api_key", "profile-start", "unexpected-session"])
async def test_only_independent_room_snapshots_can_pass_a_plain_mount(rig, canonical, monkeypatch, case):
    sock, gates, started, _finished, log = rig
    gates["session.resume"] = release = asyncio.Event()
    started["session.resume"] = mounting = asyncio.Event()
    resume, room = mount(), room_rpc(2, "groups.state")
    if case == "legacy":
        monkeypatch.setattr(ws_mod, "_authority_connection", lambda *a, **k: None)
    elif case == "profile-start":
        canonical.starting = asyncio.Event()
    elif case == "unexpected-session":
        room["params"]["session_id"] = "other"
    else:
        resume["params"][case] = "fixture"
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(resume)
        await asyncio.wait_for(mounting.wait(), timeout=3)
        sock.inbound.put_nowait(room)
        sock.inbound.put_nowait(rpc(3, "gateway.ping"))
        await async_wait_until(lambda: any(m.get("id") == 3 for m in sock.sent),
                               timeout=3, what="ping after the queued room read")
        if canonical.starting is not None:
            await asyncio.wait_for(canonical.start_checked.wait(), timeout=3)
        assert "start:groups.state" not in log
    finally:
        release.set()
        if canonical.starting is not None:
            canonical.starting.set()
        sock.inbound.put_nowait(None)
        await asyncio.wait_for(task, timeout=5)
    assert log.index("done:session.resume") < log.index("start:groups.state")


@pytest.mark.asyncio
async def test_shutdown_joins_both_mount_and_room_before_closing_authority(rig, canonical):
    sock, gates, started, _finished, log = rig
    gates["session.resume"] = gates["groups.state"] = asyncio.Event()
    started["session.resume"] = mounting = asyncio.Event()
    started["groups.state"] = opening = asyncio.Event()
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(mount())
        await asyncio.wait_for(mounting.wait(), timeout=3)
        sock.inbound.put_nowait(room_rpc(2, "groups.state"))
        await asyncio.wait_for(opening.wait(), timeout=3)
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=5)
    assert log[-1] == "closed"
    assert set(log[-3:-1]) == {"cancel:session.resume", "cancel:groups.state"}


@pytest.mark.asyncio
async def test_failed_mount_reply_wakes_idle_reader_and_dispatcher(rig, canonical):
    sock, _gates, _started, _finished, log = rig
    sock.fail_ids = {1}
    sock.inbound.put_nowait(mount())
    await asyncio.wait_for(ws_mod.handle_ws(sock), timeout=5)
    assert log == ["start:session.resume", "done:session.resume", "closed"]


@pytest.mark.asyncio
async def test_room_burst_cannot_bypass_fifo_capacity_during_mount(rig, canonical, monkeypatch, caplog):
    sock, gates, started, _finished, log = rig
    monkeypatch.setattr(ws_mod, "_WS_DISPATCH_QUEUE_MAX", 2)
    monkeypatch.setattr(ws_mod, "_WS_READER_PARK_DEADLINE_S", 0.2)
    gates["session.resume"] = gates["groups.state"] = asyncio.Event()
    started["groups.state"] = opening = asyncio.Event()
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(mount())
        sock.inbound.put_nowait(room_rpc(2, "groups.state"))
        await asyncio.wait_for(opening.wait(), timeout=3)
        for number in range(3, 6):
            sock.inbound.put_nowait(room_rpc(number, "groups.log"))
        await asyncio.wait_for(task, timeout=5)
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
    assert "stage=pending.put" in caplog.text and "head_method=groups.state" in caplog.text
    assert "start:groups.log" not in log
    assert set(log[-3:-1]) == {"cancel:session.resume", "cancel:groups.state"}
    assert log[-1] == "closed"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "method",
    [
        "session.interrupt",
        "session.redirect",
        "session.steer",
        "prompt.cancel",
        "prompt.replace_queued",
        "prompt.steer_queued",
        "prompt.send_queued_next",
    ],
)
async def test_control_verb_runs_while_a_long_handler_holds_the_lane(rig, method):
    sock, gates, started, _finished, log = rig
    gates["shell.exec"] = release = asyncio.Event()
    started["shell.exec"] = shell_started = asyncio.Event()
    started[method] = control_started = asyncio.Event()
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(rpc(1, "shell.exec"))
        await asyncio.wait_for(shell_started.wait(), timeout=2.0)

        sock.inbound.put_nowait(rpc(2, method))
        try:
            await asyncio.wait_for(control_started.wait(), timeout=2.0)
        except TimeoutError:
            pytest.fail(
                f"{method} stayed parked behind a slow handler until its caller's deadline would "
                f"expire; dispatch log: {log}"
            )
    finally:
        release.set()
        sock.inbound.put_nowait(None)
        await asyncio.wait_for(task, timeout=5.0)


@pytest.mark.asyncio
async def test_control_verbs_keep_arrival_order_among_themselves(rig):
    """The control lane must not reorder two corrections: Stop then redirect arrives in the
    order the user sent them."""
    sock, gates, started, finished, log = rig
    gates["shell.exec"] = release = asyncio.Event()
    started["shell.exec"] = shell_started = asyncio.Event()
    finished["session.redirect"] = redirect_done = asyncio.Event()
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(rpc(1, "shell.exec"))
        await asyncio.wait_for(shell_started.wait(), timeout=2.0)
        sock.inbound.put_nowait(rpc(2, "session.interrupt"))
        sock.inbound.put_nowait(rpc(3, "session.redirect"))
        await asyncio.wait_for(redirect_done.wait(), timeout=2.0)
        order = [entry for entry in log if entry.startswith(("start:session", "done:session"))]
        assert order == [
            "start:session.interrupt",
            "done:session.interrupt",
            "start:session.redirect",
            "done:session.redirect",
        ], order
    finally:
        release.set()
        sock.inbound.put_nowait(None)
        await asyncio.wait_for(task, timeout=5.0)


@pytest.mark.asyncio
async def test_control_reply_send_failure_ends_the_read_loop(rig):
    """A control verb whose reply cannot be written must still end the connection.

    The control lane sits outside the serial dispatcher, so unless it raises the same alarm a
    serial-lane or concurrent-read send failure raises, the read loop waits in ``receive_text()``
    with a dead lane behind it and every later control verb queues into a queue nothing drains —
    the user's Stop would hang instead of failing."""
    sock, _gates, _started, _finished, log = rig
    sock.fail_ids = {2}
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(rpc(2, "session.interrupt"))
        done, _pending = await asyncio.wait({task}, timeout=2.0)
        assert task in done, (
            "read loop still parked after a failed control reply (control lane swallowed "
            f"_SendFailed); dispatch log: {log!r}"
        )
    finally:
        sock.inbound.put_nowait(None)
        with contextlib.suppress(Exception):
            await asyncio.wait_for(task, timeout=5.0)


@pytest.mark.asyncio
async def test_mutations_still_serialise_behind_the_lane_owner(rig):
    """The exception is not a licence to reorder a session's writes: ``prompt.submit`` and
    ``session.mutate`` keep arrival order against each other on the control-free lane."""
    sock, gates, started, finished, log = rig
    gates["slash.exec"] = release = asyncio.Event()
    started["slash.exec"] = slash_started = asyncio.Event()
    finished["prompt.submit"] = submit_done = asyncio.Event()
    task = asyncio.create_task(ws_mod.handle_ws(sock))
    try:
        sock.inbound.put_nowait(rpc(1, "slash.exec"))
        await asyncio.wait_for(slash_started.wait(), timeout=2.0)
        sock.inbound.put_nowait(rpc(2, "prompt.submit"))
        sock.inbound.put_nowait(rpc(3, "gateway.ping"))
        await async_wait_until(
            lambda: any(frame.get("id") == 3 for frame in sock.sent),
            timeout=2.0,
            what="gateway.ping reply after prompt.submit was queued",
        )
        # Allow any eager scheduling to take effect before asserting prompt.submit waited.
        await asyncio.sleep(0)
        assert "start:prompt.submit" not in log, (
            "prompt.submit jumped the lane while a handler was in flight: session writes must "
            "stay ordered"
        )
        release.set()
        await asyncio.wait_for(submit_done.wait(), timeout=2.0)
        assert log.index("done:slash.exec") < log.index("start:prompt.submit"), log
    finally:
        release.set()
        sock.inbound.put_nowait(None)
        await asyncio.wait_for(task, timeout=5.0)

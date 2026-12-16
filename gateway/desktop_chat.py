"""Opt-in Desktop chat over the existing authenticated host connection.

Only explicit enrollment may create a peer. A poll can neither restore a
removed device nor change its allowed profiles. The gateway holds no local
gateway password, session history, or general-purpose RPC forwarding route.
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from pathlib import Path

from gateway.session_authorities import require_serving, served_profile_name
from gateway.session_identity import authenticated_principal_digest, is_authenticated_identity
from gateway.session_ingress_media import sniff_image_mime
from gateway.session_persistence import authority_persistence
from persistence.core.errors import AuthorityRefusal
from utils.files import atomic_json_write

_ONLINE = 45
_QUEUE = 35
_RUNNING = 360
_KEEP = 600
_VERSION = 2
_AVATAR_PREFIXES = {f"data:image/{kind};base64" for kind in ("png", "jpeg", "webp")}
_PEER_AVATAR_BYTES = 256 * 1024
_LIST_AVATAR_BYTES = 512 * 1024
_PROFILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}")
_KEY = re.compile(r"[a-f0-9]{32}")
_LOCK = threading.RLock()
_REGISTRIES: dict[Path, DesktopRegistry] = {}


def _label(value, size=96):
    return "".join(ch for ch in value if ch.isprintable()).strip()[:size] if isinstance(value, str) else ""


def _valid_avatar(value):
    if not isinstance(value, str) or len(value) > 32768:
        return False
    head, _, data = value.partition(",")
    if head not in _AVATAR_PREFIXES:
        return False
    try:
        raw = base64.b64decode(data, validate=True)
    except (ValueError, binascii.Error):
        return False
    return head == f"data:{sniff_image_mime(raw)};base64"


def _limit_avatars(bots, budget):
    """Keep labels and grants even if the optional thumbnails exceed the wire budget."""
    visible = []
    for bot in bots:
        size = len(bot.get("avatar", ""))  # validated data URLs are ASCII
        if size <= budget:
            budget -= size
            visible.append(bot)
        else:
            visible.append({"profile": bot["profile"], "title": bot["title"]})
    return visible, budget


def _valid_bots(rows, previous=()):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 64:
        return []
    saved = {bot["profile"]: bot for bot in previous}
    by_profile = {}
    for row in rows:
        name = row.get("profile") if isinstance(row, dict) else None
        if not isinstance(name, str) or not _PROFILE.fullmatch(name) or name in by_profile:
            return []
        before = saved.get(name, {})
        bot = {"profile": name, "title": _label(row.get("title")) or before.get("title", name)}
        avatar = row.get("avatar")
        if _valid_avatar(avatar):
            bot["avatar"] = avatar
        elif avatar != "" and "avatar" in before:
            bot["avatar"] = before["avatar"]
        by_profile[name] = bot
    # A heartbeat can refresh a label but can neither add a profile nor revoke the others.
    bots = [by_profile.get(name, old) for name, old in saved.items()] if previous else list(by_profile.values())
    return _limit_avatars(bots, _PEER_AVATAR_BYTES)[0]


def _digest(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


class DesktopRegistry:
    """One active owner per Hermes installation. A restart loses leases and
    in-flight messages, never causes a previously claimed turn to run again.
    """

    def __init__(self, path: Path):
        self.path = path
        self.peers = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        self.leases: dict[str, float] = {}
        self.listeners: dict[str, str] = {}
        self.turns: dict[str, dict] = {}

    def _save(self, peers):
        atomic_json_write(self.path, peers, mode=0o600)
        self.peers = peers

    def _expire(self, now):
        for key, t in list(self.turns.items()):
            age = now - t["start"]
            if age >= _KEEP:
                del self.turns[key]
            elif (t["state"] == "queued" and age >= _QUEUE) or (t["state"] == "running" and age >= _RUNNING):
                t["state"] = "expired" if t["state"] == "queued" else "unknown"
                t.pop("text", None)
                t.pop("partial", None)

    def _list(self, now, principal):
        rows = []
        for device, peer in self.peers.items():
            row = {"id": device, "name": peer["name"], "bots": peer["bots"], "lastSeen": peer["seen"],
                   "online": self.leases.get(device, 0) > now, "version": peer.get("version", 1)}
            if principal:
                # Cache partition only, not an access grant. Never expose a login id or the key digest.
                row["scope"] = hmac.new(bytes.fromhex(peer["digest"]), principal.encode(), "sha256").hexdigest()
            rows.append(row)
        # Favor reachable desktops without reshuffling the sidebar or dropping cached thumbnails.
        budget = _LIST_AVATAR_BYTES
        for row in sorted(rows, key=lambda r: r["online"], reverse=True):
            row["bots"], budget = _limit_avatars(row["bots"], budget)
        return {"state": "ok", "peers": rows}

    def call(self, params, *, now, wall, transport_id=None, principal=None):
        self._expire(now)
        op, device = params.get("op"), params.get("device")
        if not isinstance(op, str) or ("profile" in params and params["profile"] != "default"):
            return {"state": "invalid"}
        if op == "identify":
            from hermes_cli.install_identity import get_install_id
            return {"state": "ok", "install": get_install_id() or "", "version": _VERSION}
        if op == "list":
            return self._list(now, principal)
        if op == "enroll":
            name, bots = _label(params.get("name"), 48), _valid_bots(params.get("bots"))
            if not name or not bots or len(self.peers) >= 64:
                return {"state": "invalid"}
            key = secrets.token_hex(32)
            device = secrets.token_hex(16)
            self._save({**self.peers, device: {"digest": _digest(key), "name": name, "bots": bots, "seen": wall}})
            return {"state": "ok", "device": device, "key": key}

        if not isinstance(device, str) or device not in self.peers:
            return {"state": "removed"}
        peer = self.peers[device]
        if op in ("poll", "answer", "progress", "leave"):
            key = params.get("key")
            if not isinstance(key, str) or not hmac.compare_digest(peer["digest"], _digest(key)):
                return {"state": "removed"}
        if op in ("remove", "leave"):
            self._save({k: v for k, v in self.peers.items() if k != device})
            self.leases.pop(device, None)
            self.listeners.pop(device, None)
            self.turns = {k: v for k, v in self.turns.items() if v["device"] != device}
            return {"state": "removed"}
        if op == "poll":
            return self._poll(device, peer, params, now, wall, transport_id)

        rid = params.get("request")
        if not isinstance(rid, str) or not _KEY.fullmatch(rid):
            return {"state": "invalid"}
        if rid not in self.turns:
            if op != "send":
                return {"state": "unknown"}
            return self._enqueue(device, peer, rid, params, now)
        return self._update(self.turns[rid], device, op, params)

    def _poll(self, device, peer, params, now, wall, transport_id):
        version = params.get("version", 1)
        if version not in (1, _VERSION):
            return {"state": "invalid"}
        bots = _valid_bots(params.get("bots"), peer["bots"]) or peer["bots"]
        # Do not fsync every heartbeat. The lease and socket live only in memory.
        if abs(wall - peer["seen"]) >= 60 or version != peer.get("version", 1) or bots != peer["bots"]:
            self._save({**self.peers, device: {**peer, "seen": wall, "version": version, "bots": bots}})
        self.leases[device] = now + _ONLINE
        if version >= 2 and transport_id:
            self.listeners[device] = transport_id
        else:
            self.listeners.pop(device, None)
        for rid, t in self.turns.items():
            if t["device"] != device or t["state"] != "queued":
                continue
            # A downgraded client must never run a side chat on the canonical Bot Chat.
            if t["thread"] is not None and version < 2:
                continue
            t["state"] = "running"
            route = {"thread": t["thread"], "fresh": t["fresh"]} if t["thread"] else {}
            return {"state": "claimed", "request": rid, "target": t["target"], "text": t.pop("text"), **route}
        return {"state": "ok"}

    def _enqueue(self, device, peer, rid, params, now):
        if self.leases.get(device, 0) <= now:
            return {"state": "offline"}
        thread = params.get("thread")
        if "thread" in params or "fresh" in params:
            if peer.get("version", 1) < 2 or not isinstance(thread, str) or not _KEY.fullmatch(thread):
                return {"state": "invalid"}
        target, text = params.get("target"), params.get("text")
        if (not isinstance(text, str) or not text.strip() or len(text) > 8000 or text.lstrip().startswith("/")
                or not isinstance(target, str) or target not in {r["profile"] for r in peer["bots"]}):
            return {"state": "invalid"}
        if len(self.turns) >= 256 or any(
            v["device"] == device and v["target"] == target and v["state"] in ("queued", "running")
            for v in self.turns.values()
        ):
            return {"state": "busy"}
        self.turns[rid] = {"device": device, "start": now, "target": target, "state": "queued",
                           "thread": thread, "fresh": params.get("fresh") is True,
                           "text": text, "hash": _digest(text)}
        return {"state": "queued"}

    @staticmethod
    def _update(t, device, op, params):
        text = params.get("text")
        if device != t["device"] or op not in ("send", "status", "answer", "progress"):
            return {"state": "invalid"}
        if op == "send" and (t["target"] != params.get("target") or t["thread"] != params.get("thread")
                             or t["fresh"] != (params.get("fresh") is True)
                             or not isinstance(text, str) or t["hash"] != _digest(text)):
            return {"state": "invalid"}
        if t["state"] == "running" and op in ("answer", "progress"):
            if op == "answer" and params.get("failed") is True:
                t["state"] = "failed"
            elif not isinstance(text, str) or not text.strip() or len(text) > 65536:
                return {"state": "invalid"}
            elif op == "progress":
                t["partial"] = text
                return {"state": "running"}
            else:
                t.update(state="done", reply=text)
            t.pop("partial", None)
        if t["state"] == "running" and op == "status" and "partial" in t:
            return {"state": "running", "text": t["partial"]}
        return {"state": t["state"], **({"text": t["reply"]} if t["state"] == "done" else {})}


def _call(home, params, transport_id, principal):
    with _LOCK:
        if home not in _REGISTRIES:
            _REGISTRIES[home] = DesktopRegistry(home / "desktop-chat-peers.json")
        registry = _REGISTRIES[home]
        new = params.get("op") == "send" and params.get("request") not in registry.turns
        result = registry.call(params, now=time.monotonic(), wall=int(time.time()), transport_id=transport_id,
                               principal=principal)
        listener = registry.listeners.get(params["device"]) if new and result["state"] == "queued" else None
        return result, listener


async def desktop_chat(connection, params):
    require_serving(connection.authority)
    if not connection.host_scoped or not {"session:operator", "session:control", "session:submit",
                                          "session:read"}.issubset(connection.actor.capabilities):
        raise AuthorityRefusal("permission_denied")
    home = authority_persistence(connection.authority).scope.profile_dir
    if served_profile_name(home) != "default":
        raise AuthorityRefusal("permission_denied")
    from pydantic import ValidationError
    from tui_gateway.contracts.canonical import DesktopChatParams
    try:
        DesktopChatParams.model_validate(params, strict=True)
    except ValidationError:
        # Validation errors can quote message text and device credentials.
        raise AuthorityRefusal("invalid_params") from None
    principal = None
    if params["op"] == "list":
        identity = getattr(connection.transport, "auth_identity", None)
        if is_authenticated_identity(identity):
            principal = authenticated_principal_digest(identity)
    result, listener = await asyncio.to_thread(_call, Path(home), params, connection.actor.transport_id, principal)
    if listener:
        # The canonical socket dispatches writes in arrival order. A waiting poll would block
        # chat on that same socket. Notify only the credential holder, without message content.
        transport = connection.authority.events.get(listener)
        if transport is not None:
            from tui_gateway.server import _event_frame
            transport.write(_event_frame("desktop.chat.pending", "", {}))
    return result

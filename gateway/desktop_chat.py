"""Opt-in Desktop chat over the existing authenticated host connection.

Only explicit enrollment may create a peer. A poll can neither restore a
removed device nor change its allowed profiles. The gateway holds no local
gateway password, session history, or general-purpose RPC forwarding route.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from pathlib import Path

from gateway.session_authorities import require_serving, served_profile_name
from gateway.session_persistence import authority_persistence
from persistence.core.errors import AuthorityRefusal
from utils.files import atomic_json_write

_ONLINE = 45
_QUEUE = 35
_RUNNING = 360
_KEEP = 600
_PROFILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}")
_KEY = re.compile(r"[a-f0-9]{32}")
_LOCK = threading.RLock()
_REGISTRIES: dict[Path, "DesktopRegistry"] = {}


def _label(value, size=96):
    return "".join(ch for ch in value if ch.isprintable()).strip()[:size] if isinstance(value, str) else ""


def _valid_bots(rows):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 64:
        return []
    by_profile = {}
    for row in rows:
        name = row.get("profile") if isinstance(row, dict) else None
        if not isinstance(name, str) or not _PROFILE.fullmatch(name) or name in by_profile:
            return []
        by_profile[name] = {"profile": name, "title": _label(row.get("title")) or name}
    return list(by_profile.values())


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

    def call(self, params, *, now, wall):
        self._expire(now)
        op, device = params.get("op"), params.get("device")
        if not isinstance(op, str) or ("profile" in params and params["profile"] != "default"):
            return {"state": "invalid"}
        if op == "identify":
            from hermes_cli.install_identity import get_install_id
            return {"state": "ok", "install": get_install_id() or ""}
        if op == "list":
            return {"state": "ok", "peers": [
                {"id": k, "name": p["name"], "bots": p["bots"], "lastSeen": p["seen"],
                 "online": self.leases.get(k, 0) > now}
                for k, p in self.peers.items()
            ]}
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
        if op in ("poll", "answer", "leave"):
            key = params.get("key")
            if not isinstance(key, str) or not hmac.compare_digest(peer["digest"], _digest(key)):
                return {"state": "removed"}
        if op in ("remove", "leave"):
            self._save({k: v for k, v in self.peers.items() if k != device})
            self.leases.pop(device, None)
            self.turns = {k: v for k, v in self.turns.items() if v["device"] != device}
            return {"state": "removed"}
        if op == "poll":
            # Don't fsync on every tick. Persist at most one timestamp per minute.
            if abs(wall - peer["seen"]) >= 60:
                self._save({**self.peers, device: {**peer, "seen": wall}})
            self.leases[device] = now + _ONLINE
            for rid, t in self.turns.items():
                if t["device"] == device and t["state"] == "queued":
                    t["state"] = "running"
                    return {"state": "claimed", "request": rid, "target": t["target"], "text": t.pop("text")}
            return {"state": "ok"}

        rid = params.get("request")
        if not isinstance(rid, str) or not _KEY.fullmatch(rid):
            return {"state": "invalid"}
        t = self.turns.get(rid)
        if t is None:
            if op != "send":
                return {"state": "unknown"}
            if self.leases.get(device, 0) <= now:
                return {"state": "offline"}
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
                               "text": text, "hash": _digest(text)}
            return {"state": "queued"}

        if (device != t["device"] or op not in ("send", "status", "answer")
                or (op == "send" and (t["target"] != params.get("target")
                                      or not isinstance(params.get("text"), str)
                                      or t["hash"] != _digest(params["text"])))):
            return {"state": "invalid"}
        if op == "answer" and t["state"] == "running":
            reply = params.get("text")
            if params.get("failed") is True:
                t["state"] = "failed"
            elif not isinstance(reply, str) or not reply.strip() or len(reply) > 65536:
                return {"state": "invalid"}
            else:
                t.update(state="done", reply=reply)
        return {"state": t["state"], **({"text": t["reply"]} if t["state"] == "done" else {})}


def _call(home, params):
    with _LOCK:
        if home not in _REGISTRIES:
            _REGISTRIES[home] = DesktopRegistry(home / "desktop-chat-peers.json")
        return _REGISTRIES[home].call(params, now=time.monotonic(), wall=int(time.time()))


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
    return await asyncio.to_thread(_call, Path(home), params)

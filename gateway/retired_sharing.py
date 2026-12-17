"""Retire only the default gateway's obsolete Desktop pairing registry."""

from __future__ import annotations

import json
import os
import re
import stat
from pathlib import Path

from hermes_constants import get_default_hermes_root

# The old registry accepted up to 64 devices with 256 KiB of thumbnails each.
_MAX_BYTES = 24 * 1024 * 1024


def _unique_fields(pairs: list) -> dict:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate field")
    return obj


def _bot(row: object) -> bool:
    if not isinstance(row, dict) or row.keys() - {"profile", "title", "avatar"}:
        return False
    profile, title = row.get("profile"), row.get("title")
    if not (isinstance(profile, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}", profile)
            and isinstance(title, str) and 1 <= len(title) <= 96):
        return False
    avatar = row.get("avatar")
    return "avatar" not in row or (
        isinstance(avatar, str) and len(avatar) <= 32768
        and bool(re.fullmatch(r"data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}", avatar))
    )


def _pair(row: object) -> bool:
    if not isinstance(row, dict) or row.keys() - {"digest", "name", "bots", "seen", "version"}:
        return False
    digest, name, bots = row.get("digest"), row.get("name"), row.get("bots")
    version = row.get("version", 1)
    return (
        isinstance(digest, str) and bool(re.fullmatch(r"[a-f0-9]{64}", digest))
        and isinstance(name, str) and 1 <= len(name) <= 48
        and type(row.get("seen")) is int and type(version) is int and version in (1, 2)
        and isinstance(bots, list) and 1 <= len(bots) <= 64 and all(map(_bot, bots))
    )


def _same_file(original: os.stat_result, current: os.stat_result) -> bool:
    return (os.path.samestat(original, current) and current.st_nlink == 1
            and original.st_size == current.st_size and original.st_mtime_ns == current.st_mtime_ns)


def retire_desktop_sharing(home: Path) -> bool:
    """Best effort, no directory scan. Keep any unfamiliar or changing file."""
    try:
        if not home.is_absolute() or home == home.parent or home != get_default_hermes_root():
            return False
        path = home / "desktop-chat-peers.json"
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > _MAX_BYTES
                or path.resolve(strict=True) != path):
            return False
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        with os.fdopen(os.open(path, flags), "rb") as stream:
            if not _same_file(info, os.fstat(stream.fileno())):
                return False
            data = json.loads(stream.read(info.st_size + 1).decode("utf-8"), object_pairs_hook=_unique_fields)
        if not isinstance(data, dict) or len(data) > 64:
            return False
        if not all(re.fullmatch(r"[a-f0-9]{32}", key) and _pair(row) for key, row in data.items()):
            return False
        if not _same_file(info, path.lstat()) or path.resolve(strict=True) != path:
            return False
        path.unlink()
        return True
    except (OSError, ValueError, RuntimeError):
        return False

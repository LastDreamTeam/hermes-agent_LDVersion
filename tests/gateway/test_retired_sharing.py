"""The retired sharing registry never contained sessions or native gateway credentials."""

import json

import pytest

from gateway.retired_sharing import retire_desktop_sharing


@pytest.fixture
def home(tmp_path, monkeypatch):
    root = tmp_path.resolve() / "hermes"
    root.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(root))
    return root


def _registry(home):
    path = home / "desktop-chat-peers.json"
    row = {"name": "Desktop", "seen": 123, "digest": "b" * 64,
           "bots": [{"profile": "bot-1", "title": "工作"}]}
    path.write_text(json.dumps({"a" * 32: row, "c" * 32: {**row, "version": 2}}), encoding="utf-8")
    return path


def test_only_default_registry_is_removed(home):
    target = _registry(home)
    profile = home / "profiles" / "bot-1"
    profile.mkdir(parents=True)
    keep = _registry(profile)
    sessions = home / "state.db"
    sessions.write_bytes(b"original")
    assert not retire_desktop_sharing(profile)
    assert retire_desktop_sharing(home)
    assert not target.exists()
    assert not retire_desktop_sharing(home)
    assert keep.exists() and sessions.read_bytes() == b"original"


@pytest.mark.parametrize("change", [
    {"messages": ["private"]}, {"version": 3}, {"digest": "malformed"},
    {"bots": [{"profile": "a", "title": "t", "session": "s"}]},
])
def test_unknown_registry_data_is_kept(home, change):
    path = _registry(home)
    data = json.loads(path.read_text(encoding="utf-8"))
    data["a" * 32].update(change)
    path.write_text(json.dumps(data), encoding="utf-8")
    assert not retire_desktop_sharing(home)
    assert json.loads(path.read_text(encoding="utf-8")) == data


def test_refuses_linked_or_malformed_files(home):
    path = _registry(home)
    outside = home.parent / "outside.json"
    outside.hardlink_to(path)
    assert not retire_desktop_sharing(home)
    assert path.exists()
    outside.unlink()
    path.write_text("{", encoding="utf-8")
    assert not retire_desktop_sharing(home)
    assert path.read_text(encoding="utf-8") == "{"


def test_registry_replaced_during_validation_is_not_unlinked(home, monkeypatch):
    from gateway import retired_sharing

    path = _registry(home)
    original = retired_sharing._pair

    def replace_during_check(row):
        path.write_bytes(b"replacement")
        return original(row)

    monkeypatch.setattr(retired_sharing, "_pair", replace_during_check)
    assert not retire_desktop_sharing(home)
    assert path.read_bytes() == b"replacement"

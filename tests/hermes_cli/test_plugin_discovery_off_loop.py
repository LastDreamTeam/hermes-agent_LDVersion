"""Plugin discovery must stay off the event loop.

The gateway skips the CLI's background discovery (``hermes_cli/main.py``'s
chat-runs-at-gateway fast path), so before the bootstrap prefetch the first
on-loop consumer paid the whole scan — plugin directory walks plus imports,
seconds under memory pressure — on the loop. These tests pin the pieces:

* a warm registry avoids a sweep and thread hop;
* a sync late consumer joins an in-flight background scan instead of racing a
  second full sweep;
* the async accessors discover in a worker thread, never the loop thread, and
  resolve exactly like their sync twins;
* a reader must not see a partial registry during a cold scan.
"""

import asyncio
import threading

from hermes_cli.plugins import PluginManager


def _fresh_manager(monkeypatch) -> PluginManager:
    """Replace the module-level manager singleton with a fresh, not-yet-discovered one."""
    from hermes_cli import plugins as plugins_mod

    fresh = PluginManager()
    monkeypatch.setattr(plugins_mod, "get_plugin_manager", lambda: fresh)
    return fresh


def test_warm_registry_skips_discovery_and_lock(monkeypatch):
    from hermes_cli import plugins as plugins_mod

    fresh = _fresh_manager(monkeypatch)
    fresh._discovered = True

    def _no_scan(force=False):
        raise AssertionError("a warm registry must not run a sweep")

    monkeypatch.setattr(fresh, "discover_and_load", _no_scan)
    assert plugins_mod._ensure_plugins_discovered() is fresh


def test_sync_late_consumer_joins_inflight_background_scan(monkeypatch):
    from hermes_cli import plugins as plugins_mod

    fresh = _fresh_manager(monkeypatch)
    done = threading.Event()
    joining = threading.Event()
    original = plugins_mod._join_background_discovery

    def join():
        joining.set()
        return original()

    def _scan():
        assert joining.wait(5)
        fresh._discovered = True
        done.set()

    thread = threading.Thread(target=_scan, name="plugin-discovery", daemon=True)
    monkeypatch.setattr(plugins_mod, "_join_background_discovery", join)
    monkeypatch.setattr(plugins_mod, "_background_discovery_thread", thread)
    thread.start()

    manager = plugins_mod._ensure_plugins_discovered()
    assert manager is fresh
    assert done.is_set(), "the consumer must join the in-flight background scan"
    assert not thread.is_alive()


def test_async_cold_registry_discovers_off_loop(monkeypatch):
    from hermes_cli import plugins as plugins_mod

    fresh = _fresh_manager(monkeypatch)
    threads: list[str] = []

    def _spy(force=False):
        threads.append(threading.current_thread().name)
        fresh._discovered = True

    monkeypatch.setattr(plugins_mod, "discover_plugins", _spy)
    manager = asyncio.run(plugins_mod._ensure_plugins_discovered_async())
    assert manager is fresh
    assert threads, "a cold registry must be discovered"
    assert threads[0] != threading.main_thread().name, "discovery ran on the loop thread"


def test_async_warm_registry_needs_no_thread_hop(monkeypatch):
    from hermes_cli import plugins as plugins_mod

    fresh = _fresh_manager(monkeypatch)
    fresh._discovered = True

    def _spy(force=False):
        raise AssertionError("a warm registry must return without a thread hop")

    monkeypatch.setattr(plugins_mod, "discover_plugins", _spy)
    assert asyncio.run(plugins_mod._ensure_plugins_discovered_async()) is fresh


def test_registered_plugin_command_async_matches_sync(monkeypatch):
    from hermes_cli import plugins as plugins_mod

    fresh = _fresh_manager(monkeypatch)
    fresh._discovered = True  # warm: the async twins take the fast path

    def _handler():
        return "ran"

    fresh._plugin_commands["my-tool"] = {"handler": _handler, "description": "d", "plugin": "p"}

    assert asyncio.run(plugins_mod.registered_plugin_command_async("my_tool")) == "my-tool"
    assert plugins_mod.registered_plugin_command("my_tool") == "my-tool"
    assert asyncio.run(plugins_mod.get_plugin_command_handler_async("my-tool")) is _handler
    assert asyncio.run(plugins_mod.get_plugin_command_handler_async("missing")) is None


def test_plugin_lookup_waits_off_loop_for_a_partial_registry(monkeypatch):
    from hermes_cli import plugins

    fresh = _fresh_manager(monkeypatch)
    scanning, joining = threading.Event(), threading.Event()

    def scan():
        with fresh._discovery_lock:
            fresh._discovered = True
            scanning.set()
            assert joining.wait(5)
            fresh._plugin_commands["ready"] = {"handler": str}

    def discover(force=False):
        assert threading.current_thread() is not threading.main_thread()
        joining.set()
        fresh.discover_and_load(force=force)

    worker = threading.Thread(target=scan, daemon=True)
    monkeypatch.setattr(plugins, "discover_plugins", discover)
    worker.start()
    assert scanning.wait(5)
    assert asyncio.run(plugins.get_plugin_command_handler_async("ready")) is str
    worker.join(5)
    assert not worker.is_alive()


def test_secondary_does_not_join_the_launch_profiles_scan(monkeypatch):
    from hermes_cli import plugins

    launch = PluginManager()
    _fresh_manager(monkeypatch)
    release = threading.Event()
    worker = threading.Thread(target=release.wait, daemon=True)
    worker.plugin_manager = launch
    monkeypatch.setattr(plugins, "_background_discovery_thread", worker)
    worker.start()
    try:
        assert plugins._join_background_discovery(timeout=0) is False
    finally:
        release.set()
        worker.join(5)

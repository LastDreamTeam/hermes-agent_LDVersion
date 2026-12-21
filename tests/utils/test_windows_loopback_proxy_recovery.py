"""Tests for Windows stale loopback proxy recovery and Tailscale proxy bypass (Issue #63)."""

from __future__ import annotations

import json
import os
import socket
import threading
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

import httpx
import pytest
from jwt.exceptions import PyJWKClientConnectionError

from agent.proxy_bypass import is_tailscale_host, should_bypass_proxy
from hermes_cli.auth_nous import fetch_nous_models
from hermes_cli.source_check import _request_with
from plugins.dashboard_auth._shared import exchange_token, make_jwks_client
from utils.env import refresh_stale_windows_loopback_proxy


def _reserve_closed_loopback_port() -> int:
    """Bind an ephemeral loopback port and close it immediately so TCP connect returns ECONNREFUSED."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class _LoopbackProxyServer:
    """Minimal loopback HTTP proxy returning JSON payloads for proxy-recovery tests."""

    def __init__(self, body: bytes):
        self.body = body
        self.seen: list[tuple[str, str]] = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                outer.seen.append(("GET", self.path))
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(outer.body)

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length:
                    self.rfile.read(length)
                outer.seen.append(("POST", self.path))
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(outer.body)

            def log_message(self, format, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class TestRefreshStaleWindowsLoopbackProxy:
    def test_switches_real_refused_loopback_proxy_to_live_listener(self):
        dead_port = _reserve_closed_loopback_port()
        live = _LoopbackProxyServer(b'{"ok":true}')
        try:
            env = {
                "HTTP_PROXY": f"http://127.0.0.1:{dead_port}",
                "HTTPS_PROXY": f"http://127.0.0.1:{dead_port}",
                "NO_PROXY": "localhost,127.0.0.1",
            }
            switched = refresh_stale_windows_loopback_proxy(
                env=env,
                is_windows=True,
                read_system_proxy=lambda: f"http://127.0.0.1:{live.port}",
            )
            assert switched == (f"127.0.0.1:{dead_port}", f"127.0.0.1:{live.port}")
            assert env["HTTP_PROXY"] == f"http://127.0.0.1:{live.port}"
            assert env["HTTPS_PROXY"] == f"http://127.0.0.1:{live.port}"
            assert env["NO_PROXY"] == "localhost,127.0.0.1"
        finally:
            live.close()

    def test_keeps_live_explicit_loopback_proxy_untouched(self):
        first = _LoopbackProxyServer(b"{}")
        second = _LoopbackProxyServer(b"{}")
        try:
            env = {"HTTPS_PROXY": f"http://127.0.0.1:{first.port}"}
            switched = refresh_stale_windows_loopback_proxy(
                env=env,
                is_windows=True,
                read_system_proxy=lambda: f"http://127.0.0.1:{second.port}",
            )
            assert switched is None
            assert env["HTTPS_PROXY"] == f"http://127.0.0.1:{first.port}"
        finally:
            first.close()
            second.close()

    @pytest.mark.parametrize(
        "env",
        [
            {"HTTPS_PROXY": "http://user:secret@127.0.0.1:18080"},
            {"HTTPS_PROXY": "http://corp.proxy:8080"},
            {"HTTPS_PROXY": "socks5://127.0.0.1:18080"},
            {"HTTPS_PROXY": "http://127.0.0.1:18080", "HTTP_PROXY": "http://corp.proxy:8080"},
            {"HTTPS_PROXY": "http://127.0.0.1:18080", "NO_PROXY": "*"},
            {},
        ],
    )
    def test_never_overrides_authenticated_remote_mixed_wildcard_or_empty_env(self, env):
        snapshot = dict(env)
        called = []
        switched = refresh_stale_windows_loopback_proxy(
            env=env,
            is_windows=True,
            read_system_proxy=lambda: (called.append(True), "http://127.0.0.1:10808")[1],
            probe_listener=lambda _h, _p: "refused",
        )
        assert switched is None
        assert env == snapshot
        assert called == []

    def test_noop_on_non_windows(self):
        env = {"HTTPS_PROXY": "http://127.0.0.1:18080"}
        switched = refresh_stale_windows_loopback_proxy(
            env=env,
            is_windows=False,
            read_system_proxy=lambda: "http://127.0.0.1:10808",
            probe_listener=lambda _h, port: "refused" if port == 18080 else "open",
        )
        assert switched is None
        assert env["HTTPS_PROXY"] == "http://127.0.0.1:18080"

    def test_never_falls_back_to_direct_when_replacement_missing_or_closed(self):
        dead_a = _reserve_closed_loopback_port()
        dead_b = _reserve_closed_loopback_port()
        for reader in (lambda: None, lambda: f"http://127.0.0.1:{dead_b}"):
            env = {"HTTPS_PROXY": f"http://127.0.0.1:{dead_a}"}
            switched = refresh_stale_windows_loopback_proxy(
                env=env,
                is_windows=True,
                read_system_proxy=reader,
            )
            assert switched is None
            assert env["HTTPS_PROXY"] == f"http://127.0.0.1:{dead_a}"


class TestCallSiteRetryRecovery:
    def test_exchange_token_retries_once_after_stale_proxy_refresh(self, monkeypatch):
        dead_port = _reserve_closed_loopback_port()
        live = _LoopbackProxyServer(
            json.dumps({"access_token": "tok-new", "token_type": "bearer"}).encode()
        )
        try:
            for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
                monkeypatch.delenv(key, raising=False)
            monkeypatch.setenv("HTTP_PROXY", f"http://127.0.0.1:{dead_port}")
            monkeypatch.setenv("NO_PROXY", "")
            monkeypatch.setattr("utils.env.sys.platform", "win32")
            monkeypatch.setattr("utils.env._read_windows_live_http_proxy", lambda: f"http://127.0.0.1:{live.port}")
            monkeypatch.setattr("utils.env._WIN_PROXY_LAST_MISS", None)

            token, payload = exchange_token(
                "http://portal.example.test/api/oauth/token",
                {"grant_type": "refresh_token"},
                bad_request_exc=RuntimeError,
                idp="Nous",
                endpoint="Portal token endpoint",
                token_key="access_token",
                missing_msg="missing access_token",
            )
            assert token == "tok-new"
            assert payload["access_token"] == "tok-new"
            assert os.environ["HTTP_PROXY"] == f"http://127.0.0.1:{live.port}"
            assert live.seen == [("POST", "http://portal.example.test/api/oauth/token")]
        finally:
            live.close()

    def test_jwks_client_recovers_without_entering_backoff(self, monkeypatch):
        client = make_jwks_client("https://portal.example.test/.well-known/jwks.json")
        attempts = {"n": 0}

        def fake_super_fetch(self):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise PyJWKClientConnectionError("Connection refused")
            return {"keys": []}

        with patch("jwt.PyJWKClient.fetch_data", fake_super_fetch), patch(
            "plugins.dashboard_auth._shared.refresh_stale_windows_loopback_proxy",
            return_value=("127.0.0.1:18080", "127.0.0.1:10808"),
        ):
            data = client.fetch_data()
        assert data == {"keys": []}
        assert attempts["n"] == 2
        assert client._retry_at == 0.0

    def test_nous_http_client_retries_once_after_stale_proxy_refresh(self, monkeypatch):
        dead_port = _reserve_closed_loopback_port()
        live = _LoopbackProxyServer(json.dumps({"data": [{"id": "nous/recovered"}]}).encode())
        try:
            for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
                monkeypatch.delenv(key, raising=False)
            monkeypatch.setenv("HTTP_PROXY", f"http://127.0.0.1:{dead_port}")
            monkeypatch.setenv("NO_PROXY", "")
            monkeypatch.setattr("utils.env.sys.platform", "win32")
            monkeypatch.setattr("utils.env._read_windows_live_http_proxy", lambda: f"http://127.0.0.1:{live.port}")
            monkeypatch.setattr("utils.env._WIN_PROXY_LAST_MISS", None)

            models = fetch_nous_models(inference_base_url="http://inference.example.test/v1", api_key="bearer-x")
            assert models == ["nous/recovered"]
            assert os.environ["HTTP_PROXY"] == f"http://127.0.0.1:{live.port}"
            assert live.seen == [("GET", "http://inference.example.test/v1/models")]
        finally:
            live.close()

    def test_source_check_request_retries_once_after_stale_proxy_refresh(self, monkeypatch):
        attempts = {"n": 0}

        class _FakeResp:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, _limit):
                return b'{"sha":"abc123"}'

        def fake_urlopen(req, timeout=10):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise urllib.error.URLError(ConnectionRefusedError("refused"))
            return _FakeResp()

        with patch("urllib.request.urlopen", side_effect=fake_urlopen), patch(
            "utils.env.refresh_stale_windows_loopback_proxy",
            return_value=("127.0.0.1:18080", "127.0.0.1:10808"),
        ):
            body = _request_with("https://api.github.com/repos/example/repo/commits/main_ld", "application/json", None)
        assert body == '{"sha":"abc123"}'
        assert attempts["n"] == 2


class TestTailscaleProxyBypass:
    @pytest.mark.parametrize(
        "host",
        [
            "my-pc.tailnet-example.ts.net",
            "https://my-pc.tailnet-example.ts.net/api/health",
            "100.64.0.1",
            "100.100.100.100",
            "100.127.255.254",
            "https://100.64.10.20:9120",
        ],
    )
    def test_tailscale_targets_always_bypass_proxy(self, monkeypatch, host):
        monkeypatch.delenv("NO_PROXY", raising=False)
        monkeypatch.delenv("no_proxy", raising=False)
        assert should_bypass_proxy(host)

    @pytest.mark.parametrize(
        "host",
        [
            "ts.net",
            "evil-ts.net",
            "100.63.255.255",
            "100.128.0.1",
            "portal.nousresearch.com",
        ],
    )
    def test_non_tailscale_targets_are_not_bypassed(self, monkeypatch, host):
        monkeypatch.delenv("NO_PROXY", raising=False)
        monkeypatch.delenv("no_proxy", raising=False)
        assert not is_tailscale_host(host)
        assert not should_bypass_proxy(host)

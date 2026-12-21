"""Environment values: truthy strings, numeric env vars, and proxy env var normalization."""

import errno
import ipaddress
import logging
import os
import re
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from typing import Any, Callable, Mapping, MutableMapping

_log = logging.getLogger(__name__)
_PROXY_ENV_UPPER = frozenset({"HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"})
_WIN_PROXY_PROBE_TIMEOUT_SEC = 2.5
_WIN_PROXY_NEGATIVE_COOLDOWN_SEC = 5.0
_WIN_PROXY_LOCK = threading.Lock()
_WIN_PROXY_LAST_MISS: tuple[str, str, float] | None = None
_CONNREFUSED_ERRNOS = frozenset(
    code for code in (getattr(errno, "ECONNREFUSED", None), getattr(errno, "WSAECONNREFUSED", None), 10061)
    if code is not None
)


TRUTHY_STRINGS = frozenset({"1", "true", "yes", "on"})


def is_truthy_value(value: Any, default: bool = False) -> bool:
    """Coerce bool-ish values using the project's shared truthy string set."""
    if value is None:
        return default
    if isinstance(value, str):
        return value.strip().lower() in TRUTHY_STRINGS
    return bool(value)


def env_var_enabled(name: str, default: str = "") -> bool:
    """Return True when an environment variable is set to a truthy value."""
    return is_truthy_value(os.getenv(name, default), default=False)


def _env_number(key: str, default, cast):
    raw = os.getenv(key, "").strip()
    try:
        return cast(raw) if raw else default
    except (ValueError, TypeError):
        return default


def env_int(key: str, default: int = 0) -> int:
    """Read an environment variable as an integer, with fallback."""
    return _env_number(key, default, int)


def env_float(key: str, default: float = 0.0) -> float:
    """Read an environment variable as a float, with fallback."""
    return _env_number(key, default, float)


_PROXY_ENV_KEYS = ("HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "https_proxy", "http_proxy", "all_proxy")
_NO_PROXY_ENV_KEYS = ("NO_PROXY", "no_proxy")


def normalize_proxy_url(proxy_url: str | None) -> str | None:
    """Normalize proxy URLs for httpx/aiohttp: WSL/Clash export ``socks://``, httpx needs ``socks5://``.

    A bare ``host:port`` (``HTTPS_PROXY=proxy.corp:3128``) means ``http://host:port``, as curl,
    requests and httpx's own env reader take it; an explicit ``proxy=`` refuses it as an unknown
    scheme."""
    candidate = str(proxy_url or "").strip()
    if candidate.lower().startswith("socks://"):
        return f"socks5://{candidate[len('socks://'):]}"
    if candidate and "://" not in candidate:
        return f"http://{candidate}"
    return candidate or None


def _bare_ipv6_literal(entry: str) -> str | None:
    """The bare IPv6 literal a NO_PROXY entry should become, or None when the entry is not an
    IPv6 form httpx cannot compile (``[::1]``, ``[::1]:8080``, ``[2001:db8::1]/64``, ``::1/128``).

    httpx 0.28.1's ``get_environment_proxies`` routes bracketed entries through its wildcard
    branch (``all://*[::1]`` → ``InvalidURL: Invalid port`` at ``Client.__init__``) and cannot
    compile IPv6 CIDR bypasses at all, so both degrade to the bare literal — which httpx compiles
    into a working ``all://[<v6>]`` bypass and urllib, requests and ``agent.proxy_bypass`` all
    understand. A ``[<v6>]:port`` entry loses its port: httpx has no port-scoped IPv6 bypass form,
    and the portless literal still bypasses every port (the operator's intent superset). Bracketed
    or CIDR IPv4 is left alone (httpx compiles those forms fine).
    """
    import ipaddress

    candidate = str(entry or "").strip()
    m = (re.fullmatch(r"\[([0-9A-Fa-f:.]+)\](?:[/:].*)?", candidate)
         or re.fullmatch(r"([0-9A-Fa-f:.]+)/\d+", candidate))
    if not m:
        return None
    try:
        ip = ipaddress.ip_address(m.group(1))
    except ValueError:
        return None  # bracketed junk: httpx's wildcard branch compiles it; not ours to touch
    return m.group(1) if ip.version == 6 else None


def sanitize_no_proxy_entries(no_proxy_value: str | None) -> str:
    """Rewrite NO_PROXY entries httpx 0.28.1 cannot compile into the equivalent bare-IPv6 forms.

    Every other entry passes through verbatim, and the original string is returned byte-stable
    when nothing needed rewriting (an env without bracketed/CIDR IPv6 entries is untouched).
    """
    raw = str(no_proxy_value or "")
    entries = [part for part in re.split(r"[\s,]+", raw.strip()) if part]
    if not entries or "*" in entries:  # a wildcard bypasses everything; httpx returns no mounts
        return raw
    rewritten: list[str] = []
    for entry in entries:
        bare = _bare_ipv6_literal(entry)
        if bare is None:
            rewritten.append(entry)  # not ours to touch: IPv4, IPv4 CIDR, domains, junk
        elif bare not in rewritten:
            rewritten.append(bare)
    if rewritten == entries:
        return raw
    return ",".join(rewritten)


def normalize_proxy_env_vars() -> None:
    """Rewrite supported proxy env vars to canonical URL forms in-place."""
    for key in _PROXY_ENV_KEYS:
        value = os.getenv(key, "")
        normalized = normalize_proxy_url(value)
        if normalized and normalized != value:
            os.environ[key] = normalized
    for key in _NO_PROXY_ENV_KEYS:
        value = os.getenv(key)
        if value:
            sanitized = sanitize_no_proxy_entries(value)
            if sanitized != value:
                os.environ[key] = sanitized


def _plain_loopback_http_proxy(raw: str | None) -> tuple[str, int, str] | None:
    """Return ``(host, port, canonical_url)`` only for a plain, credential-free loopback HTTP
    proxy URL (``http://127.0.0.1:<port>``, ``http://localhost:<port>``, ``http://[::1]:<port>``).

    Authenticated, remote, SOCKS, HTTPS-proxy or path/query-bearing values return ``None`` so
    automatic recovery never alters non-loopback or credentialed proxy configurations.
    """
    normalized = normalize_proxy_url(raw)
    if not normalized:
        return None
    try:
        parsed = urllib.parse.urlsplit(normalized)
        port = parsed.port
    except ValueError:
        return None
    if (
        parsed.scheme.lower() != "http"
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
        or port is None
    ):
        return None
    host = (parsed.hostname or "").lower()
    if host not in ("127.0.0.1", "localhost", "::1"):
        return None
    formatted_host = "[::1]" if host == "::1" else host
    return host, port, f"http://{formatted_host}:{port}"


def _loopback_listener_state(host: str, port: int, timeout: float = _WIN_PROXY_PROBE_TIMEOUT_SEC) -> str:
    """Probe a local loopback TCP port and classify as ``open``, ``refused``, or ``unknown``.

    Only an explicit connection-refused error proves the old listener is gone; timeouts or policy
    errors return ``unknown`` so recovery does not guess.
    """
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return "open"
    except ConnectionRefusedError:
        return "refused"
    except OSError as exc:
        if exc.errno in _CONNREFUSED_ERRNOS or getattr(exc, "winerror", None) in _CONNREFUSED_ERRNOS:
            return "refused"
        return "unknown"


def _read_windows_live_http_proxy() -> str | None:
    """Read the current live Windows system/user HTTP(S) proxy from the Windows Registry.

    Prefers WinINet Internet Settings (``urllib.request.getproxies_registry``) which proxy clients
    such as v2rayN and Clash Verge update immediately on port switch; falls back to live
    ``HKCU\\Environment`` proxy entries when WinINet has no proxy enabled.
    """
    try:
        registry_proxies = urllib.request.getproxies_registry()
    except Exception:
        registry_proxies = {}
    for scheme in ("https", "http"):
        candidate = (registry_proxies.get(scheme) or "").strip()
        if candidate:
            return candidate
    if sys.platform != "win32":
        return None
    try:
        import winreg  # Windows-only stdlib module

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            for name in ("HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"):
                try:
                    value, _ = winreg.QueryValueEx(key, name)
                except FileNotFoundError:
                    continue
                if isinstance(value, str) and value.strip():
                    return value.strip()
    except Exception:
        return None
    return None


def _no_proxy_has_wildcard(env: Mapping[str, str]) -> bool:
    for key, value in env.items():
        if key.upper() == "NO_PROXY" and value:
            if "*" in [part for part in re.split(r"[\s,]+", value.strip()) if part]:
                return True
    return False


def refresh_stale_windows_loopback_proxy(
    *,
    env: MutableMapping[str, str] | None = None,
    is_windows: bool | None = None,
    read_system_proxy: Callable[[], str | None] | None = None,
    probe_listener: Callable[[str, int], str] | None = None,
    cooldown_seconds: float = _WIN_PROXY_NEGATIVE_COOLDOWN_SEC,
) -> tuple[str, str] | None:
    """Recover a long-lived Windows process whose env proxy points at a refused loopback port.

    When every set ``HTTP(S)_PROXY``/``ALL_PROXY`` entry points at the same plain, credential-free
    loopback HTTP listener that now explicitly refuses TCP connections (``ECONNREFUSED`` /
    ``WSAECONNREFUSED``), and Windows currently advertises a different live loopback HTTP proxy,
    rewrites those stale env entries in-place to the live listener and returns
    ``(old_host_port, new_host_port)``.

    Never alters non-Windows environments, authenticated/remote/mixed proxies, ``NO_PROXY=*``
    setups, or environments without a confirmed live replacement (never falls back to direct).
    """
    global _WIN_PROXY_LAST_MISS

    on_windows = (sys.platform == "win32") if is_windows is None else is_windows
    if not on_windows:
        return None
    target_env: MutableMapping[str, str] = os.environ if env is None else env
    if _no_proxy_has_wildcard(target_env):
        return None

    active_keys = [
        key for key, value in list(target_env.items())
        if key.upper() in _PROXY_ENV_UPPER and str(value or "").strip()
    ]
    if not active_keys:
        return None

    parsed_entries = [_plain_loopback_http_proxy(target_env[key]) for key in active_keys]
    if any(entry is None for entry in parsed_entries):
        return None
    first = parsed_entries[0]
    assert first is not None
    old_host, old_port, old_url = first
    if any(entry is None or entry[2] != old_url for entry in parsed_entries):
        return None

    reader = _read_windows_live_http_proxy if read_system_proxy is None else read_system_proxy
    candidate = _plain_loopback_http_proxy(reader())
    if candidate is None:
        return None
    new_host, new_port, new_url = candidate
    if new_url == old_url:
        return None

    use_default_cache = env is None and probe_listener is None and read_system_proxy is None
    now = time.monotonic()
    with _WIN_PROXY_LOCK:
        if use_default_cache and _WIN_PROXY_LAST_MISS is not None:
            miss_old, miss_new, expires_at = _WIN_PROXY_LAST_MISS
            if miss_old == old_url and miss_new == new_url and now < expires_at:
                return None

        probe = _loopback_listener_state if probe_listener is None else probe_listener
        if probe(old_host, old_port) != "refused" or probe(new_host, new_port) != "open":
            if use_default_cache and cooldown_seconds > 0:
                _WIN_PROXY_LAST_MISS = (old_url, new_url, now + cooldown_seconds)
            return None

        # Re-check env under the lock before mutating so concurrent callers see a clean switch.
        updated = False
        for key in list(target_env.keys()):
            if key.upper() in _PROXY_ENV_UPPER:
                current = _plain_loopback_http_proxy(target_env.get(key))
                if current is not None and current[2] == old_url:
                    target_env[key] = new_url
                    updated = True
        if use_default_cache:
            _WIN_PROXY_LAST_MISS = None

    if not updated:
        return None
    old_hp = f"{'[::1]' if old_host == '::1' else old_host}:{old_port}"
    new_hp = f"{'[::1]' if new_host == '::1' else new_host}:{new_port}"
    _log.warning(
        "Windows stale loopback proxy %s refused connection; switched process proxy env to live system proxy %s",
        old_hp, new_hp,
    )
    return old_hp, new_hp

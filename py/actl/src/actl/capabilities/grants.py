"""The agent's capability grants — which catalog entries this agent may run.

The platform is the only authority: ``GET /api/v1/agent/capability`` returns the
spec's grant list, and the execution route refuses anything outside it. The
CLI reads the same list so discovery shows only what will actually work, and
caches it briefly in the pod so a burst of ``find``/``help`` calls costs one
round trip. Past the TTL the cache is never trusted — a stale list would be
exactly the lie this file exists to prevent.

RFC-0123 §7 adds *off tools*: environment-scoped capabilities currently in
``tools.disabled``. They appear in the same GET response under ``offTools``
and are cached alongside the grant list. ``actl capability list`` shows them
with ``state: off`` so the agent (and the person) can see what is blocked and
request an approval card.
"""

from __future__ import annotations

import dataclasses
import hashlib
import json
import os
import tempfile
import time
from collections.abc import Callable

from actl.api import ApiClient, ApiError

GRANTS_PATH = "/api/v1/agent/capability"
GRANTS_TTL_SECONDS = 60.0


class GrantsUnavailable(Exception):
    """The grant list could not be fetched — discovery fails closed."""


@dataclasses.dataclass(frozen=True)
class OffTool:
    """An environment-scoped tool currently in ``tools.disabled``."""

    id: str
    label: str
    price: str  # human-readable price string, e.g. "$0.05 / call"


def cache_path() -> str:
    return os.path.join(os.path.expanduser("~"), ".actl", "capability-grants.json")


def load_grants(
    client: ApiClient,
    *,
    refresh: bool = False,
    clock: Callable[[], float] = time.time,
    path: str | None = None,
) -> frozenset[str]:
    """The granted capability ids, from the cache when fresh, else the platform."""
    path = path or cache_path()
    key = _cache_key(client)
    if not refresh:
        cached = _read_cache(path, key, clock)
        if cached is not None:
            return cached["grants"]
    payload = _fetch(client)
    ids = payload.get("capabilities") if isinstance(payload, dict) else None
    if not isinstance(ids, list) or not all(isinstance(item, str) for item in ids):
        raise GrantsUnavailable(f"malformed grants response from {GRANTS_PATH}")
    grants = frozenset(ids)
    off_tools = _parse_off_tools(payload)
    _write_cache(path, key, grants, off_tools, clock)
    return grants


def load_off_tools(
    client: ApiClient,
    *,
    refresh: bool = False,
    clock: Callable[[], float] = time.time,
    path: str | None = None,
) -> list[OffTool]:
    """The off tools (environment disabled), from cache when fresh, else the platform.

    Returns an empty list when the platform returns none or the key is absent
    (older platform version that predates RFC-0123).
    """
    path = path or cache_path()
    key = _cache_key(client)
    if not refresh:
        cached = _read_cache(path, key, clock)
        if cached is not None:
            return cached["off_tools"]
    payload = _fetch(client)
    ids = payload.get("capabilities") if isinstance(payload, dict) else None
    if not isinstance(ids, list) or not all(isinstance(item, str) for item in ids):
        raise GrantsUnavailable(f"malformed grants response from {GRANTS_PATH}")
    grants = frozenset(ids)
    off_tools = _parse_off_tools(payload)
    _write_cache(path, key, grants, off_tools, clock)
    return off_tools


def _fetch(client: ApiClient) -> object:
    try:
        return client.request("GET", GRANTS_PATH).json()
    except ApiError as exc:
        raise GrantsUnavailable(str(exc)) from exc


def _parse_off_tools(payload: object) -> list[OffTool]:
    if not isinstance(payload, dict):
        return []
    raw = payload.get("offTools")
    if not isinstance(raw, list):
        return []
    result: list[OffTool] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        cap_id = item.get("id")
        label = item.get("label")
        price = item.get("price")
        if isinstance(cap_id, str) and isinstance(label, str) and isinstance(price, str):
            result.append(OffTool(id=cap_id, label=label, price=price))
    return result


def _cache_key(client: ApiClient) -> str:
    return hashlib.sha256(client.identity.encode("utf-8")).hexdigest()[:16]


def _read_cache(
    path: str, key: str, clock: Callable[[], float]
) -> dict | None:
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or data.get("key") != key:
        return None
    fetched_at = data.get("fetchedAt")
    ids = data.get("capabilities")
    if not isinstance(fetched_at, (int, float)) or not isinstance(ids, list):
        return None
    if clock() - fetched_at >= GRANTS_TTL_SECONDS:
        return None
    grants = frozenset(item for item in ids if isinstance(item, str))
    off_raw = data.get("offTools", [])
    off_tools: list[OffTool] = []
    if isinstance(off_raw, list):
        for item in off_raw:
            if isinstance(item, dict):
                cap_id = item.get("id")
                label = item.get("label")
                price = item.get("price")
                if isinstance(cap_id, str) and isinstance(label, str) and isinstance(price, str):
                    off_tools.append(OffTool(id=cap_id, label=label, price=price))
    return {"grants": grants, "off_tools": off_tools}


def _write_cache(
    path: str,
    key: str,
    grants: frozenset[str],
    off_tools: list[OffTool],
    clock: Callable[[], float],
) -> None:
    body = json.dumps({
        "key": key,
        "fetchedAt": clock(),
        "capabilities": sorted(grants),
        "offTools": [
            {"id": t.id, "label": t.label, "price": t.price} for t in off_tools
        ],
    })
    directory = os.path.dirname(path) or "."
    try:
        os.makedirs(directory, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".grants-", dir=directory)
    except OSError:
        return
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(body)
        os.replace(tmp, path)
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass

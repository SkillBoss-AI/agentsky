"""Over-the-air self-update (RFC-0019 §6, §9).

Manifest → conditional download → sha256 verify → atomic ``os.replace`` of
the running artifact. The artifact is one self-contained zipapp, so replacing
the file *is* the whole update; a concurrent invocation sees the old file or
the new one, never a torn one. Opportunistic checks are throttled by a marker
file so a fleet behind a bad manifest can't stampede the API.
"""

from __future__ import annotations

import hashlib
import os
import re
import sys
import tempfile
import time
from urllib.parse import urljoin, urlsplit
from collections.abc import Callable

from actl import __version__
from actl.api import ApiClient

MANIFEST_PATH = "/api/v1/actl/manifest"
THROTTLE_SECONDS = 3600.0


class UpdateError(Exception):
    """An update was attempted and failed — exit 1."""


def parse_version(text: str) -> tuple[int, ...]:
    numbers = re.findall(r"\d+", text)
    return tuple(int(n) for n in numbers) or (0,)


def is_newer(candidate: str, current: str) -> bool:
    return parse_version(candidate) > parse_version(current)


def default_target() -> str:
    """The artifact to replace: the file this invocation was launched from."""
    return os.path.realpath(sys.argv[0])


def _marker_path() -> str:
    return os.path.join(tempfile.gettempdir(), "actl-update-check")


def _throttled(clock: Callable[[], float]) -> bool:
    try:
        return clock() - os.stat(_marker_path()).st_mtime < THROTTLE_SECONDS
    except OSError:
        return False


def _touch_marker() -> None:
    with open(_marker_path(), "a"):
        pass
    os.utime(_marker_path(), None)


def _sha256_of(path: str) -> str | None:
    try:
        with open(path, "rb") as fh:
            return hashlib.sha256(fh.read()).hexdigest()
    except OSError:
        return None


def origin(value: str) -> tuple[str, str | None, int | None]:
    parsed = urlsplit(value)
    return parsed.scheme.lower(), parsed.hostname, parsed.port if parsed.port is not None else (443 if parsed.scheme == "https" else 80)


def self_update(
    client: ApiClient,
    *,
    target: str | None = None,
    force: bool = False,
    clock: Callable[[], float] = time.time,
) -> str:
    """Update the artifact in place. Returns ``updated | current | throttled``.

    ``force`` (the explicit ``actl update`` command and the 426 path) skips
    the throttle; opportunistic post-success checks respect it.
    """
    if not force and _throttled(clock):
        return "throttled"
    _touch_marker()  # before the network, so failed attempts are throttled too

    manifest = client.request("GET", MANIFEST_PATH, allow_redirects=False).json()
    if not isinstance(manifest, dict) or not {"version", "url", "sha256"} <= manifest.keys():
        raise UpdateError(f"malformed manifest from {MANIFEST_PATH}")
    if not is_newer(str(manifest["version"]), __version__):
        return "current"

    target = target or default_target()
    headers: dict[str, str] = {}
    current_sha = _sha256_of(target)
    if current_sha:
        headers["If-None-Match"] = current_sha  # a racing updater costs a 304
    artifact_url = urljoin(client.base_url + "/", str(manifest["url"]))
    same_origin = origin(artifact_url) == origin(client.base_url)
    resp = client.request("GET", artifact_url, headers=headers, authenticated=same_origin, allow_redirects=False)
    if resp.status == 304:
        return "current"

    got = hashlib.sha256(resp.body).hexdigest()
    if got != manifest["sha256"]:
        raise UpdateError(f"artifact sha256 mismatch (manifest {manifest['sha256']}, got {got})")

    directory = os.path.dirname(target) or "."
    fd, tmp = tempfile.mkstemp(prefix=".actl-", dir=directory)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(resp.body)
        os.chmod(tmp, 0o755)
        os.replace(tmp, target)  # atomic on POSIX
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return "updated"

"""HTTP client for the platform callback API (RFC-0019 §4, §9).

Stdlib-only. Personal context search first attests its destination through the
platform; other commands use their existing endpoints. Retries are bounded (3 attempts, exponential backoff + jitter) and happen only for
transport failures and 5xx. Version discovery rides on responses instead of
extra calls: HTTP 426 raises ``UpgradeRequired`` for the entry point to
self-update and re-exec, and an ``X-Actl-Latest`` header is recorded for the
opportunistic post-success update.
"""

from __future__ import annotations

import gzip
from http.client import HTTPException
import json
import random
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable, Iterable, Mapping
from typing import IO
from dataclasses import dataclass

from actl import __version__

TIMEOUT = 15.0  # per-attempt deadline; urllib applies it to each blocking op
MAX_ATTEMPTS = 3
MESSAGES_PATH = "/api/v1/agent/message"
GREP_PATH = "/api/v1/agent/grep"
PLATFORM_MCP_PATH = "/api/v1/mcp"
ASSET_PATH = "/api/v1/agent/asset"
RESOURCE_PATH = "/api/v1/agent/resource"
MEMORY_STORE_PATH = "/api/v1/agent/memory-store"


class UsageError(Exception):
    """Bad invocation or missing/invalid environment — exit 2."""


class ApiError(Exception):
    """The platform answered with an error, or never answered — exit 1."""


class UpgradeRequired(Exception):
    """HTTP 426: this actl is below the server's version floor (RFC-0019 §6)."""


@dataclass
class Response:
    status: int
    headers: Mapping[str, str]  # lower-cased keys
    body: bytes

    def json(self) -> object:
        try:
            return json.loads(self.body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ApiError(f"invalid JSON from server: {exc}") from exc


#: (method, url, headers, body) -> Response. HTTP error statuses come back as
#: a Response; only transport failures raise (OSError, which the client
#: treats as retryable).
Transport = Callable[[str, str, Mapping[str, str], "bytes | Iterable[bytes] | None"], Response]


def _decode(body: bytes, headers: Mapping[str, str]) -> bytes:
    if headers.get("content-encoding", "").lower() == "gzip":
        return gzip.decompress(body)
    return body


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def urllib_transport(
    method: str, url: str, headers: Mapping[str, str], body: bytes | Iterable[bytes] | None,
    *, allow_redirects: bool = True, timeout: float = TIMEOUT,
) -> Response:
    req = urllib.request.Request(url, data=body, method=method)
    for key, value in headers.items():
        req.add_header(key, value)
    try:
        opener = urllib.request.urlopen if allow_redirects else urllib.request.build_opener(_NoRedirect()).open
        with opener(req, timeout=timeout) as raw:
            hdrs = {k.lower(): v for k, v in raw.headers.items()}
            return Response(raw.status, hdrs, _decode(raw.read(), hdrs))
    except urllib.error.HTTPError as err:
        hdrs = {k.lower(): v for k, v in err.headers.items()}
        return Response(err.code, hdrs, _decode(err.read(), hdrs))
    # urllib.error.URLError subclasses OSError -> retryable in ApiClient.


@dataclass
class Config:
    base_url: str
    token: str


def config_from_env(environ: Mapping[str, str]) -> Config:
    base_url = environ.get("ACTL_BASE_URL", "").strip().rstrip("/")
    token = environ.get("ACTL_AUTH_TOKEN", "").strip()
    if not base_url:
        raise UsageError("ACTL_BASE_URL is not set (root of the platform callback API)")
    if not token:
        raise UsageError("ACTL_AUTH_TOKEN is not set (this agent's bearer token)")
    return Config(base_url=base_url, token=token)


class ApiClient:
    def __init__(
        self,
        config: Config,
        *,
        transport: Transport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        environ: Mapping[str, str] | None = None,
    ) -> None:
        self._config = config
        self._transport = transport or urllib_transport
        self._sleep = sleep
        env = environ or {}
        self.environ = env
        # One key per invocation; a 426 re-exec carries it over via the env so
        # a retried post is never delivered twice (RFC-0019 §6).
        self.idempotency_key = env.get("ACTL_IDEMPOTENCY_KEY") or str(uuid.uuid4())
        self.latest_advertised: str | None = None

    @property
    def base_url(self) -> str:
        return self._config.base_url

    @property
    def identity(self) -> str:
        """What this client speaks as — base URL plus bearer token — so
        per-agent caches can tell one credential from another."""
        return f"{self._config.base_url}|{self._config.token}"

    def transfer(
        self,
        method: str,
        path: str,
        *,
        source: IO[bytes] | None = None,
        destination: IO[bytes] | None = None,
        timeout: float = 60.0,
        max_attempts: int = MAX_ATTEMPTS,
    ) -> Response:
        """Transfer file bytes with bounded memory and replayable retries.

        Sources and destinations must be seekable. Failed download attempts are
        discarded before retrying; redirects are refused to protect credentials.
        Only the small response to an upload is retained in memory.
        """
        url = self._config.base_url + path
        headers = {
            "Authorization": f"Bearer {self._config.token}",
            "X-Actl-Version": __version__,
            "Idempotency-Key": self.idempotency_key,
            "Accept-Encoding": "identity",
        }
        source_start = source.tell() if source is not None else 0
        destination_start = destination.tell() if destination is not None else 0
        if source is not None:
            source.seek(0, 2)
            headers["Content-Length"] = str(source.tell() - source_start)
            headers["Content-Type"] = "application/octet-stream"
            source.seek(source_start)

        def chunks():
            assert source is not None
            remaining = int(headers["Content-Length"])
            while remaining:
                chunk = source.read(min(64 * 1024, remaining))
                if not chunk:
                    raise ApiError("upload source became shorter during transfer")
                remaining -= len(chunk)
                yield chunk

        last_error = ""
        for attempt in range(1, max_attempts + 1):
            if source is not None:
                source.seek(source_start)
            if destination is not None:
                destination.seek(destination_start)
                destination.truncate()
            try:
                body = chunks() if source is not None else None
                if self._transport is not urllib_transport:
                    # Injected transports own their response representation.
                    resp = self._transport(method, url, headers, body)
                    if destination is not None and resp.status < 300:
                        destination.write(resp.body)
                        resp = Response(resp.status, resp.headers, b"")
                else:
                    req = urllib.request.Request(url, data=body, headers=headers, method=method)
                    opener = urllib.request.build_opener(_NoRedirect())
                    try:
                        raw = opener.open(req, timeout=timeout)
                    except urllib.error.HTTPError as exc:
                        raw = exc
                    with raw:
                        response_headers = {k.lower(): v for k, v in raw.headers.items()}
                        status = raw.getcode()
                        if not isinstance(status, int):
                            raise ApiError("file transfer did not return an HTTP status")
                        if destination is not None and status < 300:
                            received = 0
                            while chunk := raw.read(64 * 1024):
                                destination.write(chunk)
                                received += len(chunk)
                            if (length := response_headers.get("content-length")) is not None and received != int(length):
                                raise OSError("incomplete file response")
                            resp = Response(status, response_headers, b"")
                        else:
                            # Upload responses and errors are metadata, never file content.
                            response_body = raw.read(1024 * 1024 + 1)
                            if len(response_body) > 1024 * 1024:
                                raise ApiError("file transfer returned oversized metadata")
                            resp = Response(status, response_headers, response_body)
                if latest := resp.headers.get("x-actl-latest"):
                    self.latest_advertised = latest
                if resp.status == 426:
                    raise UpgradeRequired(f"server requires a newer actl (this is {__version__})")
                if resp.status < 300:
                    return resp
                if resp.status < 500:
                    snippet = resp.body[:200].decode("utf-8", "replace").strip()
                    raise ApiError(f"{method} {path}: HTTP {resp.status} — {snippet}")
                last_error = f"HTTP {resp.status}"
            except (OSError, HTTPException) as exc:
                last_error = f"network error: {exc}"
            if attempt < max_attempts:
                self._sleep(0.5 * (2 ** (attempt - 1)) * (1 + random.random()))
        raise ApiError(f"{method} {path} failed after {max_attempts} attempts ({last_error})")

    def request(
        self,
        method: str,
        path: str,
        *,
        json_body: object | None = None,
        headers: Mapping[str, str] | None = None,
        allow_redirects: bool = True,
        timeout: float = TIMEOUT,
        max_attempts: int = MAX_ATTEMPTS,
        raise_for_status: bool = True,
        authenticated: bool = True,
    ) -> Response:
        """One API call. ``path`` is joined to the base URL unless absolute."""
        url = path if path.startswith(("http://", "https://")) else self._config.base_url + path
        hdrs = {"Accept-Encoding": "gzip"}
        if authenticated:
            hdrs.update({
                "Authorization": f"Bearer {self._config.token}",
                "X-Actl-Version": __version__,
                "Idempotency-Key": self.idempotency_key,
            })
        body: bytes | None = None
        if json_body is not None:
            body = json.dumps(json_body).encode("utf-8")
            hdrs["Content-Type"] = "application/json"
        if headers:
            hdrs.update(headers)

        last_error = ""
        for attempt in range(1, max_attempts + 1):
            resp: Response | None
            try:
                if self._transport is urllib_transport:
                    resp = urllib_transport(method, url, hdrs, body, allow_redirects=allow_redirects, timeout=timeout)
                else:
                    resp = self._transport(method, url, hdrs, body)
            except OSError as exc:
                resp = None
                last_error = f"network error: {exc}"
            if resp is not None:
                latest = resp.headers.get("x-actl-latest")
                if latest:
                    self.latest_advertised = latest
                if resp.status == 426:
                    raise UpgradeRequired(f"server requires a newer actl (this is {__version__})")
                if not raise_for_status and resp.status >= 400:
                    return resp
                if resp.status < 500:
                    if resp.status >= 400 or (not allow_redirects and resp.status >= 300 and resp.status != 304):
                        snippet = resp.body[:200].decode("utf-8", "replace").strip()
                        detail = f" — {snippet}" if snippet else ""
                        raise ApiError(f"{method} {path}: HTTP {resp.status}{detail}")
                    return resp
                last_error = f"HTTP {resp.status}"
            if attempt < max_attempts:
                self._sleep(0.5 * (2 ** (attempt - 1)) * (1 + random.random()))
        raise ApiError(f"{method} {path} failed after {max_attempts} attempts ({last_error})")

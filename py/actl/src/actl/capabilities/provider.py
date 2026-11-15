"""Capability execution provider — Seam A of RFC-0057.

``CapabilityProvider`` is the only interface the CLI layer knows; the default
``PlatformCapabilityProvider`` POSTs ``{capabilityId, input, wait}`` to the
platform's ``/api/v1/agent/capability`` route under the pod's existing bearer
token. It knows no vendor names, models, or keys — swapping the server-side
aggregator never touches this module, and swapping this module is a new class
implementing the same Protocol.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import urllib.error
import urllib.request
import sys
import http.client
from collections.abc import Mapping
from pathlib import Path
from typing import Protocol

from actl.api import ApiClient, ApiError, Config, UpgradeRequired, UsageError, config_from_env
from actl.capabilities.contracts import AgentCapabilityCatalogEntry

CAPABILITY_PATH = "/api/v1/agent/capability"
#: Socket headroom past the capability's own timeout budget (the route
#: enforces the real per-capability limit server-side).
TIMEOUT_MARGIN_SECONDS = 30.0
DOWNLOAD_TIMEOUT_SECONDS = 300
#: RFC-0123 §7 — approval polling
APPROVAL_POLL_INTERVAL_SECONDS = 5.0
APPROVAL_POLL_MAX_SECONDS = 120.0


class CapabilityProvider(Protocol):
    """The protocolized seam: run one validated capability invocation."""

    def run(
        self,
        entry: AgentCapabilityCatalogEntry,
        values: Mapping[str, object],
        *,
        out: str | None = None,
        no_wait: bool = False,
        idempotency_key: str | None = None,
    ) -> dict[str, object]: ...


def get_provider(env_file: str | None = None) -> CapabilityProvider:
    return PlatformCapabilityProvider(env_file=env_file)


def invocation_environment(
    env_file: str | None,
    environ: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Overlay invocation configuration while retaining a re-executed request identity."""
    original = os.environ if environ is None else environ
    env = dict(original)
    if env_file:
        env.update(_read_env_file(env_file))
    if original.get("ACTL_REEXEC") == "1":
        env["ACTL_REEXEC"] = "1"
        if original.get("ACTL_IDEMPOTENCY_KEY"):
            env["ACTL_IDEMPOTENCY_KEY"] = original["ACTL_IDEMPOTENCY_KEY"]
    return env


def config_from_env_file(
    env_file: str | None,
    environ: Mapping[str, str] | None = None,
) -> Config:
    """Resolve platform credentials with the invocation's dotenv overlay."""
    return config_from_env(invocation_environment(env_file, environ))


class PlatformCapabilityProvider:
    def __init__(
        self,
        config: Config | None = None,
        *,
        env_file: str | None = None,
        transport=None,
        clock=None,
        sleep=None,
    ) -> None:
        import time as _time
        self._config = config or config_from_env_file(env_file)
        self._transport = transport or _urllib_post
        self._clock = clock or _time.monotonic
        self._sleep = sleep or _time.sleep
        env = invocation_environment(env_file)
        self._idempotency_key = ApiClient(self._config, environ=env).idempotency_key

    def run(
        self,
        entry: AgentCapabilityCatalogEntry,
        values: Mapping[str, object],
        *,
        out: str | None = None,
        no_wait: bool = False,
        idempotency_key: str | None = None,
    ) -> dict[str, object]:
        body = {
            "capabilityId": entry.id,
            "input": prepare_input(entry, values),
            "wait": not no_wait,
        }
        key = idempotency_key or self._idempotency_key
        print(f"actl: idempotency-key={key}; reuse --idempotency-key {key} to resume this invocation", file=sys.stderr, flush=True)
        headers = {
            "Authorization": f"Bearer {self._config.token}",
            "Content-Type": "application/json",
            # One key per invocation: the server's billing debit is idempotent
            # on it, so a retried POST can never double-charge.
            "Idempotency-Key": key,
        }
        timeout = entry.default_limit.timeout_ms / 1000 + TIMEOUT_MARGIN_SECONDS
        for attempt in range(2):
            try:
                status, payload = self._transport(
                    self._config.base_url + CAPABILITY_PATH,
                    headers,
                    json.dumps(body).encode("utf-8"),
                    timeout,
                )
                break
            except (OSError, http.client.HTTPException) as exc:
                if attempt == 1:
                    raise ApiError(f"capability response lost; resume with --idempotency-key {key}: {exc}") from exc
        # RFC-0123 §7: approval required — the tool is in tools.disabled and the
        # user has been shown an approval card. Poll with the same idempotency key
        # until the user responds (allow_once / allow_always) or we time out.
        if status == 202:
            deadline = self._clock() + APPROVAL_POLL_MAX_SECONDS
            print(
                f"actl: tool requires approval — waiting up to {APPROVAL_POLL_MAX_SECONDS:.0f}s "
                "for the user to respond to the permission card...",
                file=__import__("sys").stderr, flush=True,
            )
            while True:
                remaining = deadline - self._clock()
                if remaining <= 0:
                    raise ApiError(
                        "capability_off: approval not received within "
                        f"{APPROVAL_POLL_MAX_SECONDS:.0f}s — the user did not respond to the "
                        "permission card. Do not retry without asking the user to look at the card. "
                        f"idempotency-key={key}"
                    )
                self._sleep(APPROVAL_POLL_INTERVAL_SECONDS)
                # Re-POST with the SAME idempotency key: the server returns the
                # cached result when approved, 202 again while still pending, or
                # 403 when the user chose "Not now".
                try:
                    status, payload = self._transport(
                        self._config.base_url + CAPABILITY_PATH,
                        headers,
                        json.dumps(body).encode("utf-8"),
                        timeout,
                    )
                except (OSError, __import__("http").client.HTTPException) as exc:
                    raise ApiError(
                        f"capability response lost during approval poll; "
                        f"resume with --idempotency-key {key}: {exc}"
                    ) from exc
                if status != 202:
                    break

        if status == 426:
            raise UpgradeRequired("server requires a newer actl")

        if status >= 400 or not (isinstance(payload, dict) and payload.get("ok")):
            raise ApiError(f"{_error_message(status, payload)}; idempotency-key={key}")

        result: dict[str, object] = {
            "ok": True,
            "capabilityId": entry.id,
            "functionName": entry.function_name,
            "idempotencyKey": key,
            "vendor": entry.vendor,
        }
        for key in ("output", "costUsd", "vendorRequestId"):
            if key in payload:
                result[key] = payload[key]

        artifact = payload.get("artifact")
        if isinstance(artifact, dict):
            if isinstance(artifact.get("uri"), str):
                result["artifactUri"] = artifact["uri"]
            url = artifact.get("url")
            if isinstance(url, str) and url:
                result["artifactUrl"] = url
                if out:
                    try:
                        result["artifactPath"] = _download_artifact(url, out)
                    except ApiError as exc:
                        result["artifactDownloadError"] = str(exc)
            if isinstance(artifact.get("storeError"), str):
                result["artifactStoreError"] = artifact["storeError"]
        return result


def prepare_input(
    entry: AgentCapabilityCatalogEntry,
    values: Mapping[str, object],
) -> dict[str, object]:
    """Resolve pod-local file paths before the request leaves the pod: the
    server can only reach public URLs, so local bytes travel as base64."""
    prepared = dict(values)

    if entry.id == "fish-audio.transcribe":
        audio = str(prepared.get("audio", ""))
        if audio and not _is_http_url(audio):
            prepared["audioB64"] = _file_b64(audio, field="audio")
            del prepared["audio"]

    if entry.id == "rembg.remove-background":
        image = str(prepared.get("image", ""))
        if image and not _is_http_url(image) and not image.startswith("data:"):
            mime = mimetypes.guess_type(image)[0] or "image/png"
            prepared["image"] = f"data:{mime};base64,{_file_b64(image, field='image')}"

    if entry.id == "mm.i2v":
        image = str(prepared.get("image", ""))
        if image and not _is_http_url(image):
            raise UsageError("video.from_image requires a public image URL")

    return prepared


def _urllib_post(
    url: str,
    headers: Mapping[str, str],
    body: bytes,
    timeout: float,
) -> tuple[int, object]:
    request = urllib.request.Request(url, data=body, method="POST")
    for key, value in headers.items():
        request.add_header(key, value)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as raw:
            return raw.status, _parse_json(raw.read())
    except urllib.error.HTTPError as exc:
        return exc.code, _parse_json(exc.read())


def _parse_json(body: bytes) -> object:
    try:
        return json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {"raw": body[:500].decode("utf-8", "replace")}


def _error_message(status: int, payload: object) -> str:
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict):
            code = error.get("code", "error")
            message = error.get("message", "")
            return f"capability failed: HTTP {status} {code}: {message}"
    return f"capability failed: HTTP {status}"


def _read_env_file(path: str) -> dict[str, str]:
    env: dict[str, str] = {}
    file_path = Path(path).expanduser()
    if not file_path.exists():
        raise UsageError(f"env file not found: {path}")
    for raw in file_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not key:
            continue
        env[key] = value.strip().strip('"').strip("'")
    return env


def _is_http_url(value: str) -> bool:
    return value.startswith(("http://", "https://"))


def _file_b64(path: str, *, field: str) -> str:
    file_path = Path(path).expanduser()
    if not file_path.exists():
        raise UsageError(f"invalid {field}: file not found: {path}")
    return base64.b64encode(file_path.read_bytes()).decode("ascii")


def _download_artifact(url: str, out: str) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "actl-capability/0.2"})
    try:
        with urllib.request.urlopen(request, timeout=DOWNLOAD_TIMEOUT_SECONDS) as raw:
            return _write_bytes(out, raw.read())
    except OSError as exc:
        raise ApiError(f"artifact download failed: {exc}") from exc


def _write_bytes(out: str, data: bytes) -> str:
    path = Path(out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return str(path)

"""Discover and execute the gateway's live catalog with its authoritative billing."""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections.abc import Mapping
from pathlib import Path
from urllib.parse import quote, urlsplit

from actl.api import ApiClient, ApiError, Config, UsageError, urllib_transport
from actl.capabilities.provider import _write_bytes


def config_from_env(environ: Mapping[str, str]) -> Config:
    base = environ.get("ACTL_GATEWAY_BASE_URL", "").strip().rstrip("/")
    token = environ.get("ACTL_AUTH_TOKEN", "").strip()
    parsed = urlsplit(base)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username
            or parsed.password or parsed.query or parsed.fragment or parsed.path):
        raise UsageError("ACTL_GATEWAY_BASE_URL must be the trusted gateway origin")
    if parsed.scheme != "https" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise UsageError("ACTL_GATEWAY_BASE_URL must use HTTPS (except local development)")
    if not token:
        raise UsageError("ACTL_AUTH_TOKEN is not set (this agent's bearer token)")
    return Config(base_url=base, token=token)


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "gateway", help="discover and run all gateway models and tools",
        description="Use the live API gateway catalog and its account pricing. "
        "Requires ACTL_GATEWAY_BASE_URL and ACTL_AUTH_TOKEN. "
        "No local model aliases or vendor fallback. All results are JSON.",
    )
    verbs = group.add_subparsers(dest="gateway_verb")
    listing = verbs.add_parser("list", help="list live endpoint contracts, availability and prices")
    listing.set_defaults(handler=run_list)
    detail = verbs.add_parser("detail", help="inspect the exact provider/endpoint input contract")
    detail.add_argument("endpoint_id", help="exact provider/endpoint ID from gateway list")
    detail.set_defaults(handler=run_detail)
    run = verbs.add_parser("run", help="invoke once; billing is handled by the gateway")
    run.add_argument("endpoint_id", help="exact provider/endpoint ID from gateway list")
    inputs = run.add_mutually_exclusive_group(required=True)
    inputs.add_argument("--input", help="input JSON object, using fields from gateway detail")
    inputs.add_argument("--input-file", help="read input JSON object from file (or - for stdin)")
    run.add_argument("--idempotency-key", required=True,
                     help="unique stable operation key (1-256 visible ASCII characters); "
                     "reuse the SAME key and input to recover an uncertain invocation")
    run.set_defaults(handler=run_endpoint)
    status = verbs.add_parser("status", help="read a saved run; never starts a new provider task")
    status.add_argument("run_id")
    status.set_defaults(handler=run_status)
    for command in (run, status):
        command.add_argument("--out", help="download generated media to this local file; "
                             "then use actl asset put and actl message post --json to deliver it")
        command.add_argument("--media-index", type=int, default=0,
                             help="generated media index to download (default: 0)")
    return group


def _print(value: object) -> None:
    print(json.dumps(value, ensure_ascii=False))


def _endpoint(endpoint_id: str) -> tuple[str, str]:
    provider, separator, endpoint = endpoint_id.partition("/")
    if (not separator or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", provider)
            or not endpoint or len(endpoint) > 128 or endpoint in (".", "..")):
        raise UsageError("endpoint must be the exact provider/endpoint ID from gateway list")
    return provider, endpoint


def _detail(client: ApiClient, endpoint_id: str) -> dict:
    provider, endpoint = _endpoint(endpoint_id)
    result = client.request("GET", f"/v1/endpoints/{provider}/{quote(endpoint, safe='')}",
                            allow_redirects=False).json()
    if not isinstance(result, dict) or result.get("id") != endpoint_id:
        raise ApiError("gateway returned an invalid endpoint contract")
    return result


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    _print(client.request("GET", "/v1/endpoints", allow_redirects=False).json())
    return 0


def run_detail(args: argparse.Namespace, client: ApiClient) -> int:
    _print(_detail(client, args.endpoint_id))
    return 0


def run_endpoint(args: argparse.Namespace, client: ApiClient) -> int:
    if not re.fullmatch(r"[\x21-\x7e]{1,256}", args.idempotency_key):
        raise UsageError("--idempotency-key must contain 1 to 256 visible ASCII characters")
    if args.media_index < 0:
        raise UsageError("--media-index must be nonnegative")
    try:
        raw = args.input
        if args.input_file:
            raw = sys.stdin.read() if args.input_file == "-" else Path(args.input_file).read_text()
        inputs = json.loads(raw)
    except (OSError, ValueError) as exc:
        raise UsageError(f"cannot read input JSON: {exc}") from exc
    if not isinstance(inputs, dict):
        raise UsageError("input must be a JSON object")
    provider, endpoint = _endpoint(args.endpoint_id)
    contract = _detail(client, args.endpoint_id)
    milliseconds = contract.get("limits", {}).get("timeout_ms")
    if (not isinstance(milliseconds, (int, float)) or isinstance(milliseconds, bool)
            or not 0 < milliseconds <= 3_600_000):
        raise ApiError("gateway endpoint contract has an invalid timeout (maximum: 1 hour)")
    try:
        response = client.request(
            "POST", "/v1/run", json_body={"provider": provider, "endpoint": endpoint, "input": inputs},
            allow_redirects=False, timeout=milliseconds / 1000 + 30,
            max_attempts=1, raise_for_status=False,
        )
        result = response.json()
        if not isinstance(result, dict) or not isinstance(result.get("runId"), str):
            run_id = response.headers.get("x-run-id")
            detail = json.dumps(result, ensure_ascii=False)[:1000]
            raise ApiError(f"gateway HTTP {response.status}: {detail}" +
                           (f"; inspect with actl gateway status {run_id}" if run_id else ""))
    except ApiError as exc:
        raise ApiError(f"{exc}. No automatic resubmission. Keep idempotency key "
                       f"{args.idempotency_key!r}; recover with the SAME key and identical input, "
                       "or use gateway status if a run ID is known. Do not switch providers to retry.") from exc
    return _result(args, client, result)


def run_status(args: argparse.Namespace, client: ApiClient) -> int:
    if not re.fullmatch(r"run_[a-zA-Z0-9_-]+", args.run_id):
        raise UsageError("invalid gateway run ID")
    if args.media_index < 0:
        raise UsageError("--media-index must be nonnegative")
    result = client.request("GET", f"/v1/runs/{args.run_id}", allow_redirects=False).json()
    if not isinstance(result, dict) or result.get("runId") != args.run_id:
        raise ApiError("gateway returned an invalid run")
    return _result(args, client, result)


def _result(args: argparse.Namespace, client: ApiClient, result: dict) -> int:
    # Print the receipt even if media delivery fails; this preserves recovery
    # identity, gateway status and authoritative price without a second charge.
    _print(result)
    status = result.get("status")
    if args.out:
        if status != "COMPLETED":
            raise ApiError("media is not ready; use gateway status with this runId, not a new run")
        urls: list[str] = []
        run_path = f"/v1/runs/{quote(result['runId'], safe='')}/media/{args.media_index}"

        def visit(value: object) -> None:
            if isinstance(value, dict):
                for child in value.values():
                    visit(child)
            elif isinstance(value, list):
                for child in value:
                    visit(child)
            elif isinstance(value, str):
                try:
                    parsed = urlsplit(value)
                    origin = urlsplit(client.base_url)
                    if (parsed.scheme == origin.scheme and parsed.netloc == origin.netloc
                            and parsed.path == run_path and parsed.query and value not in urls):
                        urls.append(value)
                except ValueError:
                    pass

        visit(result.get("output"))
        if len(urls) != 1:
            raise ApiError("no unique gateway media URL for this index; inspect the run output")
        # Signed URLs need no bearer. Never forward the pod token to media
        # hosts, and never follow a redirect from a generated URL.
        try:
            response = urllib_transport("GET", urls[0], {}, None, allow_redirects=False, timeout=120)
        except OSError as exc:
            raise ApiError(f"media download failed: {exc}; use gateway status to retry") from exc
        if response.status != 200:
            raise ApiError(f"media download failed: HTTP {response.status}; use gateway status to retry")
        try:
            path = _write_bytes(args.out, response.body)
        except OSError as exc:
            raise ApiError(f"cannot write media: {exc}; use gateway status to retry") from exc
        print(f"Saved media to {path}", file=sys.stderr)
    return 0 if status in ("READY", "RUNNING", "COMPLETED") else 1

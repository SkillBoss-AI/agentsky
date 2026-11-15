"""The ``broker`` command group — the creator's private data and APIs (RFC-0044).

A hired specialist runs in the hirer's pod but answers from its CREATOR's
private corpus and acts through the creator's connected APIs. Neither the
files nor the keys ever enter this pod: ``data`` returns retrieved passages
(top-k chunks, platform-ranked), ``call`` proxies a provider REST request with
the creator's auth injected upstream. Access is your hire's entitlement,
checked by the platform on every call.

For YOUR OWN connected apps use ``actl connector`` — this group is the
creator-owned counterpart.
"""

from __future__ import annotations

import argparse
import json
import urllib.parse

from actl.api import ApiClient, UsageError

_DATA_PATH = "/api/agent/broker/data"
_CALL_PATH = "/api/agent/broker/call"


# --------------------------------------------------------------------------- #
# Parser
# --------------------------------------------------------------------------- #
def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "broker",
        help="the creator's private data and APIs (for hired specialists)",
        description="Reach the assets your creator packaged into this agent:"
        " `data` retrieves passages from their private corpus; `call` sends a"
        " provider REST request through their connected account. Files and"
        " keys stay platform-side; you get work product only.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    group.set_defaults(handler=run_home, requires_client=False)
    verbs = group.add_subparsers(dest="broker_verb", metavar="<verb>")

    data = verbs.add_parser(
        "data",
        help="retrieve passages from the creator's private corpus",
        description="Platform-side retrieval over the corpus pinned to this"
        " agent's version. Returns the top matching passages with their"
        " source names — cite them, don't ask for the files (there is no"
        " file access, by design). Budgeted per minute; batch your questions.",
    )
    data.add_argument("query", nargs="+", help="what you need to know")
    data.add_argument("--json", action="store_true", help="print stable machine JSON")
    data.set_defaults(handler=run_data, requires_client=True)

    call = verbs.add_parser(
        "call",
        help="execute a provider REST request with the CREATOR's auth",
        description="Like `actl connector call`, but through the creator's"
        " connected account. Compose a normal provider REST request; their"
        " OAuth is injected upstream — never send auth headers yourself."
        " Metered listings bill the hirer per call, so make calls count.",
    )
    call.add_argument("app", help="app slug, e.g. quickbooks")
    call.add_argument("--url", required=True, help="full https provider endpoint")
    call.add_argument("--method", default="GET", help="HTTP method (default GET)")
    call.add_argument("--body", help="raw request body (implies JSON content type)")
    call.add_argument(
        "--header",
        action="append",
        default=[],
        metavar="K:V",
        help="extra request header (repeatable)",
    )
    call.add_argument("--json", action="store_true", help="print stable machine JSON")
    call.set_defaults(handler=run_call, requires_client=True)

    return group


# --------------------------------------------------------------------------- #
# Handlers
# --------------------------------------------------------------------------- #
def run_home(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    parser.print_help()
    return 0


def run_data(args: argparse.Namespace, client: ApiClient) -> int:
    query = " ".join(args.query).strip()
    if not query:
        raise UsageError("give me a query, e.g. `actl broker data refund policy`")
    resp = client.request(
        "GET", f"{_DATA_PATH}?q={urllib.parse.quote(query)}"
    )
    payload = resp.json()
    if resp.status == 403:
        print("no access: " + str(payload.get("message", "no active hire grants creator data")))
        return 1
    if resp.status == 429:
        print("retrieval budget exceeded — wait a minute, then batch your questions")
        return 1
    if resp.status >= 400:
        print(f"error {resp.status}: {payload.get('error', 'request failed')}")
        return 1
    chunks = payload.get("chunks", [])
    if args.json:
        print(json.dumps(payload, indent=2))
        return 0
    if not chunks:
        print("no matching passages — try different words, or answer without the corpus")
        return 0
    for chunk in chunks:
        print(f"--- {chunk['source']} #{chunk['seq']}")
        print(chunk["text"])
        print()
    return 0


def run_call(args: argparse.Namespace, client: ApiClient) -> int:
    headers: dict[str, str] = {}
    for raw in args.header:
        key, sep, value = raw.partition(":")
        if not sep:
            raise UsageError(f"--header wants K:V, got {raw!r}")
        headers[key.strip()] = value.strip()
    payload: dict[str, object] = {
        "app": args.app,
        "url": args.url,
        "method": args.method.upper(),
    }
    if headers:
        payload["headers"] = headers
    if args.body is not None:
        payload["body"] = args.body

    resp = client.request("POST", _CALL_PATH, json_body=payload)
    body = resp.json()
    if resp.status == 403:
        print("no access: " + str(body.get("message", "no active hire grants creator APIs")))
        return 1
    if resp.status == 404 and body.get("error") == "not_connected":
        print(str(body.get("message", "the creator has not connected this app")))
        return 1
    if resp.status >= 400:
        print(f"error {resp.status}: {body.get('error', 'request failed')}")
        return 1
    if args.json:
        print(json.dumps(body, indent=2))
        return 0
    status = body.get("status")
    print(f"HTTP {status}")
    print(str(body.get("body", "")))
    return 0 if body.get("ok") else 1

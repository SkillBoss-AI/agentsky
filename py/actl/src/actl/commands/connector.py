"""The ``connector`` command group — the user's connected third-party apps (RFC-0034).

Connectors are OAuth apps (Gmail, Notion, …) the user linked on the web app's
Connectors page. Pipedream holds the tokens; this command talks only to the
Guild gateway (``/api/v1/agent/connector``), which proxies provider REST calls
with fresh auth injected. The pod never sees credentials.

Self-sufficiency invariant (RFC-0034 §6): every error names the next command
to run; an agent that knows only ``actl connector`` can reach every feature.
"""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient, UsageError

_CONNECTOR_PATH = "/api/v1/agent/connector"

_CONNECT_NUDGE = "The user can connect apps on the Connectors page of the web app."


# --------------------------------------------------------------------------- #
# Parser
# --------------------------------------------------------------------------- #
def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "connector",
        help="use the third-party apps the user connected (Gmail, Notion, ...)",
        description="Call the user's connected apps through the platform's"
        " OAuth proxy. Compose normal provider REST requests; auth is injected"
        " for you. Start with `list`, learn an app with `help <app>`.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    group.set_defaults(handler=run_home, requires_client=False)
    verbs = group.add_subparsers(dest="connector_verb", metavar="<verb>")

    list_cmd = verbs.add_parser("list", help="the user's connected apps")
    list_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    list_cmd.set_defaults(handler=run_list, requires_client=True)

    find = verbs.add_parser("find", help="search the connectable-app catalog")
    find.add_argument("words", nargs="+", help="app keywords, e.g. notion")
    find.add_argument("--json", action="store_true", help="print stable machine JSON")
    find.set_defaults(handler=run_find, requires_client=True)

    help_cmd = verbs.add_parser(
        "help",
        help="how to call one app (accounts, call contract, API operations)",
        description="App-level help: the user's accounts and the call"
        " contract. Add --api to list the API's operations and parameters"
        " (live metadata; treat as the operation map, then compose the real"
        " REST call).",
    )
    help_cmd.add_argument("app", help="app slug, e.g. gmail")
    help_cmd.add_argument(
        "--api",
        nargs="?",
        const="",
        default=None,
        metavar="QUERY",
        help="list API operations (optionally filtered; exact name shows parameters)",
    )
    help_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    help_cmd.set_defaults(handler=run_help, requires_client=True)

    call = verbs.add_parser(
        "call",
        help="execute a provider REST request with the user's auth",
        description="Send a normal provider REST request; OAuth is injected —"
        " never send auth headers yourself. --body implies Content-Type:"
        " application/json unless a --header overrides it. Response body is"
        " printed verbatim (text only).",
    )
    call.add_argument("app", help="app slug, e.g. gmail")
    call.add_argument("--url", required=True, help="full https provider endpoint")
    call.add_argument("--method", default="GET", help="HTTP method (default GET)")
    call.add_argument("--body", help="raw request body (implies JSON content type)")
    call.add_argument(
        "--header",
        action="append",
        default=[],
        metavar="'K: V'",
        help="extra request header (repeatable)",
    )
    call.add_argument("--account", help="account id (apn_...) or label when several are connected")
    call.add_argument("--json", action="store_true", help="print the {status, ok, body} envelope")
    call.set_defaults(handler=run_call, requires_client=True)
    return group


# --------------------------------------------------------------------------- #
# Handlers
# --------------------------------------------------------------------------- #
def run_home(args: argparse.Namespace, client: ApiClient | None) -> int:
    print("actl connector")
    print()
    print("workflow:")
    print("  actl connector list                      # what the user has connected")
    print("  actl connector find <words>              # what could be connected")
    print("  actl connector help <app>                # how to call it (--api for operations)")
    print("  actl connector call <app> --url <URL>    # do it (OAuth injected)")
    print()
    print(_CONNECT_NUDGE)
    return 0


def _get(client: ApiClient, query: str = "") -> dict:
    resp = client.request("GET", _CONNECTOR_PATH + query)
    return json.loads(resp.body.decode("utf-8"))


def _withheld_message(data: dict) -> str | None:
    """Why the owner's own connections are left out here; never let that read as "not connected"."""
    withheld = data.get("withheld")
    return withheld.get("message") if isinstance(withheld, dict) else None


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    data = _get(client)
    connectors = data.get("connectors", [])
    withheld = _withheld_message(data)
    if args.json:
        output = {"connectors": connectors}
        if "withheld" in data:
            output["withheld"] = data["withheld"]
        print(json.dumps(output, indent=2))
        return 0
    if not connectors:
        print(f"No connectors connected. {_CONNECT_NUDGE}")
        print("Then run `actl connector list` again.")
        return 0
    width = max(len(c["app"]) for c in connectors) + 2
    print(f"{'APP'.ljust(width)}{'ACCOUNT'.ljust(34)}CONNECTED")
    for c in connectors:
        print(f"{c['app'].ljust(width)}{c['label'][:32].ljust(34)}{c['connectedAt'][:10]}")
        if c.get("when_to_use"):
            print(f"  When to use: {c['when_to_use']}")
    print()
    if withheld:
        print(withheld)
        print()
    print("Next: `actl connector help <app>` for the call contract.")
    return 0


def run_find(args: argparse.Namespace, client: ApiClient) -> int:
    from urllib.parse import quote

    query = " ".join(args.words).strip()
    data = _get(client, f"?q={quote(query)}")
    apps = data.get("apps", [])
    if args.json:
        print(json.dumps(data, indent=2))
        return 0
    if not apps:
        print(f"No connectable apps match {query!r}. Try different words.")
        return 0
    width = max(len(a["slug"]) for a in apps) + 2
    for a in apps:
        marker = "CONNECTED  " if a.get("connected") else "           "
        desc = (a.get("description") or "").split("\n")[0][:70]
        print(f"{a['slug'].ljust(width)}{marker}{desc}")
    if data.get("truncated"):
        print()
        print("More matches exist — refine the query.")
    print()
    print(f"Next: `actl connector help <slug>`. Not connected yet? {_CONNECT_NUDGE}")
    return 0


def _print_contract(slug: str) -> None:
    print("call contract:")
    print(f"  actl connector call {slug} --url <provider REST endpoint> \\")
    print("      [--method GET] [--body raw-json] [--header 'K: V']... [--account <apn_or_label>]")
    print("  --body implies `Content-Type: application/json` unless a --header overrides it.")
    print("  response: the provider's body, verbatim (text only; no binary downloads).")
    print("  OAuth is injected by the platform — never send auth headers yourself.")
    print("  Use the provider's public REST API semantics; when unsure, check the")
    print("  provider docs with your web capability.")


def run_help(args: argparse.Namespace, client: ApiClient) -> int:
    from urllib.parse import quote

    query = f"?app={quote(args.app)}"
    if args.api is not None:
        query += f"&api={quote(args.api)}"
    data = _get(client, query)
    if args.json:
        print(json.dumps(data, indent=2))
        return 0

    app = data.get("app", {})
    accounts = data.get("accounts", [])
    print(f"{app.get('name', args.app)}  ({app.get('slug', args.app)})")
    if app.get("description"):
        print(f"  {app['description'].splitlines()[0][:100]}")
    print()
    if accounts:
        for a in accounts:
            print(f"connected: {a['label']}  ({a['accountId']})")
            if a.get("when_to_use"):
                print(f"  When to use: {a['when_to_use']}")
    else:
        withheld = _withheld_message(data)
        print(f"not usable in this thread — {withheld}" if withheld else f"not connected — {_CONNECT_NUDGE}")
    print()

    if args.api is not None:
        operations = data.get("operations", [])
        if not operations:
            print("No operation metadata for this app — compose the REST call from the")
            print("provider docs (fetch them with your web capability).")
            return 0
        exact = next((op for op in operations if op["key"] == args.api or op["name"] == args.api), None)
        if exact:
            print(f"{exact['key']} — {exact['name']}")
            if exact.get("description"):
                print(f"  {exact['description'].splitlines()[0][:100]}")
            print("parameters:")
            for prop in exact.get("props", []):
                required = "required" if prop.get("required") else "optional"
                print(f"  {prop['name']}  ({prop.get('type', 'string')}, {required})  {prop.get('description', '')[:60]}")
        else:
            for op in operations[:40]:
                print(f"  {op['key']}  {op['name'][:60]}")
            if len(operations) > 40:
                print(f"  ... {len(operations) - 40} more — filter: `actl connector help {args.app} --api <query>`")
        print()
        print("These map the API's operations; compose the real REST call with `call`.")
        return 0

    _print_contract(app.get("slug", args.app))
    print()
    print(f"API operations: `actl connector help {args.app} --api [query]`")
    return 0


def _parse_headers(raw: list[str]) -> dict[str, str]:
    headers: dict[str, str] = {}
    for item in raw:
        if ":" not in item:
            raise UsageError(f"--header must be 'Name: value', got {item!r}")
        name, value = item.split(":", 1)
        headers[name.strip()] = value.strip()
    return headers


def run_call(args: argparse.Namespace, client: ApiClient) -> int:
    import sys

    payload: dict[str, object] = {
        "app": args.app,
        "url": args.url,
        "method": args.method.upper(),
    }
    headers = _parse_headers(args.header)
    if headers:
        payload["headers"] = headers
    if args.body is not None:
        payload["body"] = args.body
    if args.account:
        payload["account"] = args.account

    resp = client.request("POST", _CONNECTOR_PATH, json_body=payload)
    data = json.loads(resp.body.decode("utf-8"))
    if args.json:
        print(json.dumps(data, indent=2))
        return 0 if data.get("ok") else 1

    print(data.get("body", ""))
    if not data.get("ok"):
        status = data.get("status")
        hint = ""
        if status in (401, 403):
            hint = (
                " — the connection may be revoked; ask the user to reconnect"
                f" {args.app} on the Connectors page"
            )
        print(f"HTTP {status}{hint}", file=sys.stderr)
        return 1
    return 0

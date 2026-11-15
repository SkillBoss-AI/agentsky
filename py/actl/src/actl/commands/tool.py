"""The ``tool`` command group: the platform's tools from the shell.

The same tools a harness with an MCP client sees on the platform server
``agentsky``: help, the catalog, the AgentSky API and every plugin this
session has on, each named ``<plugin>__<tool>`` for a plugin's tool.
"""

from __future__ import annotations

import argparse
import json
import sys

from actl.api import PLATFORM_MCP_PATH, ApiClient, ApiError, UsageError

_DESCRIPTION = """\
Reach the platform's tools from the shell, as an MCP client would.

  actl tool list            every tool this session can call, one per line
  actl tool call NAME       call one; its arguments go in --json

The list is read fresh each time: a plugin switched off or on in this chat
is gone or back at once. Tool names of a plugin are <plugin>__<tool>.
"""

_EPILOG = """\
examples:
  actl tool list
  actl tool list --json
  actl tool call help_search --json '{"query": "connect gmail"}'
  echo '{"title": "Bug"}' | actl tool call github__create_issue --json -

exit codes: 0 the tool answered; 1 the tool answered with an error, or a
platform/API error; 2 usage error
"""

_MCP_HEADERS = {"Accept": "application/json, text/event-stream"}


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "tool",
        help="list and call the platform's tools (help, API, this chat's plugins)",
        description=_DESCRIPTION,
        epilog=_EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    actions = group.add_subparsers(dest="action", metavar="<action>")
    listing = actions.add_parser("list", help="list the tools this session can call")
    listing.add_argument("--json", action="store_true", dest="as_json", help="print the tools with their input schemas as JSON")
    listing.set_defaults(handler=run_list)
    call = actions.add_parser("call", help="call one tool")
    call.add_argument("name", help="the tool's name, as `actl tool list` prints it")
    call.add_argument("--json", dest="arguments", default="{}", help="the tool's arguments as a JSON object ('-' reads stdin)")
    call.set_defaults(handler=run_call)
    return group


def _rpc(client: ApiClient, method: str, params: dict) -> dict:
    response = client.request(
        "POST",
        PLATFORM_MCP_PATH,
        json_body={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
        headers=_MCP_HEADERS,
    )
    body = response.json()
    if not isinstance(body, dict):
        raise ApiError(f"{method}: the platform answered with something other than a JSON-RPC object")
    error = body.get("error")
    if isinstance(error, dict):
        raise ApiError(f"{method}: {error.get('message', error)}")
    result = body.get("result")
    if not isinstance(result, dict):
        raise ApiError(f"{method}: the platform's answer has no result")
    return result


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    tools: list[dict] = []
    cursor: str | None = None
    while True:
        result = _rpc(client, "tools/list", {"cursor": cursor} if cursor else {})
        tools.extend(result.get("tools", []))
        cursor = result.get("nextCursor")
        if not cursor:
            break
    if args.as_json:
        print(json.dumps(tools, indent=2))
        return 0
    for tool in tools:
        description = (tool.get("description") or "").splitlines()
        print(f"{tool['name']}\t{description[0] if description else ''}")
    return 0


def run_call(args: argparse.Namespace, client: ApiClient) -> int:
    raw = sys.stdin.read() if args.arguments == "-" else args.arguments
    try:
        arguments = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise UsageError(f"--json is not valid JSON: {exc}") from exc
    if not isinstance(arguments, dict):
        raise UsageError("--json must be a JSON object")
    result = _rpc(client, "tools/call", {"name": args.name, "arguments": arguments})
    for part in result.get("content", []):
        if part.get("type") == "text":
            print(part.get("text", ""))
        else:
            print(json.dumps(part))
    if result.get("structuredContent") is not None and not result.get("content"):
        print(json.dumps(result["structuredContent"]))
    return 1 if result.get("isError") else 0

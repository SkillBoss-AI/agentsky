"""Top-level ``grep`` command — search this agent's durable history."""

from __future__ import annotations

import argparse
import json
import os
import re
import urllib.parse
from datetime import datetime, timedelta, timezone

from actl.api import GREP_PATH, ApiClient, UsageError

_DESCRIPTION = """\
Search data that belongs to this agent instance.

The chat type searches this session. Every other type is the one search over
everything the owner can open in this workspace, through the context service
the platform attests: everything, or a folder such as memory/, chats, traces,
outputs/, files/, meetings/ (also meetingnote or meetingnotes), skills/<name>/,
agents/ or docs/ (--path narrows the same way). Plain words match one
case-insensitive substring per item;
-F matches an exact, case-sensitive string and -E a regular expression, and
both return every matching line with its path and line number, like grep.
Personal searches require ACTL_PERSONAL_CONTEXT.

Agents with MCP tools have the same search built in on the agentsky server:
search_context and read_context for this search, search_events and read_event
for the work log. Prefer them; this command keeps working for shells with no
MCP client.
"""

_LEGACY_SCOPES = {
    "everything", "memory", "sessions", "artifacts", "traces", "chats",
    "meetings", "meetingnote", "meetingnotes",
}


def register(subparsers) -> argparse.ArgumentParser:
    parser = subparsers.add_parser(
        "grep",
        help="search this agent's history",
        description=_DESCRIPTION,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("type", help="chat, everything, or a folder such as meetings/, memory/, skills/<name>/, files/, docs/")
    parser.add_argument("pattern", help="text to search for")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("-F", "--fixed-strings", action="store_true", help="match the pattern exactly, case included; every matching line")
    mode.add_argument("-E", "--extended-regexp", action="store_true", help="the pattern is a regular expression; every matching line")
    parser.add_argument("-i", "--ignore-case", action="store_true", help="with -E, ignore case")
    parser.add_argument("--path", help="only hits under this folder, such as skills/review/ (overrides the type)")
    parser.add_argument("-n", "--limit", type=int, help="maximum hits (chat: 50, 1..500; context: 20, 1..100)")
    parser.add_argument("--since", help="ISO date/time or relative span like 7d, 24h, 30m")
    parser.add_argument("--role", choices=["user", "agent", "system"], help="limit chat by role")
    parser.add_argument("--until", help="exclusive ISO date/time upper bound for personal context")
    parser.add_argument("--cursor", help="continue a personal context search")
    parser.set_defaults(handler=run_grep)
    return parser


def _query(args: argparse.Namespace) -> str:
    if args.fixed_strings:
        return f'"{args.pattern}"'
    if args.extended_regexp:
        return f"/{args.pattern}/{'i' if args.ignore_case else ''}"
    if args.ignore_case:
        raise UsageError("-i applies to -E; plain words already ignore case")
    return args.pattern


def _personal(args: argparse.Namespace) -> bool:
    return args.type != "chat" and (args.type in _LEGACY_SCOPES or "/" in args.type or args.path is not None)


def run_grep(args: argparse.Namespace, client: ApiClient) -> int:
    if not args.pattern:
        raise UsageError("pattern must be non-empty")
    if _personal(args):
        if args.role:
            raise UsageError("--role is only supported for chat")
        grant = os.environ.get("ACTL_PERSONAL_CONTEXT", "").strip()
        if not grant:
            raise UsageError("ACTL_PERSONAL_CONTEXT is required for personal context searches")
        authority = client.request("GET", "/api/v1/agent/context", headers={"X-Personal-Context": grant}, allow_redirects=False).json()
        endpoint = authority.get("contextSearchUrl") if isinstance(authority, dict) else None
        if not isinstance(endpoint, str):
            raise UsageError("The platform did not attest a personal context search URL")
        parsed = urllib.parse.urlsplit(endpoint)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise UsageError("The platform returned an invalid personal context search URL")
        query = {"scope": args.path or args.type, "q": _query(args), "limit": str(args.limit if args.limit is not None else 20)}
        if args.since:
            relative = re.fullmatch(r"(\d+)([dhm])", args.since)
            if relative:
                seconds = int(relative[1]) * {"d": 86400, "h": 3600, "m": 60}[relative[2]]
                try:
                    query["since"] = (datetime.now(timezone.utc) - timedelta(seconds=seconds)).isoformat()
                except OverflowError as error:
                    raise UsageError("--since is outside the supported date range") from error
            else:
                query["since"] = args.since
        if args.until:
            query["until"] = args.until
        if args.cursor:
            query["cursor"] = args.cursor
        response = client.request("GET", f"{endpoint}?{urllib.parse.urlencode(query)}", headers={"X-Personal-Context": grant}, allow_redirects=False)
        print(json.dumps(response.json(), ensure_ascii=False))
        return 0
    if args.until or args.cursor or args.fixed_strings or args.extended_regexp or args.ignore_case:
        raise UsageError("--until, --cursor, -F, -E and -i require a personal context search type")
    query = {
        "type": args.type,
        "q": args.pattern,
        "limit": str(args.limit if args.limit is not None else 50),
    }
    if args.since:
        query["since"] = args.since
    if args.role:
        query["role"] = args.role
    response = client.request("GET", f"{GREP_PATH}?{urllib.parse.urlencode(query)}")
    print(json.dumps(response.json(), ensure_ascii=False))
    return 0

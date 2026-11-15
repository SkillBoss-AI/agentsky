"""Top-level ``people`` command: the people who may send this session turns."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient

PEOPLE_PATH = "/api/v1/agent/people"

_DESCRIPTION = """\
The people who may send this session turns: its owner, its workspace's members
when the workspace can see it, and people it was shared with to message, each
with a name and a user_id. Email addresses are never shown here.

A person's user_id is the verified id an ask_user question's requiredUserId
takes when only that person may answer.
"""


def register(subparsers) -> argparse.ArgumentParser:
    parser = subparsers.add_parser(
        "people",
        help="the people who may send this session turns, with their user_id",
        description=_DESCRIPTION,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.set_defaults(handler=run)
    return parser


def run(args: argparse.Namespace, client: ApiClient) -> int:
    payload = client.request("GET", PEOPLE_PATH).json()
    print(json.dumps({"people": payload.get("people", [])}, ensure_ascii=False))
    return 0

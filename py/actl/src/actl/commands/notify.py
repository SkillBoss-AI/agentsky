"""Tell the person about this chat when they are not reading it."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient, UsageError

NOTIFY_PATH = "/api/v1/agent/notify"


def register(subparsers) -> argparse.ArgumentParser:
    notify = subparsers.add_parser(
        "notify",
        help="tell the person about this chat when they are not reading it",
        description=(
            "Say what, never how: the person's choices and where they are decide the channel "
            "(a pop-up, a system notification, then phone and email if unseen), and a click "
            "opens this chat. Use it for news they must not miss; a question you need answered "
            "belongs in the chat. At most 30 an hour reach one person."
        ),
    )
    notify.add_argument("--kind", required=True, help="needs_you when something waits on them, or done when work finished")
    notify.add_argument("--title", required=True, help="one line that stands alone (up to 120 characters)")
    notify.add_argument("--body", help="an optional second line (up to 300 characters)")
    notify.set_defaults(handler=run_notify)
    return notify


def run_notify(args: argparse.Namespace, client: ApiClient) -> int:
    if args.kind not in ("needs_you", "done"):
        raise UsageError("--kind is needs_you or done")
    body = {"kind": args.kind, "title": args.title, **({"body": args.body} if args.body else {})}
    print(json.dumps(client.request("POST", NOTIFY_PATH, json_body=body).json(), ensure_ascii=False))
    return 0

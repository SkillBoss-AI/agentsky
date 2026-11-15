"""Send an email from the workspace; the person approves each one first."""

from __future__ import annotations

import argparse
import json
import sys

from actl.api import ApiClient, UsageError

EMAIL_PATH = "/api/v1/agent/email"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "email",
        help="send an email; the person approves it first",
        description=(
            "Send one plain-text email from this workspace. The first call asks the person "
            "in the chat and sends nothing: end your turn. Once they allow it, run the same "
            "command again and exactly what they saw is sent, once. Replies go to the person."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")
    send = verbs.add_parser("send", help="ask to send an email, or send it once the person allowed it")
    send.add_argument("--to", required=True, action="append", help="a recipient address; repeat for up to 5")
    send.add_argument("--subject", required=True, help="a one-line subject")
    body = send.add_mutually_exclusive_group(required=True)
    body.add_argument("--text", help="the plain-text body")
    body.add_argument("--text-file", help="read the body from a file (- for stdin)")
    send.set_defaults(handler=run_send)
    return group


def run_send(args: argparse.Namespace, client: ApiClient) -> int:
    text = args.text if args.text is not None else _read(args.text_file)
    if not text.strip():
        raise UsageError("the email needs a body")
    response = client.request("POST", EMAIL_PATH, json_body={"to": args.to, "subject": args.subject, "text": text})
    print(json.dumps(response.json(), ensure_ascii=False))
    return 0


def _read(path: str) -> str:
    if path == "-":
        return sys.stdin.read()
    with open(path, encoding="utf-8") as handle:
        return handle.read()

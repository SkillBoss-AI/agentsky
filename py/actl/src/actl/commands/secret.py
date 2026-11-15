"""Ask the person for a credential; it goes to their vault, never to this sandbox."""

from __future__ import annotations

import argparse
import re
import uuid

from actl.api import MESSAGES_PATH, ApiClient, UsageError
from actl.commands.message import require_delivery_receipts

NAME = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
HOST = re.compile(r"^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$")
HEADER = re.compile(r"^[A-Za-z0-9-]{1,64}$")


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "secret",
        help="ask the person for a credential; it goes to their vault, never to you",
        description=(
            "Shows the person a credential form in this chat. What they enter is saved in their "
            "vault and set on HTTPS requests to the one host you name, by the egress proxy: the "
            "value never enters this sandbox or the conversation. Never ask for a credential in "
            "chat. Their answer arrives as your next message, starting with "
            "[vault secret NAME for HOST]; then make the request (any non-empty placeholder "
            "where a tool insists on a token). The form goes to the person whose turn asked, and what "
            "they save is used only in their own turns: when another person's turn needs the same "
            "name, request it again in that turn, so they add their own."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")
    request = verbs.add_parser("request", help="show the person a credential form for one host")
    request.add_argument("--name", required=True, help="an environment-style name for one service's credential, such as GITHUB_TOKEN")
    request.add_argument("--host", required=True, help="the one public hostname it is sent to, such as api.github.com")
    request.add_argument("--reason", required=True, help="why you need it, shown to the person")
    request.add_argument("--header", default="Authorization", help="the HTTP header it goes in (default: Authorization)")
    request.add_argument("--value-template", default="Bearer {secret}", help='how the header is built (default: "Bearer {secret}"; use "{secret}" for x-api-key style headers)')
    request.add_argument("--thread", help="the [thread:...] id of the message you are answering, as for actl message post")
    request.set_defaults(handler=run_request)
    return group


def secret_request_parts(name: str, host: str, header: str, value_template: str, reason: str, request_id: str) -> list[dict]:
    """The credential form's message parts, as the chat renders them."""
    args = {"requestId": request_id, "name": name, "host": host, "header": header, "valueTemplate": value_template, "reason": reason}
    return [
        {"index": 0, "type": "tool_call", "call_id": request_id, "tool_name": "request_secret", "args": args},
        {"index": 1, "type": "tool_result", "call_id": request_id, "tool_name": "request_secret", "status": "ok", "result": {"displayed": True}},
    ]


def run_request(args: argparse.Namespace, client: ApiClient) -> int:
    host = args.host.strip().lower()
    if not NAME.match(args.name):
        raise UsageError("--name is upper case letters, digits and underscores, naming one service's credential (GITHUB_TOKEN, not TOKEN)")
    if not HOST.match(host):
        raise UsageError("--host is one public hostname, such as api.github.com, without a scheme, port or path")
    if not HEADER.match(args.header):
        raise UsageError("--header is an HTTP header name, such as Authorization or x-api-key")
    if args.value_template.count("{secret}") != 1:
        raise UsageError('--value-template contains {secret} exactly once, such as "Bearer {secret}"')
    if not args.reason.strip():
        raise UsageError("--reason says why you need it")
    request_id = f"{args.name.lower().replace('_', '-')}-{uuid.uuid4().hex[:12]}"
    body: dict = {"parts": secret_request_parts(args.name, host, args.header, args.value_template, args.reason.strip(), request_id)}
    if args.thread:
        body["thread"] = args.thread
    response = client.request("POST", MESSAGES_PATH, json_body=body, max_attempts=1, raise_for_status=False, allow_redirects=False)
    require_delivery_receipts(response, args.thread)
    print(request_id)
    return 0

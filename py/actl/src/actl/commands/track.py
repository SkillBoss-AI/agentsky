"""Tracking boards: read one, and state where an item stands."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from actl.api import ApiClient

TRACKING_PATH = "/api/v1/agent/tracking"
STAGES = ["planned", "in_progress", "awaiting_merge", "merged", "live", "closed"]


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser("track", help="the person's tracking boards: write your item on a real change")
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    listing = verbs.add_parser("list", help="the person's boards, and the method writers follow")
    listing.set_defaults(handler=run_list)

    read = verbs.add_parser("read", help="one board's items")
    read.add_argument("--board", help="needed when the person has more than one")
    read.add_argument("--serving", help="for a board's check: the commit serving now, to learn which merges are inside it")
    read.set_defaults(handler=run_read)

    write = verbs.add_parser("set", help="state where an item stands; it reads as stated until the board's routine checks it")
    write.add_argument("item", nargs="?", help="a stable lowercase-with-hyphens id, one per outcome")
    write.add_argument("--board", help="needed when the person has more than one")
    write.add_argument("--file", type=Path, help="a JSON array of items to write at once, instead of the options below")
    write.add_argument("--title", help="the outcome in plain words; needed for a new item")
    write.add_argument("--lane", help="the product or area")
    write.add_argument("--stage", choices=STAGES, help="needed for a new item")
    write.add_argument("--now", help="where it stands")
    write.add_argument("--gap", help="what is missing")
    write.add_argument("--owner", help="who has it")
    write.add_argument("--ask", help="the one thing the person must do; sets needs_you")
    write.add_argument("--stuck", action=argparse.BooleanOptionalAction, default=None, help="no live owner or trigger is moving it")
    write.add_argument("--link", action="append", default=[], metavar="LABEL=URL", help="an https link; repeat for more")
    write.set_defaults(handler=run_set)
    return group


def _send(client: ApiClient, body: dict) -> int:
    print(json.dumps(client.request("POST", TRACKING_PATH, json_body=body).json()))
    return 0


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    return _send(client, {"op": "list"})


def run_read(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "read"}
    if args.board:
        body["board"] = args.board
    if args.serving:
        body["serving"] = args.serving
    return _send(client, body)


def _item(args: argparse.Namespace) -> dict:
    if not args.item:
        raise SystemExit("actl track set: name an item, or pass --file")
    item = {"id": args.item}
    for field in ("title", "lane", "stage", "now", "gap", "owner", "ask", "stuck"):
        value = getattr(args, field)
        if value is not None:
            item[field] = value
    if args.ask:
        item["needs_you"] = True
    if args.link:
        pairs = [link.partition("=") for link in args.link]
        item["links"] = [{"label": label, "url": url} for label, _, url in pairs]
    return item


def run_set(args: argparse.Namespace, client: ApiClient) -> int:
    items = json.loads(args.file.read_text()) if args.file else [_item(args)]
    return _send(client, {"op": "set", "items": items, **({"board": args.board} if args.board else {})})

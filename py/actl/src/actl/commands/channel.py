"""Post into the person's other chats; the person approves each post first."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient

CHANNEL_PATH = "/api/v1/agent/channel"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "channel",
        help="post into the person's other chats; the person approves it first",
        description=(
            "Your own conversation is `actl message post`. This reaches the person's other "
            "connected chats in this workspace (Slack channels, Telegram groups, ...). `list` "
            "shows them. The first `post` asks the person and posts nothing: end your turn. "
            "Once they allow it, run the same command again and exactly that text is posted, once."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")
    listing = verbs.add_parser("list", help="the chats the person connected in this workspace")
    listing.set_defaults(handler=run_list)
    post = verbs.add_parser("post", help="ask to post into a chat, or post once the person allowed it")
    post.add_argument("--thread", required=True, help="a thread id starting with a channel_id from `actl channel list`")
    post.add_argument("--text", required=True, help="the markdown to post (up to 4000 characters)")
    post.set_defaults(handler=run_post)
    return group


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    print(json.dumps(client.request("GET", CHANNEL_PATH).json(), ensure_ascii=False))
    return 0


def run_post(args: argparse.Namespace, client: ApiClient) -> int:
    response = client.request("POST", CHANNEL_PATH, json_body={"thread_id": args.thread, "text": args.text})
    print(json.dumps(response.json(), ensure_ascii=False))
    return 0

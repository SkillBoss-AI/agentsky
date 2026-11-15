"""Share a server you run in this sandbox at an address of its own."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient

PORTS_PATH = "/api/v1/agent/ports"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "port",
        help="share a server running in this sandbox at its own address",
        description=(
            "Expose a local server (a web app, an API) at an address of its own, as the person "
            "your turn acts for. The address is private: it opens only for people who may use "
            "this session. Only a person can make an address public. Start the server first "
            "(`actl serve start`)."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    expose = verbs.add_parser("expose", help="share a port privately; prints its address")
    expose.add_argument("port", type=int, help="the port the server listens on, 1024 to 65535")
    expose.set_defaults(handler=run_expose)

    listing = verbs.add_parser("list", help="the ports this sandbox shares")
    listing.set_defaults(handler=run_list)

    unexpose = verbs.add_parser("unexpose", help="stop sharing a port; its address stops answering")
    unexpose.add_argument("port", type=int)
    unexpose.set_defaults(handler=run_unexpose)
    return group


def run_expose(args: argparse.Namespace, client: ApiClient) -> int:
    answer = client.request("PUT", PORTS_PATH, json_body={"port": args.port}).json()
    print(json.dumps(answer, ensure_ascii=False))
    return 0


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    print(json.dumps(client.request("GET", PORTS_PATH).json(), ensure_ascii=False))
    return 0


def run_unexpose(args: argparse.Namespace, client: ApiClient) -> int:
    client.request("DELETE", f"{PORTS_PATH}?port={args.port}")
    print(json.dumps({"port": args.port, "exposed": False}))
    return 0

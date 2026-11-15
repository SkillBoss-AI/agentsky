"""Show something in this session's right panel, for whoever is watching."""

from __future__ import annotations

import argparse
import json
import uuid

from actl.api import ApiClient

SHOW_PATH = "/api/v1/agent/show"
# The kinds POST /sessions/{id}/show takes, in SHOW_KINDS order (ts/packages/spec/src/session-show.ts); a test
# reads that file and holds this tuple equal to it.
KINDS = (
    "artifact",
    "browser",
    "pull_request",
    "changes",
    "story",
    "schedules",
    "notes",
    "status_update",
    "background_tasks",
    "files",
)


def register(subparsers) -> argparse.ArgumentParser:
    parser = subparsers.add_parser(
        "show",
        help="show a finished result in the person's right panel",
        description=(
            "Shows an artifact, this session's browser, a pull request, the changes, the story, "
            "the automations, the notes, the status board, the background tasks or the shared files "
            "to whoever is watching. Use it when seeing the work would help; "
            "ordinary activity should not open the panel. The person can close it."
        ),
    )
    parser.add_argument("--kind", required=True, choices=KINDS)
    parser.add_argument("--id", help="the artifact id")
    parser.add_argument("--version", type=int, help="an artifact's version (default: the latest)")
    parser.add_argument("--url", help="the GitHub pull request URL")
    parser.set_defaults(handler=run)
    return parser


def run(args: argparse.Namespace, client: ApiClient) -> int:
    resource: dict[str, object] = {"kind": args.kind}
    if args.id is not None:
        resource["id"] = args.id
    if args.version is not None:
        resource["version"] = args.version
    if args.url is not None:
        resource["url"] = args.url
    body = {"resource": resource, "request_id": uuid.uuid4().hex}
    print(json.dumps(client.request("POST", SHOW_PATH, json_body=body).json(), ensure_ascii=False))
    return 0

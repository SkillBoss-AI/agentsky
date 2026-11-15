"""Read and update only the team memory stores attached to this session."""

from __future__ import annotations

import argparse
import json
import urllib.parse
from pathlib import Path

from actl.api import ApiClient, MEMORY_STORE_PATH, UsageError


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "memory-store",
        help="read attached team memories and update explicitly writable stores",
        description=(
            "Team memory is shared with other sessions. List attached stores first, "
            "read a memory before updating, and use its content_sha256 to avoid "
            "overwriting a concurrent change. Only session attachments with "
            "read_write access can create or update."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    listing = verbs.add_parser("list", help="list this session's attached stores and access")
    listing.set_defaults(handler=run_list)

    memories = verbs.add_parser("memories", help="list memory paths in an attached store")
    memories.add_argument("resource_id", help="attached store id from memory-store list")
    memories.add_argument("--path-prefix", default="/", help="directory prefix ending in / (default: /)")
    memories.add_argument("--depth", type=int, choices=[0, 1], default=0)
    memories.add_argument("--limit", type=int, default=100, help="1–100 entries")
    memories.add_argument("--after", help="next_cursor from the previous page")
    memories.set_defaults(handler=run_memories)

    get = verbs.add_parser("get", help="read current content and SHA before updating")
    get.add_argument("resource_id", help="attached store id")
    get.add_argument("memory_id", help="memory id from memories")
    get.set_defaults(handler=run_get)

    create = verbs.add_parser("create", help="create a shared memory (requires read_write)")
    create.add_argument("resource_id", help="attached store id")
    create.add_argument("path", help="absolute path within the store, such as /project/decision.md")
    create.add_argument("--content-file", required=True, help="UTF-8 file containing the reusable fact")
    create.set_defaults(handler=run_create)

    update = verbs.add_parser("update", help="replace content only if its SHA is still current")
    update.add_argument("resource_id", help="attached store id")
    update.add_argument("memory_id", help="memory id from get")
    update.add_argument("--content-file", required=True, help="UTF-8 file with the new content")
    update.add_argument("--if-sha", required=True, help="content_sha256 from the latest get")
    update.set_defaults(handler=run_update)

    return group


def _print(response) -> int:
    print(json.dumps(response.json(), ensure_ascii=False))
    return 0


def _content(path: str) -> str:
    try:
        return Path(path).read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        raise UsageError(f"cannot read UTF-8 content file {path}: {exc}") from exc


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    return _print(client.request("GET", f"{MEMORY_STORE_PATH}?op=list"))


def run_memories(args: argparse.Namespace, client: ApiClient) -> int:
    if not 1 <= args.limit <= 100:
        raise UsageError("--limit must be 1–100")
    if not args.path_prefix.endswith("/"):
        raise UsageError("--path-prefix must end with /")
    query = {"op": "memories", "resource_id": args.resource_id, "path_prefix": args.path_prefix,
             "depth": str(args.depth), "limit": str(args.limit)}
    if args.after:
        query["after"] = args.after
    return _print(client.request("GET", f"{MEMORY_STORE_PATH}?{urllib.parse.urlencode(query)}"))


def run_get(args: argparse.Namespace, client: ApiClient) -> int:
    query = urllib.parse.urlencode({"op": "get", "resource_id": args.resource_id, "memory_id": args.memory_id})
    return _print(client.request("GET", f"{MEMORY_STORE_PATH}?{query}"))


def run_create(args: argparse.Namespace, client: ApiClient) -> int:
    return _print(client.request("POST", MEMORY_STORE_PATH,
                                 json_body={"op": "create", "resource_id": args.resource_id,
                                            "path": args.path, "content": _content(args.content_file)},
                                 max_attempts=1))


def run_update(args: argparse.Namespace, client: ApiClient) -> int:
    return _print(client.request("POST", MEMORY_STORE_PATH,
                                 json_body={"op": "update", "resource_id": args.resource_id,
                                            "memory_id": args.memory_id, "content": _content(args.content_file),
                                            "content_sha256": args.if_sha},
                                 max_attempts=1))

"""Publish a result of this task so the person can open and share it, and read the workspace's design systems."""

from __future__ import annotations

import argparse
import base64
import json
import os
import uuid

from actl import task_files
from actl.api import ApiClient, UsageError

ARTIFACT_PATH = "/api/v1/agent/artifact"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "artifact",
        help="publish files from the task/ folder as a named result",
        description=(
            "An artifact is a named, versioned result of the task, made from files in the "
            "task/ folder. Publishing again under the same name adds a new version. The "
            "person can open it and share it; you cannot make it public yourself."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    publish = verbs.add_parser("publish", help="publish files or folders under task/ as a new version")
    publish.add_argument("--name", required=True, help="what the person will see it called")
    publish.add_argument("--path", action="append", required=True, help="a file or folder relative to task/; repeat for several")
    publish.add_argument("--entry", help="the file to open first, relative to task/ (default: the only file, or index.html)")
    publish.add_argument(
        "--base",
        type=int,
        help="the version you read; refused if someone has made another version since, such as the person's edit",
    )
    publish.set_defaults(handler=run_publish)

    save = verbs.add_parser("save", help="save one edited file as the next version of an artifact this task published")
    save.add_argument("--id", required=True, help="the artifact id, from `actl artifact list`")
    save.add_argument("--path", required=True, help="the file inside the artifact, as `actl artifact read` names it")
    save.add_argument("--base", required=True, type=int, help="the version you read; refused if someone has made another since")
    save.add_argument("--from", dest="source", help="the local file to save, relative to task/ (default: --path)")
    save.set_defaults(handler=run_save)

    listing = verbs.add_parser("list", help="the artifacts this task has published")
    listing.add_argument(
        "--design-systems",
        action="store_true",
        help="list the workspace's design systems instead (any task's); read one's project/README.md before using it",
    )
    listing.set_defaults(handler=run_list)

    read = verbs.add_parser("read", help="print one text file of an artifact in this workspace")
    read.add_argument("--id", required=True, help="the artifact id, from `actl artifact list`")
    read.add_argument(
        "--path",
        default="project/README.md",
        help="the file to print; for a design system, relative to its folder (default: project/README.md)",
    )
    read.set_defaults(handler=run_read)
    return group


def _strip(path: str) -> str:
    cleaned = path.strip()
    for prefix in ("/workspace/task/", "task/", "./task/"):
        if cleaned.startswith(prefix):
            return cleaned[len(prefix):]
    return cleaned


def run_publish(args: argparse.Namespace, client: ApiClient) -> int:
    workdir = os.environ.get("AGENT_WORKDIR", "").strip() or "/workspace"
    session_dir = os.environ.get("AGENT_SESSION_DIR", "").strip() or "/data/session"
    # What is published is what the platform holds, so save the folder first.
    task_files.push(client, workdir, os.path.join(session_dir, task_files.MANIFEST_NAME))
    body = {"op": "publish", "name": args.name, "paths": [_strip(path) for path in args.path]}
    if args.entry:
        body["entry"] = _strip(args.entry)
    if args.base is not None:
        body["base_version"] = args.base
    print(json.dumps(client.request("POST", ARTIFACT_PATH, json_body=body, max_attempts=1).json(), ensure_ascii=False))
    return 0


def run_save(args: argparse.Namespace, client: ApiClient) -> int:
    workdir = os.environ.get("AGENT_WORKDIR", "").strip() or "/workspace"
    local = _strip(args.source or args.path)
    try:
        with open(os.path.join(workdir, "task", local), "rb") as source:
            content = base64.b64encode(source.read()).decode("ascii")
    except OSError as exc:
        raise UsageError(f"cannot read task/{local}: {exc.strerror}; pass the edited file with --from") from exc
    # One request id for this save, so a retried request cannot make a second version.
    body = {
        "op": "save",
        "artifact_id": args.id,
        "path": _strip(args.path),
        "base_version": args.base,
        "content_base64": content,
        "request_id": uuid.uuid4().hex,
    }
    print(json.dumps(client.request("POST", ARTIFACT_PATH, json_body=body).json(), ensure_ascii=False))
    return 0


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "list", "kind": "design_system"} if args.design_systems else {"op": "list"}
    print(json.dumps(client.request("POST", ARTIFACT_PATH, json_body=body).json(), ensure_ascii=False))
    return 0


def run_read(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "read", "artifact_id": args.id, "path": args.path}
    print(client.request("POST", ARTIFACT_PATH, json_body=body).json()["content"])
    return 0

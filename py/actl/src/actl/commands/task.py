"""The task's shared folder: what is in it, fetch others' changes, save yours."""

from __future__ import annotations

import base64
import hashlib
from pathlib import Path
import argparse
import json
import os

from actl import task_files
from actl.api import ApiClient, ApiError, UsageError


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "task",
        help="files shared by every agent working on this task",
        description=(
            "The task/ folder in your working directory is shared with every agent "
            "on this task. It is saved when your turn ends and refreshed when a turn "
            "starts; use these commands to do either sooner."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")
    files = verbs.add_parser("files", help="list, pull or push the shared task/ folder")
    files.add_argument("action", choices=["list", "pull", "push", "get"], help="list what the task holds, fetch others' changes, or save yours now")
    files.add_argument("path", nargs="?", help="task-file path to get")
    files.add_argument("--version", help="immutable saved version id")
    files.add_argument("--out", type=Path, help="local destination for get")
    files.set_defaults(handler=run_files)
    return group


def _workdir() -> str:
    return os.environ.get("AGENT_WORKDIR", "").strip() or "/workspace"


def _manifest_path() -> str:
    root = os.environ.get("AGENT_SESSION_DIR", "").strip() or "/data/session"
    return os.path.join(root, task_files.MANIFEST_NAME)


def run_files(args: argparse.Namespace, client: ApiClient) -> int:
    if args.action == "get":
        if not args.path or not args.version or not args.out:
            raise UsageError("get requires PATH --version VERSION_ID --out DESTINATION")
        payload = client.request("POST", task_files.TASK_FILES_PATH, json_body={
            "op": "get", "path": args.path, "version_id": args.version,
        }).json()
        receipt = payload.get("file", {})
        try:
            data = base64.b64decode(payload["dataB64"], validate=True)
        except (ValueError, KeyError, TypeError) as exc:
            raise ApiError("invalid task-file bytes") from exc
        if receipt.get("version_id") != args.version or receipt.get("path") != args.path or hashlib.sha256(data).hexdigest() != receipt.get("sha256"):
            raise ApiError("task-file receipt does not match the requested version and bytes")
        args.out.write_bytes(data)
        print(json.dumps({"file": receipt, "saved_to": str(args.out)}, ensure_ascii=False))
        return 0
    if args.path or args.version or args.out:
        raise UsageError("PATH, --version and --out only apply to get")
    if args.action == "list":
        print(json.dumps(client.request("POST", task_files.TASK_FILES_PATH, json_body={"op": "list"}).json(), ensure_ascii=False))
        return 0
    sync = task_files.pull if args.action == "pull" else task_files.push
    print(json.dumps(sync(client, _workdir(), _manifest_path()).as_dict(), ensure_ascii=False))
    return 0

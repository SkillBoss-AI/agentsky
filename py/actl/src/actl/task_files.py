"""The task's shared folder, synced with the platform.

Every session of a task has a ``task/`` folder in its working directory. The
platform holds the current file at each path; this module copies in what
others wrote (``pull``) and sends what this session wrote (``push``). A small
manifest remembers the content each path had at the last sync, which is how a
local edit is told apart from a remote one.

When both sides changed a path, the local file is kept and sent by the next
push; the platform then records both writes and marks the later one a
conflict. Nothing here raises for a single bad file: it is skipped and
reported, so one problem never loses the rest of the folder.
"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from urllib.parse import urlencode
from typing import IO, cast
from dataclasses import dataclass, field

from actl.api import ApiClient, ApiError

TASK_FILES_PATH = "/api/v1/agent/task-files"
#: Folder name inside the working directory.
TASK_DIR = "task"
MANIFEST_NAME = "task-files.json"


@dataclass
class SyncReport:
    """What one pull or push did, by path."""

    pulled: list[str] = field(default_factory=list)
    pushed: list[str] = field(default_factory=list)
    removed: list[str] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)
    skipped: dict[str, str] = field(default_factory=dict)

    def summary(self) -> str:
        return (
            f"pulled={len(self.pulled)} pushed={len(self.pushed)} removed={len(self.removed)} "
            f"conflicts={len(self.conflicts)} skipped={len(self.skipped)}"
        )

    def as_dict(self) -> dict:
        return {
            "pulled": self.pulled,
            "pushed": self.pushed,
            "removed": self.removed,
            "conflicts": self.conflicts,
            "skipped": self.skipped,
        }


def task_root(workdir: str) -> str:
    """The shared folder for a working directory."""
    return os.path.join(os.path.realpath(workdir), TASK_DIR)


def read_manifest(path: str) -> dict[str, str]:
    """Path to content hash at the last sync; empty when absent or unreadable."""
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return {}
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(data, dict) else {}


def write_manifest(path: str, manifest: dict[str, str]) -> None:
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = f"{path}.{os.getpid()}.part"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, sort_keys=True)
    os.replace(tmp, path)


class _HashedUpload:
    """Hash the actual request bytes; retry rewinds restart the digest."""

    def __init__(self, file: IO[bytes]):
        self.file = file
        self.digest = hashlib.sha256()

    def read(self, size: int = -1) -> bytes:
        data = self.file.read(size)
        self.digest.update(data)
        return data

    def tell(self) -> int:
        return self.file.tell()

    def seek(self, offset: int, whence: int = 0) -> int:
        position = self.file.seek(offset, whence)
        self.digest = hashlib.sha256()
        return position


def _inside(root: str, relative: str) -> str | None:
    target = os.path.realpath(os.path.join(root, relative))
    return target if target.startswith(root + os.sep) else None


def local_files(root: str) -> tuple[dict[str, str], dict[str, str]]:
    """Every regular file under ``root`` as path to hash, plus what was left
    out and why. Symbolic links are never followed or sent."""
    found: dict[str, str] = {}
    skipped: dict[str, str] = {}
    if not os.path.isdir(root):
        return found, skipped
    for directory, names, files in os.walk(root, followlinks=False):
        names[:] = [name for name in names if not os.path.islink(os.path.join(directory, name))]
        for name in files:
            full = os.path.join(directory, name)
            relative = os.path.relpath(full, root).replace(os.sep, "/")
            if os.path.islink(full) or not os.path.isfile(full):
                skipped[relative] = "not a regular file"
                continue
            try:
                with open(full, "rb") as fh:
                    found[relative] = hashlib.file_digest(fh, "sha256").hexdigest()
            except OSError as exc:
                skipped[relative] = str(exc)
    return found, skipped


def _call(client: ApiClient, body: dict) -> dict:
    payload = client.request("POST", TASK_FILES_PATH, json_body=body, timeout=60.0).json()
    return payload if isinstance(payload, dict) else {}


def pull(client: ApiClient, workdir: str, manifest_path: str) -> SyncReport:
    """Bring in what others wrote since the last sync. A path changed on both
    sides keeps the local file; a path removed remotely is removed here only
    when the local copy is untouched."""
    report = SyncReport()
    root = task_root(workdir)
    os.makedirs(root, exist_ok=True)
    remote = {
        entry["path"]: entry["sha256"]
        for entry in _call(client, {"op": "list"}).get("files", [])
        if isinstance(entry, dict) and isinstance(entry.get("path"), str) and isinstance(entry.get("sha256"), str)
    }
    manifest = read_manifest(manifest_path)
    local, report.skipped = local_files(root)
    for path, sha in sorted(remote.items()):
        here = local.get(path)
        if here == sha:
            manifest[path] = sha
            continue
        if here is not None and here != manifest.get(path):
            report.conflicts.append(path)
            continue
        target = _inside(root, path)
        if target is None:
            report.skipped[path] = "path leaves the task folder"
            continue
        try:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            # A unique sibling prevents concurrent sync attempts sharing partial bytes.
            with tempfile.NamedTemporaryFile(dir=os.path.dirname(target), suffix=".part", delete=False) as fh:
                tmp = fh.name
                try:
                    response = client.transfer("GET", f"{TASK_FILES_PATH}?{urlencode({'path': path})}", destination=fh.file)
                    fh.flush()
                    with open(tmp, "rb") as downloaded:
                        received_sha = hashlib.file_digest(downloaded, "sha256").hexdigest()
                    expected_sha = response.headers.get("etag", "").strip('"')
                    if received_sha != sha or expected_sha != sha:
                        raise ValueError("download does not match the saved file SHA-256")
                    if int(response.headers.get("content-length", "-1")) != fh.seek(0, 2):
                        raise ValueError("download does not match the saved file length")
                    os.replace(tmp, target)
                finally:
                    if os.path.exists(tmp):
                        os.unlink(tmp)
        except (ApiError, OSError, ValueError) as exc:
            report.skipped[path] = str(exc)
            continue
        manifest[path] = sha
        report.pulled.append(path)
    for path in sorted(set(manifest) - set(remote)):
        here = local.get(path)
        if here is None:
            del manifest[path]
        elif here == manifest[path]:
            target = _inside(root, path)
            if target is not None:
                try:
                    os.unlink(target)
                    report.removed.append(path)
                except OSError as exc:
                    report.skipped[path] = str(exc)
            del manifest[path]
    write_manifest(manifest_path, manifest)
    return report


def push(client: ApiClient, workdir: str, manifest_path: str) -> SyncReport:
    """Send what changed here since the last sync, and remove remotely what
    was deleted here. A write over something this session had not seen is
    still made; the platform reports it and it is listed under conflicts."""
    report = SyncReport()
    root = task_root(workdir)
    manifest = read_manifest(manifest_path)
    local, report.skipped = local_files(root)
    for path, sha in sorted(local.items()):
        if manifest.get(path) == sha:
            continue
        try:
            with open(os.path.join(root, path), "rb") as fh:
                upload = _HashedUpload(fh)
                result = client.transfer(
                    "PUT", f"{TASK_FILES_PATH}?{urlencode({'path': path, 'base_sha256': manifest.get(path, '')})}",
                    # transfer only uses the seek/read/tell portion of a file.
                    source=cast(IO[bytes], upload),
                ).json()
            if not isinstance(result, dict):
                raise ApiError("upload did not return saved file metadata")
            saved_file = result.get("file")
            uploaded_sha = saved_file.get("sha256") if isinstance(saved_file, dict) else None
            if not isinstance(uploaded_sha, str) or uploaded_sha != upload.digest.hexdigest():
                raise ApiError("upload receipt does not match the sent file SHA-256")
        except (ApiError, OSError) as exc:
            report.skipped[path] = str(exc)
            continue
        manifest[path] = uploaded_sha
        report.pushed.append(path)
        if result.get("conflict"):
            report.conflicts.append(path)
    for path in sorted(set(manifest) - set(local)):
        if path in report.skipped:
            continue
        try:
            _call(client, {"op": "delete", "path": path})
        except ApiError as exc:
            report.skipped[path] = str(exc)
            continue
        del manifest[path]
        report.removed.append(path)
    write_manifest(manifest_path, manifest)
    return report

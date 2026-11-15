"""The ``message`` command group — communicating with the user (RFC-0019 §5).

``message post`` maps 1:1 to the Agent interface's ``post_message`` output: a
complete, user-facing message routed into the one conversation this agent
serves, rendered on whatever channels the user connected it to.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
from typing import IO
from uuid import UUID

from actl.api import MESSAGES_PATH, ApiClient, ApiError, Response, UsageError

_POST_DESCRIPTION = """\
Post one complete, user-facing message to your user's conversation.

This is the only thing the user ever sees from you. Post when you have
something finished to say; do not post partial thoughts, logs, or progress
chatter unless the user should genuinely see it. If you have nothing to say,
do not post at all.

The channel is always available — never send a test, probe, or
verification message (e.g. "test", "hello", "checking in") just to
confirm the channel works. Probe messages reach the user verbatim and
are noise. Start your work; post only when you have a real result.

Provide the message in exactly one way:
  TEXT            the message as a single argument ('-' reads stdin)
  --stdin         read the message from stdin (long or multi-line content)
  --json FILE     advanced: a raw canonical parts array ('-' reads stdin)
"""

_POST_EPILOG = """\
examples:
  actl message post "Done — the report is at /workspace/report.md."
  git diff --stat | actl message post --stdin
  actl message post --json parts.json
  actl message post --thread telegram:12345 "On it — starting now."
  actl message post --thread telegram:12345 --done --json parts.json

a picture, video or file travels as a media part whose "uri" is the one
`actl asset put` printed:
  actl asset put out.mp4    # prints {"uri": "blob://assets/<id>", ...}
  echo '[{"index": 0, "type": "video", "media_type": "video/mp4",
          "uri": "blob://assets/<id>"}]' | actl message post --json -

exit codes: 0 posted (prints nothing); 1 platform/API error; 2 usage error
"""


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "message",
        help="communicate with the user (post to their conversation)",
        description="Communicate with the user. Everything the user sees goes through"
        " this group; each verb explains itself with --help.",
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")
    history = verbs.add_parser("history", help="read a page of this session's authorized channel history")
    history.add_argument("--thread", required=True, help="exact thread id from the current conversation's [thread:...] tag")
    history.add_argument("--limit", type=int, default=20, help="messages per page (1..50); newest page first, chronological within each page")
    history.add_argument("--cursor", help="opaque next_cursor from this same thread and page size; same-page retries are allowed")
    history.add_argument("--message", help="message id on this page whose files to fetch; requires --files")
    history.add_argument("--files", action="store_true", help="explicitly store this page message's files in the session's Files scope; requires --message")
    history.set_defaults(handler=run_history)
    post = verbs.add_parser(
        "post",
        help="post one complete, user-facing message",
        description=_POST_DESCRIPTION,
        epilog=_POST_EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    post.add_argument("text", nargs="?", metavar="TEXT", help="the message ('-' reads stdin)")
    post.add_argument("--stdin", action="store_true", help="read the message from stdin")
    post.add_argument(
        "--json",
        metavar="FILE",
        dest="json_file",
        help="raw canonical parts array, or {\"parts\": [...], \"marker_ref\": \"...\"};"
        " use a file for replay across an OTA upgrade ('-' reads stdin)",
    )
    post.add_argument(
        "--thread",
        metavar="ID",
        help="thread id from the message's [thread:...] tag; routes this post"
        " into that conversation thread",
    )
    post.add_argument(
        "--task",
        metavar="REF",
        help="legacy task ref from a [task:...] tag; superseded by --thread",
    )
    post.add_argument(
        "--done",
        action="store_true",
        help="mark this post as the final delivery for the thread (clears the"
        " working status); use together with --thread, on exactly one post",
    )
    post.set_defaults(handler=run_post)
    return group


def run_post(args: argparse.Namespace, client: ApiClient) -> int:
    if getattr(args, "task", None) and getattr(args, "thread", None):
        raise UsageError("--task and --thread are mutually exclusive")
    parts, marker_ref = build_message(args)
    if marker_ref and not getattr(args, "thread", None):
        raise UsageError("marker_ref requires --thread")
    _reject_unknown_parts(parts)
    _reject_unrenderable_media(parts)
    body: dict = {"parts": parts}
    if getattr(args, "thread", None):
        body["thread"] = args.thread
    if getattr(args, "task", None):
        body["task"] = args.task
    if getattr(args, "done", False):
        body["done"] = True
    if marker_ref:
        body["marker_ref"] = marker_ref
    try:
        response = client.request(
            "POST", MESSAGES_PATH, json_body=body, max_attempts=1,
            raise_for_status=False, allow_redirects=False,
        )
    except ApiError as exc:
        raise ApiError(f"Message delivery is uncertain. {_CHECK_BEFORE_RETRY}") from exc
    require_delivery_receipts(response, getattr(args, "thread", None))
    return 0  # Unix-quiet on success


_CHECK_BEFORE_RETRY = (
    "Check the conversation and accepted message IDs before retrying; "
    "do not resend successful targets."
)


def require_delivery_receipts(response: Response, thread: str | None) -> None:
    """Fail unless every target confirmed the post with a message id."""
    try:
        body = response.json()
    except ApiError as exc:
        raise ApiError(
            f"No valid delivery receipt was returned (HTTP {response.status}). "
            f"{_CHECK_BEFORE_RETRY}"
        ) from exc
    raw = body.get("deliveries") if isinstance(body, dict) else None
    deliveries = raw if isinstance(raw, list) else []
    confirmed = (isinstance(body, dict) and isinstance(raw, list)
                 and 200 <= response.status < 300 and "error" not in body)
    if thread and not deliveries:
        confirmed = False
    receipts: list[str] = []
    failures: list[str] = []
    for delivery in deliveries:
        if not isinstance(delivery, dict) or not _has_text(delivery.get("thread_id")):
            confirmed = False
            continue
        target = delivery["thread_id"]
        message_id = delivery.get("message_id")
        error = delivery.get("error")
        if _has_text(message_id):
            receipts.append(f"{target}: {message_id}")
        else:
            confirmed = False
        if "error" in delivery:
            confirmed = False
            if _has_text(error):
                failures.append(f"{target}: {error}")
        if thread and target != thread:
            confirmed = False
    if not confirmed:
        detail = f"Message delivery was not fully confirmed (HTTP {response.status})."
        if isinstance(body, dict) and _has_text(body.get("error")):
            detail += f"\n{body['error']}"
        if receipts:
            detail += "\nAccepted message IDs:\n" + "\n".join(receipts)
        if failures:
            detail += "\nUnconfirmed deliveries:\n" + "\n".join(failures)
        raise ApiError(f"{detail}\n{_CHECK_BEFORE_RETRY}")


def _has_text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


_MEDIA_FIELDS = {
    "file": frozenset({"index", "type", "name", "media_type", "uri", "data", "size_bytes"}),
    "image": frozenset({"index", "type", "media_type", "uri", "data", "alt", "width", "height"}),
    "video": frozenset(
        {"index", "type", "media_type", "uri", "data", "alt", "width", "height",
         "duration_ms", "size_bytes", "thumbnail_uri"}
    ),
}


_PART_TYPES = frozenset({"text", "reasoning", "tool_call", "tool_result", "status", "error", *_MEDIA_FIELDS})


def _reject_unknown_parts(parts: list[dict]) -> None:
    for position, part in enumerate(parts):
        kind = part.get("type")
        if kind not in _PART_TYPES:
            raise UsageError(
                f"part {position} has type {json.dumps(kind)}, which is not a message part type"
                f" (one of: {', '.join(sorted(_PART_TYPES))}). A picture is"
                ' {"type": "image", "media_type": "image/png", "uri": "blob://assets/<id>"};'
                ' use "video" for a video and "file" for anything else.'
            )
        if kind in _MEDIA_FIELDS and "media_type" not in part and "mime_type" in part:
            raise UsageError(f'part {position}: rename "mime_type" to "media_type".')


def _reject_unrenderable_media(parts: list[dict]) -> None:
    """Media parts must carry durable URIs (`blob://assets/<id>` or `https://`).

    A pod-local file (`file://...` or a bare path) is unrenderable off this
    machine — the platform cannot read this filesystem. Posting is
    communication, not storage: upload the file first (`actl asset put`),
    which is the deliberate act of saving it, then post the returned URI.
    A media part with no `uri` and no inline `data` renders as nothing at
    all; a link sent under another field name is dropped on the way."""
    for part in parts:
        known = _MEDIA_FIELDS.get(part.get("type"))
        if known is None:
            continue
        uri = part.get("uri") or ""
        if uri.startswith(("file://", "/", "./")):
            raise UsageError(
                f"media part has a pod-local uri ({uri}); the platform cannot read"
                " this filesystem. Upload it first and post the durable URI:\n"
                f"  actl asset put {uri.removeprefix('file://')}\n"
                "then use the printed blob://assets/<id> as the part's uri."
            )
        if not uri and not part.get("data"):
            ignored = sorted(set(part) - known)
            raise UsageError(
                "media part has no uri, so nothing can show it. Set \"uri\" to the"
                " blob://assets/<id> that `actl asset put` printed"
                + (f" (ignored: {', '.join(ignored)})" if ignored else "")
                + "."
            )


def build_parts(args: argparse.Namespace, stdin: IO[str] | None = None) -> list[dict]:
    return build_message(args, stdin)[0]


def build_message(args: argparse.Namespace, stdin: IO[str] | None = None) -> tuple[list[dict], str | None]:
    if stdin is None:
        stdin = sys.stdin
    assert stdin is not None  # sys.stdin is None only under pythonw-style hosts
    text_arg = args.text if args.text not in (None, "-") else None
    wants_stdin = args.stdin or args.text == "-"
    if sum([text_arg is not None, wants_stdin, bool(args.json_file)]) != 1:
        raise UsageError("provide the message in exactly one way: TEXT, --stdin, or --json")

    if args.json_file:
        raw = stdin.read() if args.json_file == "-" else _read_file(args.json_file)
        return _parse_message(raw)

    text = text_arg if text_arg is not None else stdin.read()
    if not text.strip():
        raise UsageError("refusing to post an empty message")
    return [{"type": "text", "index": 0, "text": text}], None


def _read_file(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except OSError as exc:
        raise UsageError(f"cannot read {path}: {exc}") from exc


def _parse_message(raw: str) -> tuple[list[dict], str | None]:
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise UsageError(f"--json input is not valid JSON: {exc}") from exc
    marker_ref = None
    if isinstance(data, dict):
        marker_ref = data.get("marker_ref")
        if marker_ref is not None:
            try:
                if not isinstance(marker_ref, str) or str(UUID(marker_ref)) != marker_ref:
                    raise ValueError("noncanonical UUID")
            except ValueError as exc:
                raise UsageError("marker_ref must be the UUID from this message's marker tag") from exc
        data = data.get("parts")
    if not isinstance(data, list) or not data or not all(isinstance(p, dict) for p in data):
        raise UsageError('--json must be a non-empty parts array (or {"parts": [...]})')
    return data, marker_ref


def run_history(args: argparse.Namespace, client: ApiClient) -> int:
    """Read one page, or explicitly capture selected files, without sending an agent turn."""
    if not 1 <= args.limit <= 50:
        raise UsageError("--limit must be between 1 and 50")
    if bool(args.message) != bool(args.files):
        raise UsageError("--message and --files must be used together")
    query = {"thread": args.thread, "limit": args.limit}
    if args.cursor:
        query["cursor"] = args.cursor
    if args.files:
        result = client.request("POST", MESSAGES_PATH + "/history/files", json_body={**query, "message_id": args.message}, allow_redirects=False)
    else:
        result = client.request("GET", MESSAGES_PATH + "?" + urllib.parse.urlencode(query), allow_redirects=False)
    print(json.dumps(result.json(), ensure_ascii=False))
    return 0

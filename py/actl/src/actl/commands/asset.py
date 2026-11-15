"""Top-level ``asset`` command — manage this agent's durable media assets.

RFC-0031: bytes live in object storage (GCS) behind the platform; this command
is the agent-facing interface. ``put`` uploads a local file and prints its
``blob://assets/<id>`` URI; ``sign`` resolves a URI to a short-lived HTTPS URL;
``get`` downloads the bytes back. Bytes travel base64 so the transport stays
plain JSON (the same client every other command uses).
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import sys
import urllib.parse
from pathlib import Path

from actl.api import ASSET_PATH, ApiClient, UsageError


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "asset",
        help="store and resolve this agent's media assets",
        description="Durable media assets for this agent (RFC-0031).",
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    put = verbs.add_parser("put", help="upload a file, print its blob://assets/<id> URI")
    put.add_argument("file", help="path to the local file to store")
    put.add_argument("--media-type", help="MIME type (default: guessed from the extension)")
    put.set_defaults(handler=run_put)

    sign = verbs.add_parser("sign", help="resolve a blob://assets/<id> URI to a signed URL")
    sign.add_argument("uri", help="blob://assets/<id> URI")
    sign.set_defaults(handler=run_sign)

    get = verbs.add_parser("get", help="download the bytes behind a blob://assets/<id> URI")
    get.add_argument("uri", help="blob://assets/<id> URI")
    get.add_argument("-o", "--out", help="write to this path (default: stdout)")
    get.set_defaults(handler=run_get)

    return group


def run_put(args: argparse.Namespace, client: ApiClient) -> int:
    path = Path(args.file)
    try:
        data = path.read_bytes()
    except OSError as exc:
        raise UsageError(f"cannot read {args.file}: {exc}") from exc
    media_type = args.media_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    response = client.request(
        "POST",
        ASSET_PATH,
        json_body={
            "op": "put",
            "mediaType": media_type,
            "name": path.name,
            "dataB64": base64.b64encode(data).decode("ascii"),
        },
    )
    result = response.json()
    print(json.dumps(result, ensure_ascii=False))
    return 0


def run_sign(args: argparse.Namespace, client: ApiClient) -> int:
    query = urllib.parse.urlencode({"op": "sign", "uri": args.uri})
    response = client.request("GET", f"{ASSET_PATH}?{query}")
    print(json.dumps(response.json(), ensure_ascii=False))
    return 0


def run_get(args: argparse.Namespace, client: ApiClient) -> int:
    query = urllib.parse.urlencode({"op": "get", "uri": args.uri})
    response = client.request("GET", f"{ASSET_PATH}?{query}")
    payload = response.json()
    if not isinstance(payload, dict) or "dataB64" not in payload:
        raise UsageError("server did not return asset bytes")
    data = base64.b64decode(payload["dataB64"])
    if args.out:
        Path(args.out).write_bytes(data)
    else:
        sys.stdout.buffer.write(data)
    return 0

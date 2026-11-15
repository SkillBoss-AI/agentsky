"""The ``plugin`` command group: ask a person for a plugin this chat cannot use yet, or draft one."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient

PLUGIN_REQUEST_PATH = "/api/v1/agent/plugin-request"
PLUGIN_DRAFT_PATH = "/api/v1/agent/plugin-draft"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "plugin",
        help="ask a person for a plugin this chat cannot use yet, or draft one",
        description="A plugin that is switched off, not added, or not signed in is"
        " missing because a person has not said yes. Ask, end your turn, and the"
        " answer arrives as a message.",
    )
    group.set_defaults(handler=lambda _args, _client: group.print_help() or 0, requires_client=False)
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    request = verbs.add_parser(
        "request",
        help="ask the chat's owner for what one plugin still needs",
        description="Ask the chat's owner, with one card, to switch a plugin back on,"
        " add it to the workspace, or sign in to it. status question: end your"
        " turn and wait. status available: use it now.",
    )
    request.add_argument("plugin_id", help="plugin id, e.g. app:gmail, tool:exa.web, skill:<id>, mcp:<id>")
    request.set_defaults(handler=run_request, requires_client=True)

    draft = verbs.add_parser(
        "draft",
        help="draft a plugin from a folder in this task's files, or read a draft",
        description="Validate plugins/<name> in this task's files (the Claude Code"
        " plugin layout) and record it as a revision. Answers the revision and"
        " problems[] to fix; fix them and draft again. `show <id>` reads a draft."
        " You never install it: a person does.",
    )
    draft.add_argument("path", help="plugins/<name>, or `show` to read a draft")
    draft.add_argument("draft_id", nargs="?", help="with `show`: the draft id (draft:<id>)")
    draft.set_defaults(handler=run_draft, requires_client=True)

    test = verbs.add_parser(
        "test",
        help="test one revision of a plugin draft, writes rehearsed",
        description="Run the draft's tests/samples.json against one revision: each"
        " tool sample runs with its writes rehearsed, never sent. `show <id> <run>`"
        " reads a test run.",
    )
    test.add_argument("draft_id", help="the draft id (draft:<id>), or `show`")
    test.add_argument("revision", help="the revision drafting answered (sha256:<hex>); with `show`, the draft id")
    test.add_argument("run_id", nargs="?", help="with `show`: the test run id")
    test.set_defaults(handler=run_test, requires_client=True)

    propose = verbs.add_parser(
        "propose",
        help="propose a tested revision of a plugin draft to its person",
        description="Ask the person, with one card in this chat, to install a revision"
        " that has a passing test run. status proposed: end your turn; their answer"
        " arrives as a message, then propose again to finish. You never install it.",
    )
    propose.add_argument("draft_id", help="the draft id (draft:<id>)")
    propose.add_argument("revision", help="a revision with a passing test run (sha256:<hex>)")
    propose.add_argument("--note", help="one line for the card")
    propose.set_defaults(handler=run_propose, requires_client=True)
    return group


def run_draft(args: argparse.Namespace, client: ApiClient) -> int:
    if args.path == "show":
        if not args.draft_id:
            print("usage: actl plugin draft show <draft id>")
            return 2
        body = {"id": args.draft_id}
    else:
        body = {"path": args.path}
    answer = client.request("POST", PLUGIN_DRAFT_PATH, json_body=body).json()
    print(json.dumps(answer))
    return 0


def run_test(args: argparse.Namespace, client: ApiClient) -> int:
    if args.draft_id == "show":
        if not args.run_id:
            print("usage: actl plugin test show <draft id> <run id>")
            return 2
        body = {"id": args.revision, "run": args.run_id}
    else:
        body = {"id": args.draft_id, "revision": args.revision}
    answer = client.request("POST", PLUGIN_DRAFT_PATH, json_body=body).json()
    print(json.dumps(answer))
    return 0


def run_propose(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"id": args.draft_id, "revision": args.revision, "propose": True}
    if args.note:
        body["note"] = args.note
    answer = client.request("POST", PLUGIN_DRAFT_PATH, json_body=body).json()
    print(json.dumps(answer))
    return 0


def run_request(args: argparse.Namespace, client: ApiClient) -> int:
    body = client.request("POST", PLUGIN_REQUEST_PATH, json_body={"plugin_id": args.plugin_id}).json()
    print(json.dumps(body))
    return 0

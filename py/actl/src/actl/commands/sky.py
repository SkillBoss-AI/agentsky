"""What a person's Sky records: when it looks next, what closed, and what it tells the person."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient

SKY_PATH = "/api/v1/agent/sky"
TRACKING_PATH = "/api/v1/agent/tracking"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser("sky", help="for Sky: follow-up dates, closing matters, and reports to the person")
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    followup = verbs.add_parser("followup", help="set when you look at a task next; say you will check back only after this succeeds")
    followup.add_argument("task")
    followup.add_argument("--at", required=True, help="an ISO 8601 time, at most 30 days out")
    followup.add_argument("--reason", required=True)
    followup.add_argument("--disposition", choices=["resolved", "ignored", "snoozed", "reported"])
    followup.add_argument("--next-move", choices=["agent", "event", "person"])
    followup.add_argument("--owner", help="who holds the next move")
    followup.add_argument("--closes-on", help="after delivery: what must be seen before this closes, such as the PR merged and serving")
    followup.set_defaults(handler=run_followup)

    close = verbs.add_parser("close", help="close a matter on evidence or a recorded reason")
    close.add_argument("task")
    close.add_argument("--reason", required=True)
    close.set_defaults(handler=run_close)

    rule = verbs.add_parser("rule", help="save a rule the person stated, after showing it back")
    rule.add_argument("effect", choices=["allow", "ask", "deny"])
    rule.add_argument("--app", help="a connected app; a deny on one is enforced")
    rule.add_argument("--writes-only", action="store_true", help="with --app: stop what it would change or send, leave reading alone")
    rule.add_argument("--spend-over", type=float, help="with ask: a job over this many dollars needs the person's word; enforced")
    rule.add_argument("--text", help="anything else; carried as guidance")
    rule.set_defaults(handler=run_rule)

    report = verbs.add_parser("report", help="tell the person a result, a decision or a blocker; a proposal waits for the daily note")
    report.add_argument("kind", choices=["result", "decision", "blocked", "proposal"])
    report.add_argument("task", nargs="?")
    report.add_argument("--text", required=True)
    report.set_defaults(handler=run_report)

    track = verbs.add_parser("track", help="when the person asks for a tracking board: publish it, start its check and teach their sessions")
    track.add_argument("scope", help="what it covers, in their words")
    track.set_defaults(handler=run_track)

    untrack = verbs.add_parser("untrack", help="stop checking a board; it stays")
    untrack.add_argument("board")
    untrack.set_defaults(handler=run_untrack)
    return group


def _send(client: ApiClient, body: dict) -> int:
    print(json.dumps(client.request("POST", SKY_PATH, json_body=body).json()))
    return 0


def run_followup(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "followup", "task": args.task, "at": args.at, "reason": args.reason}
    if args.disposition:
        body["disposition"] = args.disposition
    if args.next_move:
        body["next_move_kind"] = args.next_move
    if args.owner:
        body["next_move_owner"] = args.owner
    if args.closes_on:
        body["closes_on"] = args.closes_on
    return _send(client, body)


def run_rule(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "rule", "effect": args.effect}
    if args.app:
        body["connector_app"] = args.app
    if args.writes_only:
        body["writes_only"] = True
    if args.spend_over is not None:
        body["spend_over_cents"] = round(args.spend_over * 100)
    if args.text:
        body["text"] = args.text
    return _send(client, body)


def run_close(args: argparse.Namespace, client: ApiClient) -> int:
    return _send(client, {"op": "close", "task": args.task, "reason": args.reason})


def run_report(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "report", "kind": args.kind, "text": args.text}
    if args.task:
        body["task"] = args.task
    return _send(client, body)


def run_track(args: argparse.Namespace, client: ApiClient) -> int:
    print(json.dumps(client.request("POST", TRACKING_PATH, json_body={"op": "start", "scope": args.scope}).json()))
    return 0


def run_untrack(args: argparse.Namespace, client: ApiClient) -> int:
    print(json.dumps(client.request("POST", TRACKING_PATH, json_body={"op": "stop", "board": args.board}).json()))
    return 0

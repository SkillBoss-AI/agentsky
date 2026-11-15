"""Propose a recurring task to the person, and create it once they approve."""

from __future__ import annotations

import argparse
import json

from actl.api import ApiClient, UsageError

ROUTINE_PATH = "/api/v1/agent/routine"


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "routine",
        help="propose a recurring task; the person decides",
        description=(
            "You cannot schedule anything yourself. Propose a routine and the person is "
            "asked to approve it; once they do, confirm it and the platform runs it on "
            "the schedule, each time as a new task with this agent."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    propose = verbs.add_parser("propose", help="ask the person to approve a routine; schedules nothing")
    propose.add_argument("--name", required=True, help="a short name the person will recognize")
    propose.add_argument("--schedule", required=True, help='five-field cron expression, such as "0 9 * * 1" for Mondays at 09:00')
    propose.add_argument("--timezone", default="UTC", help="IANA timezone the schedule is read in (default: UTC)")
    propose.add_argument("--task", required=True, help="what each run should do, written so it makes sense with no other context")
    propose.set_defaults(handler=run_propose)

    confirm = verbs.add_parser("confirm", help="create a routine the person has approved")
    confirm.add_argument("request_id", help="request_id from `routine propose`")
    confirm.set_defaults(handler=run_confirm)
    return group


def _print(response) -> int:
    print(json.dumps(response.json(), ensure_ascii=False))
    return 0


def run_propose(args: argparse.Namespace, client: ApiClient) -> int:
    if not args.task.strip():
        raise UsageError("--task must say what each run should do")
    return _print(client.request("POST", ROUTINE_PATH, json_body={
        "op": "propose", "name": args.name, "schedule": args.schedule, "timezone": args.timezone, "task": args.task,
    }))


def run_confirm(args: argparse.Namespace, client: ApiClient) -> int:
    return _print(client.request("POST", ROUTINE_PATH, json_body={"op": "confirm", "request_id": args.request_id}))

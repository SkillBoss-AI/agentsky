"""Find agents in the catalog and hire one as a helper on this task."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
import urllib.parse

from actl.api import ApiClient, ApiError, UsageError

CATALOG_PATH = "/api/v1/catalog/agents"
HIRE_PATH = "/api/v1/agent/hire"


def register_agents(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "agents",
        help="search the catalog, then hire, message, follow and collect agents of any harness",
        description=(
            "The catalog lists every agent by handle with what it does. Search it before hiring. "
            "hire, message, status and collect are the four delegation tools every harness has "
            "(agents.hire, agents.message, agents.status, agents.collect); `actl hire` carries the "
            "rest of the protocol: dispatch, ask, submit, accept and rework."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")
    search = verbs.add_parser("search", help="list agents whose name or description matches")
    search.add_argument("text", nargs="*", help="words to match, quoted or not; omit to list every agent")
    search.add_argument("--category", help="websites, content, video, code, research or general")
    search.set_defaults(handler=run_search)

    hire = verbs.add_parser("hire", help="agents.hire: start an agent on a brief; the same as `actl hire start`")
    hire.add_argument("agent", help="@handle from `actl agents search`, or an agent id")
    hire.add_argument("--task", required=True, help="a self-contained brief: what to do, where to write the result under task/, when it is done")
    hire.add_argument("--title", help="a short name for the agent's work")
    hire.add_argument("--budget", type=float, help="the most it may spend, in US dollars, such as 0.50; never more than you have left")
    hire.add_argument("--model", help="the exact model to run on, when the person named one")
    hire.set_defaults(handler=run_start, own_task=False, into=None, source_message=None, thread=None, person_approved=False)
    _assignment_arguments(hire)

    message = verbs.add_parser("message", help="agents.message: send an agent you hired a follow-up; the same as `actl hire say`")
    message.add_argument("id", help="the hired agent's id")
    message.add_argument("text", help="what to tell it")
    message.add_argument("--dispatch", help="the assignment this follow-up belongs to")
    message.set_defaults(handler=run_say)

    status = verbs.add_parser("status", help="agents.status: the recorded state of one agent you hired, or of all of them")
    status.add_argument("id", nargs="?", help="the hired agent's id; omit for all")
    status.set_defaults(handler=run_status)

    collect = verbs.add_parser("collect", help="agents.collect: an agent's proposed result and the files it wrote")
    collect.add_argument("id", help="the hired agent's id")
    collect.add_argument("--dispatch", help="one assignment's result")
    collect.set_defaults(handler=run_collect)
    return group


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "hire",
        help="start a helper agent on this task, follow it, and collect its result",
        description=(
            "A helper is another agent working on the same task. It shares the task/ folder "
            "with you, so brief it with the path its output should go to. Start one, check "
            "its status, then collect its final message and the files it wrote."
        ),
    )
    verbs = group.add_subparsers(dest="verb", metavar="<verb>")

    start = verbs.add_parser("start", help="start a helper; prints its id")
    start.add_argument("agent", help="@handle from `actl agents search`, or an agent id")
    start.add_argument("--task", required=True, help="a self-contained brief: what to do, where to write the result under task/, when it is done")
    start.add_argument("--title", help="a short name for the helper's work")
    start.add_argument("--budget", type=float, help="the most the helper may spend, in US dollars, such as 0.50; never more than you have left")
    start.add_argument("--model", help="the exact model to run on, when the person named one")
    start.add_argument("--own-task", action="store_true", help="for Sky: open this job as its own task; needs --budget")
    start.add_argument("--into", help="for Sky: add this part to a task you already watch")
    start.add_argument("--source-message", help="for Sky: the message that asked for this, so a repeat opens no second task")
    start.add_argument("--person-approved", action="store_true", help="for Sky: the person said yes to a job their rule says to ask about")
    start.add_argument("--thread", help="for Sky: the [thread:…] the request came from, where the result returns")
    _assignment_arguments(start)
    start.set_defaults(handler=run_start)

    dispatch = verbs.add_parser("dispatch", help="assign a new versioned brief to an existing helper")
    dispatch.add_argument("id", help="helper id")
    dispatch.add_argument("--task", required=True, help="self-contained brief")
    dispatch.add_argument("--rework-of", help="dispatch whose proposal was returned for rework")
    _assignment_arguments(dispatch)
    dispatch.set_defaults(handler=run_dispatch)

    for verb in ("guide", "inbox", "questions"):
        command = verbs.add_parser(verb, help={"guide": "load the current orchestration skill", "inbox": "unanswered questions and undecided proposals", "questions": "saved human questions for dependency references"}[verb])
        command.set_defaults(handler=run_simple)

    submit = verbs.add_parser("submit", help="submit a proposal bound to the assigned dispatch")
    submit.add_argument("--dispatch", required=True)
    submit.add_argument("--status", required=True, choices=["completed", "failed", "blocked"])
    submit.add_argument("--summary", required=True)
    submit.add_argument("--files-json", type=Path, help="JSON array of path, version_id and sha256 receipts")
    submit.set_defaults(handler=run_submit)

    for verb in ("accept", "rework"):
        decision = verbs.add_parser(verb, help="record a decision on an exact proposal receipt")
        decision.add_argument("--dispatch", required=True)
        decision.add_argument("--receipt", required=True)
        decision.add_argument("--note", required=True)
        decision.set_defaults(handler=run_decide)

    reply = verbs.add_parser("reply", help="answer a saved helper question")
    reply.add_argument("question_id")
    reply.add_argument("text")
    reply.set_defaults(handler=run_reply)

    status = verbs.add_parser("status", help="state of one helper, or of every helper you started")
    status.add_argument("id", nargs="?", help="helper id from `hire start`")
    status.set_defaults(handler=run_status)

    collect = verbs.add_parser("collect", help="a helper's final message and the task files it wrote")
    collect.add_argument("id", help="helper id")
    collect.add_argument("--dispatch", help="exact assignment to collect")
    collect.set_defaults(handler=run_collect)

    say = verbs.add_parser("say", help="send a helper a follow-up message")
    say.add_argument("id", help="helper id")
    say.add_argument("text", help="the message")
    say.add_argument("--dispatch", help="the admitted assignment this follow-up belongs to")
    say.set_defaults(handler=run_say)

    cancel = verbs.add_parser("cancel", help="cancel an assignment; does not interrupt execution")
    cancel.add_argument("--dispatch", required=True)
    cancel.set_defaults(handler=run_cancel)

    interrupt = verbs.add_parser("interrupt", help="request interruption; observe status before releasing")
    interrupt.add_argument("id")
    interrupt.set_defaults(handler=run_interrupt)

    stop = verbs.add_parser("stop", help="stop a helper and archive it")
    stop.add_argument("id", help="helper id")
    stop.set_defaults(handler=run_stop)

    ask = verbs.add_parser("ask", help="if another agent started you: ask it a question, then end your turn")
    ask.add_argument("text", help="one clear question, with the options if there are any")
    ask.add_argument("--resume", help="saved question id to resume without sending another question")
    ask.set_defaults(handler=run_ask)
    return group


def _print(payload) -> int:
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def run_search(args: argparse.Namespace, client: ApiClient) -> int:
    query = {key: value for key, value in (("q", " ".join(args.text).strip()), ("category", args.category)) if value}
    path = f"{CATALOG_PATH}?{urllib.parse.urlencode(query)}" if query else CATALOG_PATH
    agents = client.request("GET", path).json().get("agents", [])
    if not agents and query:
        return _print({"agents": [], "hint": "No agent matches. Run `actl agents search` with no words to list every agent, then choose by what each one does."})
    return _print({"agents": [
        {"handle": f"@{agent['handle']}", "name": agent["name"], "does": agent["tagline"],
         "categories": agent["categories"], "pricing": agent["pricing"], "requirements": agent["requirements"], "engine_type": agent.get("engine_type")}
        for agent in agents
    ]})


def run_start(args: argparse.Namespace, client: ApiClient) -> int:
    body = {"op": "start", "agent": args.agent, **_assignment_body(args)}
    if args.title:
        body["title"] = args.title
    if args.model:
        body["model"] = args.model
    if args.own_task:
        body["own_task"] = True
    if args.into:
        body["into"] = args.into
    if args.source_message:
        body["source_message_id"] = args.source_message
    if args.thread:
        body["thread"] = args.thread
    if args.person_approved:
        body["person_approved"] = True
    if args.budget is not None:
        cents = round(args.budget * 100)
        if cents < 1:
            raise UsageError("--budget must be at least 0.01")
        body["budget"] = {"type": "limit", "max_list_cost": {"amount": str(cents), "currency": "USD"}}
    try:
        return _print(client.request("POST", HIRE_PATH, json_body=body).json())
    except ApiError:
        print(f"If the helper was created, retry the same start with --idempotency-key {client.idempotency_key}: "
              "it resumes that helper and its dispatch instead of starting a second one.", file=sys.stderr)
        raise


def _op(client: ApiClient, body: dict) -> int:
    return _print(client.request("POST", HIRE_PATH, json_body=body, max_attempts=1).json())


def run_status(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "status", **({"id": args.id} if args.id else {})})


def run_collect(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "collect", "id": args.id, **({"dispatch_id": args.dispatch} if args.dispatch else {})})


def run_say(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "say", "id": args.id, "text": args.text, **({"dispatch_id": args.dispatch} if args.dispatch else {})})


def run_stop(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "stop", "id": args.id})


def run_ask(args: argparse.Namespace, client: ApiClient) -> int:
    if not args.text.strip():
        raise UsageError("say what you need to know")
    return _op(client, {"op": "ask", "text": args.text, **({"resume_id": args.resume} if args.resume else {})})


def _assignment_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--idempotency-key", help="reuse the printed key to recover an interrupted start or dispatch")
    parser.add_argument("--after", action="append", help="dispatch whose proposal must be accepted first; repeatable")
    parser.add_argument("--after-question", help="saved controlled human question message id")
    parser.add_argument("--after-option", help="required option id from that question")


def _assignment_body(args: argparse.Namespace) -> dict:
    if not args.task.strip():
        raise UsageError("--task must say what the helper should do")
    if bool(args.after_question) != bool(args.after_option):
        raise UsageError("--after-question and --after-option must be supplied together")
    body = {"text": args.task}
    if args.after:
        body["after"] = args.after
    if args.after_question:
        body["after_answer"] = {"message_id": args.after_question, "option_id": args.after_option}
    if getattr(args, "rework_of", None):
        body["rework_of"] = args.rework_of
    return body


def run_dispatch(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "dispatch", "id": args.id, **_assignment_body(args)})


def run_simple(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": args.verb})


def run_submit(args: argparse.Namespace, client: ApiClient) -> int:
    files = []
    if args.files_json:
        try:
            files = json.loads(args.files_json.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise UsageError(f"cannot read --files-json: {exc}") from exc
        if not isinstance(files, list) or any(
            not isinstance(item, dict) or set(item) != {"path", "version_id", "sha256"}
            or any(not isinstance(value, str) or not value for value in item.values())
            for item in files
        ):
            raise UsageError("--files-json must be an array of {path, version_id, sha256}")
    return _op(client, {"op": "submit", "dispatch_id": args.dispatch,
                        "status": args.status, "summary": args.summary, "files": files})


def run_decide(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "decide", "dispatch_id": args.dispatch, "result_sha256": args.receipt,
                        "decision": "accepted" if args.verb == "accept" else "rework", "note": args.note})


def run_reply(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "reply", "question_id": args.question_id, "text": args.text})


def run_cancel(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "cancel", "dispatch_id": args.dispatch})


def run_interrupt(args: argparse.Namespace, client: ApiClient) -> int:
    return _op(client, {"op": "interrupt", "id": args.id})

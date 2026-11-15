"""The ``capability`` command group — curated typed functions (RFC-0029)."""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections import defaultdict

from actl.api import ApiClient, UsageError
from actl.capabilities.catalog import all_entries, find_entry, functions
from actl.capabilities.contracts import (
    AgentCapabilityCatalogEntry,
    parse_assignments,
    payload_json,
    request_payload,
    validate_input,
)
from actl.capabilities.grants import GrantsUnavailable, OffTool, load_grants, load_off_tools
from actl.capabilities.provider import get_provider

NO_GRANTS_MESSAGE = (
    "No capabilities are enabled for this agent. Ask the user to enable some in the\n"
    "agent's Tools panel (or via the API's `capabilities` field)."
)


def _gateway_compatibility_notice(client: ApiClient | None = None) -> None:
    """Keep existing grants discoverable while distinguishing the live gateway."""
    env = getattr(client, "environ", os.environ)
    if env.get("ACTL_GATEWAY_BASE_URL", "").strip():
        print(
            "actl: compatibility capability catalog; access still requires this agent's grants. "
            "For new gateway models/tools and current prices, use `actl gateway list` and "
            "`actl gateway detail <provider/endpoint>`. A gateway endpoint is not necessarily "
            "equivalent to a legacy capability; keep existing inputs and operation keys when recovering.",
            file=sys.stderr,
        )


def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "capability",
        aliases=["cap"],
        help="discover and run curated platform capabilities",
        description="Discover typed platform capability functions, inspect their"
        " generated schemas, then run them with field=value inputs.\n\n"
        "Functions are not listed here: `actl capability list` shows the ones"
        " enabled for this agent.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    group.set_defaults(handler=run_home, requires_client=True)
    verbs = group.add_subparsers(dest="capability_verb", metavar="<verb-or-function>")

    list_cmd = verbs.add_parser(
        "list",
        help="the capabilities enabled for this agent (the only ones that will run)",
        description="List the capability functions this agent is granted. Fetched from the"
        " platform and cached briefly; --refresh asks again right away.",
    )
    list_cmd.add_argument(
        "--all", action="store_true", help="show the whole catalog with a GRANTED column"
    )
    list_cmd.add_argument("--refresh", action="store_true", help="bypass the grants cache")
    list_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    list_cmd.set_defaults(handler=run_list, requires_client=True)

    find = verbs.add_parser(
        "find",
        help="search the capability functions enabled for this agent",
        description="Search the capability catalog, limited to what this agent is granted"
        " (--all searches everything and marks what is granted).",
    )
    find.add_argument("words", nargs="*", help="keywords to search")
    find.add_argument("--vendor", help="filter by vendor")
    find.add_argument(
        "--safety",
        choices=["read", "transform", "generate", "public-action"],
        help="filter by safety class",
    )
    find.add_argument("--all", action="store_true", help="search the whole catalog, granted or not")
    find.add_argument("--refresh", action="store_true", help="bypass the grants cache")
    find.add_argument("--json", action="store_true", help="print stable machine JSON")
    find.set_defaults(handler=run_find, requires_client=True)

    help_cmd = verbs.add_parser(
        "help",
        help="show a generated function contract",
        description="Show the typed input/output contract for one function/vendor pair.",
    )
    help_cmd.add_argument("function_name", nargs="?", help="function name, e.g. web.search")
    help_cmd.add_argument("--vendor", help="select a vendor")
    help_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    help_cmd.set_defaults(handler=run_help, requires_client=True)

    for function_name in functions():
        run = verbs.add_parser(
            function_name,
            add_help=False,
            description=f"Run {function_name}. Use --help for the generated typed contract.",
        )
        run.add_argument("fields", nargs="*", metavar="field=value")
        run.add_argument("--vendor", help="select a vendor")
        run.add_argument("--out", help="write generated output to this path when supported")
        run.add_argument("--json", action="store_true", help="print stable machine JSON")
        run.add_argument(
            "--dry-run", action="store_true", help="validate and print request payload"
        )
        run.add_argument("--idempotency-key", help="resume a previous invocation without dispatching again")
        run.add_argument("--no-wait", action="store_true", help="start long jobs without polling")
        run.add_argument("--env-file", help="load ACTL_* env from a dotenv file for this run")
        run.add_argument("-h", "--help", action="store_true", dest="capability_help")
        run.set_defaults(handler=run_function, requires_client=_invocation_needs_client)
    return group


def _invocation_needs_client(args: argparse.Namespace) -> bool:
    return not (args.capability_help or args.dry_run)


def run_home(args: argparse.Namespace, client: ApiClient) -> int:
    _gateway_compatibility_notice(client)
    grants = _require_grants(client, refresh=False)
    print("actl capability")
    print()
    print("workflow:")
    print("  actl capability list")
    print("  actl capability find <words>")
    print("  actl capability help <function> --vendor <vendor>")
    print("  actl capability <function> field=value ... --vendor <vendor>")
    print()
    print(_format_granted(all_entries(), grants))
    return 0


def run_list(args: argparse.Namespace, client: ApiClient) -> int:
    _gateway_compatibility_notice(client)
    grants = _require_grants(client, refresh=args.refresh)
    try:
        off_tools = load_off_tools(client, refresh=False)
    except GrantsUnavailable:
        off_tools = []
    entries = all_entries()
    if args.json:
        rows = [_find_json(entry, grants) for entry in entries if args.all or entry.id in grants]
        if off_tools and not args.all:
            rows += [_off_tool_json(t) for t in off_tools]
        print(payload_json(rows))
        return 0
    if args.all:
        print(_format_catalog_rows(entries, grants))
    else:
        print(_format_granted(entries, grants))
    if off_tools and not args.all:
        print()
        print(_format_off_tools(off_tools))
    return 0


def run_find(args: argparse.Namespace, client: ApiClient) -> int:
    _gateway_compatibility_notice(client)
    grants = _require_grants(client, refresh=args.refresh)
    entries = _find_entries(args)
    if not args.all:
        entries = [entry for entry in entries if entry.id in grants]
    if args.json:
        print(payload_json([_find_json(entry, grants) for entry in entries]))
        return 0
    if args.all:
        print(_format_catalog_rows(entries, grants))
    elif not grants:
        print(NO_GRANTS_MESSAGE)
    else:
        print(_format_find_rows(entries))
    if entries:
        first = entries[0]
        print()
        print(f"Next: actl capability help {first.function_name} --vendor {first.vendor}")
    return 0


def run_help(args: argparse.Namespace, client: ApiClient) -> int:
    if not args.function_name:
        return run_home(args, client)
    _gateway_compatibility_notice(client)
    entry = _resolve(args.function_name, args.vendor)
    if args.json:
        print(payload_json(entry.contract_schema()))
        return 0
    try:
        grants = load_grants(client)
    except GrantsUnavailable:
        grants = None
    if grants is not None and entry.id not in grants:
        print(f"note: {entry.id} is not enabled for this agent; see `actl capability list --all`.")
        print()
    print(_format_help(entry))
    return 0


def run_function(args: argparse.Namespace, client: ApiClient | None) -> int:
    entry = _resolve(args.capability_verb, args.vendor)
    if args.capability_help:
        if args.json:
            print(payload_json(entry.contract_schema()))
        else:
            print(_format_help(entry))
        return 0

    values = validate_input(entry, parse_assignments(args.fields))
    payload = request_payload(entry, values)
    if args.out:
        payload["out"] = args.out
    if args.no_wait:
        payload["wait"] = False

    if args.dry_run:
        if args.json:
            print(payload_json(payload))
        else:
            print(_format_dry_run(payload))
        return 0

    if client is not None:
        try:
            grants = load_grants(client)
        except GrantsUnavailable:
            grants = None
        if grants is not None and entry.id not in grants:
            raise UsageError(_not_granted_message(entry, grants))

    if not args.json:
        print(
            "actl: running "
            f"{entry.function_name} via {entry.vendor} "
            f"(cost={entry.cost_class}, estimate={entry.pricing.display})",
            file=sys.stderr,
        )
    key = args.idempotency_key or (client.idempotency_key if client is not None else None)
    if client is not None and key:
        client.idempotency_key = key
    data = get_provider(env_file=args.env_file).run(
        entry,
        values,
        out=args.out,
        no_wait=args.no_wait,
        idempotency_key=key,
    )
    if args.json:
        print(payload_json(data))
    else:
        print(_format_result(data))
    return 0


def _resolve(function_name: str, vendor: str | None) -> AgentCapabilityCatalogEntry:
    try:
        return find_entry(function_name, vendor)
    except ValueError as exc:
        raise UsageError(f"{exc}; run `actl capability find {function_name}`") from exc
    except KeyError as exc:
        raise UsageError(f"unknown capability {exc}; run `actl capability find`") from exc


def _find_entries(args: argparse.Namespace) -> list[AgentCapabilityCatalogEntry]:
    words = [word.lower() for word in args.words]
    entries = all_entries()
    if args.vendor:
        entries = [entry for entry in entries if entry.vendor == args.vendor]
    if args.safety:
        entries = [entry for entry in entries if entry.safety == args.safety]
    if not words:
        return entries
    return [entry for entry in entries if _matches(entry, words)]


def _matches(entry: AgentCapabilityCatalogEntry, words: list[str]) -> bool:
    haystack = " ".join(
        [
            entry.id,
            entry.function_name,
            entry.vendor,
            entry.display_name,
            entry.summary,
            entry.safety,
            entry.cost_class,
            entry.pricing.display,
            *entry.aliases,
            *entry.search_keywords,
            *[field.name for field in entry.input.fields],
            *[value for field in entry.input.fields for value in field.enum_values],
        ]
    ).lower()
    return all(word in haystack for word in words)


def _require_grants(client: ApiClient, *, refresh: bool) -> frozenset[str]:
    try:
        return load_grants(client, refresh=refresh)
    except GrantsUnavailable as exc:
        raise UsageError(f"could not load this agent's capability grants ({exc})") from exc


def _not_granted_message(entry: AgentCapabilityCatalogEntry, grants: frozenset[str]) -> str:
    enabled = [item.id for item in all_entries() if item.id in grants]
    return (
        f"`{entry.id}` is not enabled for this agent (enabled: {', '.join(enabled) or 'none'}). "
        "Ask the user to enable it in the agent's Tools panel or via "
        "PATCH /api/v1/agents/{id} capabilities; do not retry."
    )


def _format_granted(entries: list[AgentCapabilityCatalogEntry], grants: frozenset[str]) -> str:
    granted = [entry for entry in entries if entry.id in grants]
    if not granted:
        return NO_GRANTS_MESSAGE
    return _format_find_rows(granted)


def _off_tool_json(tool: OffTool) -> dict[str, object]:
    return {
        "capabilityId": tool.id,
        "state": "off",
        "label": tool.label,
        "price": tool.price,
        "helpCommand": f"actl capability help {tool.id}",
    }


def _format_off_tools(tools: list[OffTool]) -> str:
    rows = ["OFF TOOLS (disabled — respond to the permission card in chat to use one)"]
    rows.append("CAPABILITY ID                        PRICE         LABEL")
    for t in sorted(tools, key=lambda x: x.id):
        rows.append(f"{t.id:<36} {t.price:<13} {t.label}")
    return "\n".join(rows)


def _format_catalog_rows(entries: list[AgentCapabilityCatalogEntry], grants: frozenset[str]) -> str:
    if not entries:
        return "No matching capabilities."
    grouped: dict[str, list[AgentCapabilityCatalogEntry]] = defaultdict(list)
    for entry in entries:
        grouped[entry.function_name].append(entry)
    rows = [
        "FUNCTION                 VENDORS                 GRANTED  COST          SUMMARY"
    ]
    for function_name in sorted(grouped):
        variants = sorted(grouped[function_name], key=lambda item: item.vendor)
        vendors = ", ".join(entry.vendor for entry in variants)
        granted_count = sum(1 for entry in variants if entry.id in grants)
        granted = (
            "yes" if granted_count == len(variants) else "no" if not granted_count else "partial"
        )
        cost = _summarize(entry.cost_class for entry in variants)
        rows.append(
            f"{function_name:<24} {vendors:<23} {granted:<8} {cost:<13} "
            f"{variants[0].summary}"
        )
    return "\n".join(rows)


def _find_json(entry: AgentCapabilityCatalogEntry, grants: frozenset[str]) -> dict[str, object]:
    return {
        "functionName": entry.function_name,
        "vendor": entry.vendor,
        "capabilityId": entry.id,
        "granted": entry.id in grants,
        "safety": entry.safety,
        "costClass": entry.cost_class,
        "pricing": entry.pricing.schema(),
        "summary": entry.summary,
        "helpCommand": f"actl capability help {entry.function_name} --vendor {entry.vendor}",
    }


def _format_find_rows(entries: list[AgentCapabilityCatalogEntry]) -> str:
    if not entries:
        return "No matching capabilities. Try `actl capability find --all`."
    grouped: dict[str, list[AgentCapabilityCatalogEntry]] = defaultdict(list)
    for entry in entries:
        grouped[entry.function_name].append(entry)
    rows = ["FUNCTION                 VENDORS                 COST          SUMMARY"]
    for function_name in sorted(grouped):
        variants = sorted(grouped[function_name], key=lambda item: item.vendor)
        vendors = ", ".join(entry.vendor for entry in variants)
        cost = _summarize(entry.cost_class for entry in variants)
        rows.append(
            f"{function_name:<24} {vendors:<23} {cost:<13} {variants[0].summary}"
        )
    return "\n".join(rows)


def _summarize(values) -> str:
    unique = sorted(set(values))
    return unique[0] if len(unique) == 1 else "mixed"


def _format_help(entry: AgentCapabilityCatalogEntry) -> str:
    lines = [
        entry.function_name,
        f"  {entry.summary}",
        "",
        "vendor:",
        f"  {entry.vendor}  capability={entry.id}  safety={entry.safety}",
        f"       cost={entry.cost_class}  estimate={entry.pricing.display}",
        "",
        "input:",
    ]
    for field in entry.input.fields:
        req = "required" if field.required else "optional"
        details = [field.type, req]
        if field.default is not None:
            details.append(f"default={field.default}")
        if field.min is not None:
            details.append(f"min={field.min}")
        if field.max is not None:
            details.append(f"max={field.max}")
        if field.enum_values:
            details.append("enum=" + "|".join(field.enum_values))
        lines.append(f"  {field.name:<12} {'  '.join(details)}")
        lines.append(f"               {field.description}")
    lines.extend(["", "output:"])
    for field in entry.output.fields:
        lines.append(f"  {field.name:<12} {field.type:<10} {field.description}")
    if entry.examples:
        lines.extend(["", "run:", f"  {entry.examples[0].command}"])
    lines.extend(
        [
            "",
            "flags:",
            "  --out <path>       write generated media when the provider returns an artifact URL",
            "  --json             print stable machine JSON",
            "  --dry-run          validate locally without calling the platform",
            "  --env-file <path>  load ACTL_* env from a dotenv file for this run",
        ]
    )
    return "\n".join(lines)


def _format_dry_run(payload: dict[str, object]) -> str:
    return "\n".join(
        [
            f"capability: {payload['capabilityId']}",
            f"function: {payload['functionName']}",
            f"vendor: {payload['vendor']}",
            "dry-run: validated locally; no network call made",
        ]
    )


def _format_result(data: object) -> str:
    if isinstance(data, dict):
        if isinstance(data.get("text"), str):
            return data["text"]
        if "output" in data:
            output = data["output"]
            if isinstance(output, str):
                return output
        return json.dumps(data, indent=2, sort_keys=True)
    return json.dumps(data, indent=2, sort_keys=True)

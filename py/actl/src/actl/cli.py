"""The argparse tree and process entry (RFC-0019 §5, §7).

Help is the product surface: the users are LLM agents discovering the tool in
a shell, so every level of ``--help`` must be enough to use the tool
correctly. Help works with zero configuration and never touches the network.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from collections.abc import Callable, Mapping, Sequence

from actl import __version__
from actl import update as update_mod
from actl.api import ApiClient, ApiError, UpgradeRequired, UsageError, config_from_env
from actl.commands import artifact, asset, broker, capability, channel, connector, email, gateway, grep, hire, memory_store, show, message, notify, people, plugin, port, routine, secret, serve, skill, sky, task, tool, track
from actl.capabilities.provider import invocation_environment

_EPILOG = """\
environment:
  ACTL_BASE_URL    root of the platform callback API (required)
  ACTL_AUTH_TOKEN  this agent's bearer token; identifies you and scopes every
                   call to your one conversation (required)
  ACTL_GATEWAY_BASE_URL  trusted API gateway origin for `actl gateway`
                         (HTTPS required except localhost)

exit codes:
  0  success
  1  platform/API error (details on stderr)
  2  usage error or missing/invalid ACTL_BASE_URL / ACTL_AUTH_TOKEN

`actl <command> --help` explains each command in full. Help never needs the
environment or the network.
"""


def build_parser() -> tuple[argparse.ArgumentParser, dict[str, argparse.ArgumentParser]]:
    parser = argparse.ArgumentParser(
        prog="actl",
        description="actl — call back into the platform from inside your pod.",
        epilog=_EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--version", action="version", version=f"actl {__version__}")
    groups = parser.add_subparsers(dest="group", metavar="<command>")

    group_parsers = {
        "agents": hire.register_agents(groups),
        "artifact": artifact.register(groups),
        "show": show.register(groups),
        "asset": asset.register(groups),
        "broker": broker.register(groups),
        "capability": capability.register(groups),
        "channel": channel.register(groups),
        "connector": connector.register(groups),
        "gateway": gateway.register(groups),
        "grep": grep.register(groups),
        "hire": hire.register(groups),
        "memory-store": memory_store.register(groups),
        "message": message.register(groups),
        "people": people.register(groups),
        "plugin": plugin.register(groups),
        "port": port.register(groups),
        "routine": routine.register(groups),
        "notify": notify.register(groups),
        "secret": secret.register(groups),
        "email": email.register(groups),
        "sky": sky.register(groups),
        "track": track.register(groups),
        "serve": serve.register(groups),
        "skill": skill.register(groups),
        "task": task.register(groups),
        "tool": tool.register(groups),
    }

    update_cmd = groups.add_parser(
        "update",
        help="self-update from the platform's published artifact",
        description="Fetch the platform's actl manifest and, if a newer version"
        " exists, atomically replace this executable. Safe to run at any time;"
        " reports whether an update happened.",
    )
    update_cmd.set_defaults(handler=_run_update)

    help_cmd = groups.add_parser("help", help="show this help", add_help=False)
    # `actl help -h/--help` should behave like `actl help`, not error.
    help_cmd.add_argument("-h", "--help", action="store_true", dest="_help_flag", help=argparse.SUPPRESS)
    return parser, group_parsers


def _run_update(args: argparse.Namespace, client: ApiClient) -> int:
    result = update_mod.self_update(client, force=True)
    print(f"actl: {'updated' if result == 'updated' else 'already current'}", file=sys.stderr)
    return 0


def _upgrade_and_reexec(
    client: ApiClient,
    argv: list[str],
    environ: Mapping[str, str],
    execve: Callable[[str, list[str], dict[str, str]], object],
) -> int:
    """The 426 path: self-update, then re-run the original command exactly once."""
    if environ.get("ACTL_REEXEC") == "1":
        print("actl: still below the server's version floor after self-update", file=sys.stderr)
        return 1
    update_mod.self_update(client, force=True)
    target = update_mod.default_target()
    child_env = dict(environ)
    child_env["ACTL_REEXEC"] = "1"
    child_env["ACTL_IDEMPOTENCY_KEY"] = client.idempotency_key
    execve(target, [target, *argv], child_env)
    return 0  # unreachable with a real execve


def _maybe_update_quietly(client: ApiClient) -> None:
    """Post-success opportunistic update — never fails the command (§9)."""
    latest = client.latest_advertised
    if not latest or not update_mod.is_newer(latest, __version__):
        return
    try:
        update_mod.self_update(client)  # throttled internally
    except Exception:
        pass


def main(
    argv: Sequence[str] | None = None,
    *,
    transport=None,
    environ: Mapping[str, str] | None = None,
    execve: Callable[[str, list[str], dict[str, str]], object] = os.execve,
    sleep: Callable[[float], None] = time.sleep,
) -> int:
    argv = list(sys.argv[1:]) if argv is None else list(argv)
    env = os.environ if environ is None else environ
    parser, group_parsers = build_parser()
    actl_argv, server_command = serve.split_command(argv)
    args = parser.parse_args(actl_argv)
    if server_command:
        args.command = server_command

    if args.group in (None, "help"):
        parser.print_help()
        return 0
    handler = getattr(args, "handler", None)
    if handler is None:  # a group with no verb, e.g. bare `actl message`
        group_parsers[args.group].print_help(sys.stderr)
        return 2

    requires_client = getattr(args, "requires_client", True)
    if callable(requires_client):
        requires_client = requires_client(args)

    try:
        if not requires_client:
            return handler(args, None)

        env = invocation_environment(getattr(args, "env_file", None), env)
        config = gateway.config_from_env(env) if args.group == "gateway" else config_from_env(env)
        client = ApiClient(config, transport=transport, sleep=sleep, environ=env)
        if getattr(args, "idempotency_key", None):
            client.idempotency_key = args.idempotency_key
        try:
            code = handler(args, client)
        except UpgradeRequired:
            if args.group == "gateway":
                raise ApiError("gateway requires a newer actl; run actl update using ACTL_BASE_URL")
            return _upgrade_and_reexec(client, argv, env, execve)
        if code == 0 and args.group != "gateway":
            _maybe_update_quietly(client)
        return code
    except UsageError as exc:
        print(f"actl: {exc}", file=sys.stderr)
        return 2
    except (ApiError, update_mod.UpdateError) as exc:
        print(f"actl: {exc}", file=sys.stderr)
        return 1


def entry() -> None:
    """Process entry for the console script, ``python -m actl``, and the zipapp."""
    raise SystemExit(main())

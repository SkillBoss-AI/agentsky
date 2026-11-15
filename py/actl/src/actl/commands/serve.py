"""Top-level ``serve`` command — keep a local server running after the turn ends."""

from __future__ import annotations

import argparse
import json
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

from actl.api import UsageError

_DESCRIPTION = """\
Start a local server that keeps running after your turn ends.

Agent shells tear down a command's whole process group when the command
finishes, times out or is cancelled, so `nohup server &` started from a shell
tool can die at or shortly after the end of the turn. `actl serve start` runs
the server in a session of its own, outside every shell's process group, writes
its output to a log file, and returns once the port accepts connections.

  actl serve start 8000 --dir out         static files from ./out
  actl serve start 3000 -- npm run dev    any command that listens on the port
  actl serve list                         servers started here, and whether they answer
  actl serve logs 3000                    the end of a server's log
  actl serve stop 3000                    stop it

Running `start` again on the same port replaces the server started there
before. Bind the server to 0.0.0.0 or localhost on the port you name; the
person reaches it through the session's exposed ports.
"""

_STATE_ENV = "ACTL_SERVE_STATE"


def register(subparsers) -> argparse.ArgumentParser:
    parser = subparsers.add_parser(
        "serve",
        help="run a local server that survives the end of the turn",
        description=_DESCRIPTION,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    verbs = parser.add_subparsers(dest="verb", metavar="<verb>")

    start = verbs.add_parser(
        "start",
        help="start a server on a port and wait until it answers",
        description="Start COMMAND (default: a static file server for --dir) in its own"
        " session, then wait until PORT accepts connections. Everything after `--` is"
        " the command, run through no shell; use `-- sh -c '...'` for shell syntax.",
    )
    start.add_argument("port", type=int, help="the port the server listens on (1024-65535)")
    start.add_argument("--dir", default=".", help="working directory (and the folder served when no command is given)")
    start.add_argument("--wait", type=float, default=30.0, help="seconds to wait for the port to answer (default 30)")
    start.add_argument("command", nargs="*", help="the server command, after `--`")
    start.set_defaults(handler=run_start, requires_client=False)

    listing = verbs.add_parser("list", help="servers started with actl serve")
    listing.set_defaults(handler=run_list, requires_client=False)

    logs = verbs.add_parser("logs", help="print the end of a server's log")
    logs.add_argument("port", type=int)
    logs.add_argument("-n", "--lines", type=int, default=40, help="lines to print (default 40)")
    logs.set_defaults(handler=run_logs, requires_client=False)

    stop = verbs.add_parser("stop", help="stop a server started with actl serve")
    stop.add_argument("port", type=int)
    stop.set_defaults(handler=run_stop, requires_client=False)
    return parser


def split_command(argv: list[str]) -> tuple[list[str], list[str]]:
    """Separate ``serve start``'s server command (everything after ``--``) from the actl arguments."""
    if argv[:2] != ["serve", "start"] or "--" not in argv:
        return argv, []
    cut = argv.index("--")
    return argv[:cut], argv[cut + 1:]


def state_dir() -> Path:
    """Where pid records and logs live: ``$ACTL_SERVE_STATE`` or ``~/.local/state/actl/serve``."""
    configured = os.environ.get(_STATE_ENV, "").strip()
    return Path(configured) if configured else Path.home() / ".local" / "state" / "actl" / "serve"


def run_start(args: argparse.Namespace, _client: object) -> int:
    port = _port(args.port)
    workdir = Path(args.dir).expanduser().resolve()
    if not workdir.is_dir():
        raise UsageError(f"--dir {args.dir} is not a directory")
    command = list(args.command)
    if not command:
        command = [sys.executable, "-m", "http.server", str(port), "--bind", "0.0.0.0"]

    _stop(port)
    if _answers(port):
        raise UsageError(f"port {port} is already in use by a process actl serve did not start")

    root = state_dir()
    root.mkdir(parents=True, exist_ok=True)
    log_path = root / f"{port}.log"
    with open(log_path, "ab") as log, open(os.devnull, "rb") as devnull:
        process = subprocess.Popen(
            command,
            cwd=workdir,
            stdin=devnull,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            close_fds=True,
        )
    record = {"pid": process.pid, "port": port, "command": command, "cwd": str(workdir), "log": str(log_path)}
    (root / f"{port}.json").write_text(json.dumps(record))

    deadline = time.monotonic() + max(args.wait, 0.0)
    while not _answers(port):
        if process.poll() is not None:
            print(f"actl: the server exited with code {process.returncode} before port {port} answered", file=sys.stderr)
            print(_tail(log_path, 20), file=sys.stderr)
            (root / f"{port}.json").unlink(missing_ok=True)
            return 1
        if time.monotonic() >= deadline:
            print(f"actl: port {port} did not answer within {args.wait:g}s; the server is still running (pid {process.pid})", file=sys.stderr)
            print(f"actl: check `actl serve logs {port}`", file=sys.stderr)
            return 1
        time.sleep(0.1)
    print(f"serving on port {port} (pid {process.pid}); it keeps running after this turn. Log: {log_path}")
    return 0


def run_list(_args: argparse.Namespace, _client: object) -> int:
    records = [_record(path) for path in sorted(state_dir().glob("*.json"))]
    records = [r for r in records if r is not None]
    if not records:
        print("no servers started with actl serve")
        return 0
    for record in records:
        alive = _alive(record["pid"])
        status = "answering" if alive and _answers(record["port"]) else "not answering" if alive else "exited"
        print(f"{record['port']}\tpid {record['pid']}\t{status}\t{' '.join(record['command'])}")
    return 0


def run_logs(args: argparse.Namespace, _client: object) -> int:
    log_path = state_dir() / f"{_port(args.port)}.log"
    if not log_path.exists():
        raise UsageError(f"no log for port {args.port}")
    print(_tail(log_path, max(args.lines, 1)))
    return 0


def run_stop(args: argparse.Namespace, _client: object) -> int:
    port = _port(args.port)
    if not _stop(port):
        print(f"no server started with actl serve is running on port {port}")
        return 0
    print(f"stopped the server on port {port}")
    return 0


def _port(value: int) -> int:
    if not 1024 <= value <= 65535:
        raise UsageError("port must be between 1024 and 65535")
    return value


def _record(path: Path) -> dict | None:
    try:
        record = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict) or not isinstance(record.get("pid"), int) or not isinstance(record.get("port"), int):
        return None
    return record


def _stop(port: int) -> bool:
    path = state_dir() / f"{port}.json"
    record = _record(path)
    path.unlink(missing_ok=True)
    if record is None or not _alive(record["pid"]):
        return False
    group = record["pid"]
    for sig, grace in ((signal.SIGTERM, 5.0), (signal.SIGKILL, 2.0)):
        try:
            os.killpg(group, sig)
        except (ProcessLookupError, PermissionError):
            return True
        deadline = time.monotonic() + grace
        while time.monotonic() < deadline:
            if not _alive(group):
                return True
            time.sleep(0.05)
    return True


def _alive(pid: int) -> bool:
    try:
        finished, _ = os.waitpid(pid, os.WNOHANG)
        if finished:
            return False
    except ChildProcessError:
        pass
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _answers(port: int) -> bool:
    for host in ("127.0.0.1", "::1"):
        try:
            with socket.create_connection((host, port), timeout=0.5):
                return True
        except OSError:
            continue
    return False


def _tail(path: Path, lines: int) -> str:
    try:
        text = path.read_text(errors="replace")
    except OSError:
        return ""
    return "\n".join(text.splitlines()[-lines:])

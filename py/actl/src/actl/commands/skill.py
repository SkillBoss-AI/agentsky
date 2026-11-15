"""The ``skill`` command group — discover + install marketplace skills (RFC-0030).

Marketplace search/detail/install use the Guild gateway, which preserves the
selected source and returns text bundles. Installation stages and validates the
complete bundle before replacing the harness directory. List/remove are local
operations; publisher files never grant platform provenance authority.
"""

from __future__ import annotations

import argparse
import fcntl
import ctypes
import sys
import tempfile
import json
import os
import shutil
import urllib.parse
from pathlib import Path

from actl.api import ApiClient, UsageError

_SKILL_PATH = "/api/v1/agent/skill"


# --------------------------------------------------------------------------- #
# Runtime skills-dir mapping — the only per-runtime knowledge (RFC §3.1).
# --------------------------------------------------------------------------- #
def _agent_type() -> str:
    raw = os.environ.get("AGENT_SPEC")
    if raw:
        try:
            return str(json.loads(raw).get("agent_type", "")).strip()
        except (ValueError, TypeError):
            pass
    return os.environ.get("AGENT_TYPE", "").strip()


# Each runtime reads skills from its state dir — the harness's own override
# env var first, then the dotdir under HOME (RFC-0045: HOME lives on the pod's
# durable /data volume, so skills persist across restarts). This MIRRORS
# `agent.core.skills_dir` (RFC-0073 §8.2) — actl is a dependency-free zipapp
# and cannot import agent-core; keep the two in sync.
def skills_dir(agent_type: str | None = None) -> str:
    """Where the current runtime reads Agent Skills — resolved exactly the way
    the runtime itself resolves its state dir (override env var, then HOME)."""
    agent_type = agent_type if agent_type is not None else _agent_type()
    home = os.path.expanduser("~")

    def env(name: str) -> str:
        return os.environ.get(name, "").strip()

    state: str | None = None
    if agent_type == "claude_code":
        state = env("CLAUDE_CONFIG_DIR") or f"{home}/.claude"
    elif agent_type == "codex":
        state = env("CODEX_HOME") or f"{home}/.codex"
    elif agent_type == "hermes":
        state = env("HERMES_HOME") or f"{home}/.hermes"
    elif agent_type == "kimi_code":
        state = env("KIMI_CODE_HOME") or f"{home}/.kimi-code"
    elif agent_type == "openclaw":
        state = f"{env('OPENCLAW_HOME') or home}/.openclaw"
    elif agent_type == "opencode":
        state = f"{env('XDG_DATA_HOME') or f'{home}/.local/share'}/opencode"
    elif agent_type == "pi":
        state = f"{home}/.pi/agent"
    elif agent_type == "dsh":
        state = f"{home}/.dsh"
    if state:
        return f"{os.path.expanduser(state)}/skills"
    # Unknown type or bare env: fall back to the workspace skill root.
    return f"{os.environ.get('AGENT_WORKDIR', '/workspace').rstrip('/')}/skills"


def _split_id(skill_id: str) -> tuple[str, str]:
    stripped = skill_id.strip().lstrip("@").strip("/")
    if "/" not in stripped:
        raise UsageError(f"skill id must be <owner>/<slug>, got {skill_id!r}")
    owner, slug = stripped.split("/", 1)
    if not owner or not slug:
        raise UsageError(f"skill id must be <owner>/<slug>, got {skill_id!r}")
    return owner, slug


# --------------------------------------------------------------------------- #
# Parser
# --------------------------------------------------------------------------- #
def register(subparsers) -> argparse.ArgumentParser:
    group = subparsers.add_parser(
        "skill",
        help="discover and install task-specific skills from the marketplace",
        description="Find a vetted Agent Skill on the marketplace by task intent"
        " and install it into this agent, in one step. Discovery and safety are"
        " the marketplace's job; this just makes it one command.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    group.set_defaults(handler=run_home, requires_client=False)
    verbs = group.add_subparsers(dest="skill_verb", metavar="<verb>")

    find = verbs.add_parser("find", help="search the marketplace by task words")
    find.add_argument("words", nargs="+", help="task keywords, e.g. pdf table extraction")
    find.add_argument("--limit", type=int, default=15, help="max results (default 15)")
    find.add_argument("--json", action="store_true", help="print stable machine JSON")
    find.set_defaults(handler=run_find, requires_client=True)

    help_cmd = verbs.add_parser("help", help="show a skill's details before installing")
    help_cmd.add_argument("skill_id", help="skill id, e.g. steipete/gog")
    help_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    help_cmd.set_defaults(handler=run_help, requires_client=True)

    install = verbs.add_parser("install", help="install a skill into this agent")
    install.add_argument("skill_id", help="skill id, e.g. steipete/gog")
    install.add_argument("--json", action="store_true", help="print stable machine JSON")
    install.set_defaults(handler=run_install, requires_client=True)

    list_cmd = verbs.add_parser("list", help="list skills installed in this agent")
    list_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    list_cmd.set_defaults(handler=run_list, requires_client=False)

    remove = verbs.add_parser("remove", help="remove an installed skill")
    remove.add_argument("name", help="installed skill id, e.g. steipete/gog")
    remove.set_defaults(handler=run_remove, requires_client=False)

    get_cmd = verbs.add_parser(
        "get",
        help="look up a workspace skill by name; prints suggestions if not found",
    )
    get_cmd.add_argument("name", help="skill name, e.g. my-data-skill")
    get_cmd.add_argument("--json", action="store_true", help="print stable machine JSON")
    get_cmd.set_defaults(handler=run_get, requires_client=True)
    return group


# --------------------------------------------------------------------------- #
# Handlers — find/help/install go through the Guild gateway.
# --------------------------------------------------------------------------- #
def run_home(args: argparse.Namespace, client: ApiClient | None) -> int:
    print("actl skill")
    print()
    print("workflow:")
    print("  actl skill find <task words>")
    print("  actl skill help <owner/slug>")
    print("  actl skill install <owner/slug>")
    print("  actl skill list")
    print("  actl skill get <name>      # look up a workspace skill; shows suggestions on miss")
    print()
    print("Skills come from a marketplace (it handles discovery + vetting).")
    print("Only claim a skill is available after `install` confirms it.")
    return 0


def run_find(args: argparse.Namespace, client: ApiClient) -> int:
    query = " ".join(args.words)
    qs = urllib.parse.urlencode({"op": "search", "q": query, "limit": str(args.limit)})
    data = client.request("GET", f"{_SKILL_PATH}?{qs}").json()
    results = data.get("results", []) if isinstance(data, dict) else []
    if args.json:
        print(json.dumps(results, indent=2, sort_keys=True))
        return 0
    if not results:
        print(f"No skills matched {query!r}.")
        return 0
    print(f"{'SKILL':<34} {'DOWNLOADS':>10}  SUMMARY")
    for r in results:
        print(f"{r.get('id', ''):<34} {_fmt_downloads(r.get('downloads')):>10}  {_truncate(r.get('summary', ''), 60)}")
    print()
    print(f"Next: actl skill help {results[0].get('id', '')}")
    return 0


def run_help(args: argparse.Namespace, client: ApiClient) -> int:
    owner, slug = _split_id(args.skill_id)
    qs = urllib.parse.urlencode({"op": "detail", "owner": owner, "slug": slug})
    d = client.request("GET", f"{_SKILL_PATH}?{qs}").json()
    if not isinstance(d, dict):
        raise UsageError(f"unexpected response for {args.skill_id}")
    if args.json:
        print(json.dumps(d, indent=2, sort_keys=True))
        return 0
    print(d.get("id", f"{owner}/{slug}"))
    print(f"  {d.get('summary', '')}")
    print()
    print(f"  version:    {d.get('version') or '—'}")
    print(f"  license:    {d.get('license') or '—'}")
    print(f"  downloads:  {_fmt_downloads(d.get('downloads'))}")
    print(f"  marketplace {d.get('marketplaceUrl', '')}")
    print(f"  audit       {d.get('auditUrl', '')}")
    print()
    print("install:")
    print(f"  actl skill install {d.get('id', f'{owner}/{slug}')}")
    return 0


def run_install(args: argparse.Namespace, client: ApiClient) -> int:
    owner, slug = _split_id(args.skill_id)
    data = client.request(
        "POST", _SKILL_PATH, json_body={"op": "install", "id": f"{owner}/{slug}", "bundleWrite": "replace-v1"}
    ).json()
    if not isinstance(data, dict) or not data.get("ok"):
        raise UsageError(f"install failed for {args.skill_id}: {data}")
    # Runtimes discover skills at `<skills-dir>/<name>/SKILL.md` — one level, dir
    # name = skill name. So we flatten out ClawHub's `@owner/` namespacing;
    # `<slug>` is the skill name. (Collisions across owners: last install wins.)
    dest = Path(skills_dir()) / slug
    _write_bundle(dest, data.get("files", []))
    if not (dest / "SKILL.md").is_file():
        raise UsageError(f"gateway returned a bundle without SKILL.md for {args.skill_id}")
    result = {
        "ok": True,
        "status": "installed",
        "skill": f"{owner}/{slug}",
        "installedName": data.get("installedName", slug),
        "version": data.get("version"),
        "fingerprint": data.get("fingerprint"),
        "path": str(dest),
    }
    if args.json:
        print(json.dumps(result, indent=2, sort_keys=True))
    else:
        print(f"installed {owner}/{slug} v{result['version'] or '?'} -> {dest}")
        print("Verify: actl skill list")
    return 0


def run_list(args: argparse.Namespace, client: ApiClient | None) -> int:
    root = Path(skills_dir())
    skills = _installed_skills(root)
    if args.json:
        print(json.dumps(skills, indent=2, sort_keys=True))
        return 0
    if not skills:
        print("No skills installed.")
        return 0
    for s in skills:
        print(f"{s['id']:<34} {s['version'] or '—'}")
    return 0


def run_remove(args: argparse.Namespace, client: ApiClient | None) -> int:
    root = Path(skills_dir())
    target = _resolve_installed(root, args.name)
    if target is None:
        raise UsageError(f"{args.name} is not installed; run `actl skill list`")
    shutil.rmtree(target)
    print(f"removed {args.name}")
    return 0


def run_get(args: argparse.Namespace, client: ApiClient) -> int:
    """Look up a workspace skill by name; exit 1 with suggestions on miss."""
    qs = urllib.parse.urlencode({"op": "get", "name": args.name.strip()})
    resp = client.request("GET", f"{_SKILL_PATH}?{qs}", raise_for_status=False)
    data = resp.json()
    if not isinstance(data, dict):
        raise UsageError(f"unexpected response: {data!r}")
    if resp.status == 404:
        suggestions = data.get("suggestions") or []
        if args.json:
            print(json.dumps({"error": "unknown_skill", "suggestions": suggestions}, indent=2))
            return 1
        if suggestions:
            names = ", ".join(suggestions)
            print(f"No skill named '{args.name}'. Did you mean: {names}?", file=sys.stderr)
        else:
            print(f"No skill named '{args.name}'.", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(data, indent=2, sort_keys=True))
        return 0
    print(data.get("name", args.name))
    desc = data.get("description") or ""
    if desc:
        print(f"  {desc}")
    print(f"  revision: {data.get('revisionId', '—')}")
    print(f"  attached: {'yes' if data.get('attached') else 'no'}")
    return 0


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def _write_bundle(dest: Path, files: list) -> None:
    """Stage a complete bundle, then publish it with rollback under a writer lock."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    with (dest.parent / ".install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(prefix=".install-", dir=dest.parent) as work:
            staged = Path(work) / "bundle"
            staged.mkdir()
            base = staged.resolve()
            seen = set()
            for f in files:
                rel = str(f.get("path", ""))
                out = (staged / rel).resolve()
                if not rel or Path(rel).is_absolute() or base not in out.parents or rel in seen:
                    raise UsageError(f"refusing invalid bundle path: {rel!r}")
                seen.add(rel)
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(f.get("content", ""), encoding="utf-8")
            if not (staged / "SKILL.md").is_file():
                raise UsageError("gateway returned a bundle without SKILL.md")
            _publish_bundle(staged, dest)


def _publish_bundle(staged: Path, dest: Path) -> None:
    """Publish a complete directory without a missing/partially-written reader state."""
    if not (dest.exists() or dest.is_symlink()):
        staged.rename(dest)
        return
    # Linux pods support renameat2(RENAME_EXCHANGE); macOS supports RENAME_SWAP.
    # The previous install moves to staging and TemporaryDirectory removes it.
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "linux" and hasattr(libc, "renameat2"):
        result = libc.renameat2(-100, os.fsencode(staged), -100, os.fsencode(dest), 2)
    elif sys.platform == "darwin" and hasattr(libc, "renamex_np"):
        result = libc.renamex_np(os.fsencode(staged), os.fsencode(dest), 2)
    else:
        raise UsageError("atomic skill replacement is unavailable on this platform")
    if result != 0:
        errno = ctypes.get_errno()
        raise OSError(errno, os.strerror(errno))


def _installed_skills(root: Path) -> list[dict]:
    """Scan the skills dir — one skill per `<name>/SKILL.md` (the runtime layout).
    Provenance comes from the skill's marker file: `.clawhub/origin.json` for
    marketplace installs, `.agentsky/origin.json` for platform installs
    (store bundles and github-discovered skills, RFC-0073)."""
    out: list[dict] = []
    if not root.is_dir():
        return out
    for md in sorted(root.glob("*/SKILL.md")):
        skill_dir = md.parent
        slug = skill_dir.name
        origin = _read_origin(skill_dir)
        owner = origin.get("ownerHandle", "")
        entry = {
            "id": f"{owner}/{slug}" if owner else slug,
            "slug": slug,
            "version": origin.get("installedVersion"),
            "path": str(skill_dir),
        }
        platform = _read_platform_origin(skill_dir)
        if platform:
            entry["source"] = platform.get("source")
            if platform.get("source") == "skills-sh":
                reference = platform.get("reference", "")
                parts = reference.removeprefix("skills-sh:").split("/")
                if reference.startswith("skills-sh:") and len(parts) == 3:
                    entry["id"] = f"skills-sh:{parts[0]}:{parts[1]}/{parts[2]}"
            entry["version"] = platform.get("revision") or platform.get("commit")
        elif origin:
            entry["source"] = "marketplace"
        out.append(entry)
    return out


def _resolve_installed(root: Path, name: str) -> Path | None:
    """Accept `owner/slug` or a bare skill name; skills live at `<name>/`."""
    slug = name.strip().lstrip("@").split("/")[-1]
    candidate = root / slug
    return candidate if (candidate / "SKILL.md").is_file() else None


def _read_origin(skill_dir: Path) -> dict:
    return _read_marker(skill_dir / ".clawhub" / "origin.json")


def _read_platform_origin(skill_dir: Path) -> dict:
    return _read_marker(skill_dir / ".agentsky" / "origin.json")


def _read_marker(origin: Path) -> dict:
    if not origin.is_file():
        return {}
    try:
        data = json.loads(origin.read_text())
    except (ValueError, OSError):
        return {}
    return data if isinstance(data, dict) else {}


def _fmt_downloads(n: object) -> str:
    if not isinstance(n, (int, float)):
        return "—"
    n = int(n)
    return f"{n / 1000:.1f}k" if n >= 1000 else str(n)


def _truncate(text: str, width: int) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= width else text[: width - 1] + "…"

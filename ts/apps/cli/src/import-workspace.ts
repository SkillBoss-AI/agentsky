// What surrounds a conversation besides the files it touched: the shared
// instructions it ran under, the skills it loaded, the tool servers its agent
// was configured with, and the repository it worked in. `sky import` carries
// them so the continued cloud session has the same working picture.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parse as parseToml } from "smol-toml";

/** A skill the conversation loaded, found on this computer. */
export type LoadedSkill = { name: string; dir: string };

/** A tool server the source agent was configured with, with every secret value removed. */
export type McpServerEntry = {
  name: string;
  scope: "user" | "local" | "project";
  transport: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  url?: string;
  env?: string[];
  headers?: string[];
  query?: string[];
};

/** Where the conversation worked: its repository state and what the agent had around it. */
export type WorkspaceManifest = {
  format: "agentsky.import-workspace";
  format_version: 1;
  harness: string;
  title: string | null;
  cwd: string | null;
  project: string | null;
  git: { remote: string | null; branch: string | null; commit: string | null; dirty: string[]; ahead: number | null } | null;
  tree: string[];
  tree_truncated: boolean;
  skills: { name: string; found: boolean }[];
  mcp_servers: McpServerEntry[];
};

/** A caller-owned local read boundary, checked on both the supplied and canonical path. */
export type ImportPathAllowed = (path: string) => boolean;

/** Checks a caller's authorization before resolving or opening a local context path. */
export function importReadAllowed(path: string, allowed?: ImportPathAllowed): boolean {
  if (!allowed) return true;
  if (!allowed(path)) return false;
  try { return allowed(realpathSync(path)); } catch { return false; }
}

const SECRET_FILE = /(^|\/)(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.?credentials(\.json)?|auth\.json|\.claude\.json|id_(rsa|ed25519|ecdsa)[^/]*|.*\.(pem|key|p12|pfx|keystore|jks|kdbx|sqlite|db))$|\/\.ssh\/|\/\.aws\/|\/\.gnupg\/|\/\.docker\/config\.json$|\/Keychains\//i;
const SKIP_DIR = /(^|\/)(node_modules|\.git|\.next|dist|build|__pycache__|\.venv)(\/|$)/;

/** Excludes credentials and generated directories before discovering or attaching local context. */
export function importPathAllowed(path: string): boolean {
  const normalized = resolve(path).split(sep).join("/");
  return !SECRET_FILE.test(normalized) && !SKIP_DIR.test(normalized)
    && !/(^|\/)(\.ssh|\.aws|\.gnupg|Keychains)(\/|$)/i.test(normalized);
}

const MAX_TREE = 5000;
const SKILL_LINE = /Base directory for this skill: (\/[^\n\r"'\\<>]+)/g;

function git(cwd: string, ...args: string[]): string | null {
  const run = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 10_000, maxBuffer: 32 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : null;
}

/** Resolves only the named directory's repository, without inspecting an unauthorized ancestor. */
export function repositoryRoot(cwd: string, allowed?: ImportPathAllowed): string | null {
  if (!cwd || !importReadAllowed(cwd, allowed)) return null;
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (!importReadAllowed(dir, allowed)) return null;
    if (existsSync(join(dir, ".git"))) {
      if (!importReadAllowed(join(dir, ".git"), allowed)) return null;
      const root = git(cwd, "rev-parse", "--show-toplevel")?.trim();
      return root && importReadAllowed(root, allowed) ? realpathSync(root) : null;
    }
    if (dir === dirname(dir)) return null;
  }
}

const isFile = (path: string) => { try { return statSync(path).isFile(); } catch { return false; } };
const isDir = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };

/** The instruction files every engine on this computer shares: `~/AGENTS.md`, `~/MEMORY.md` and `~/.agents/rules/*.md`. */
export function sharedInstructionPaths(home = homedir(), allowed?: ImportPathAllowed): string[] {
  const rules = join(home, ".agents", "rules");
  let ruleFiles: string[] = [];
  try { ruleFiles = (importReadAllowed(rules, allowed) ? readdirSync(rules) : []).filter((name) => name.endsWith(".md")).sort().map((name) => join(rules, name)); } catch { /* none */ }
  return [join(home, "AGENTS.md"), join(home, "MEMORY.md"), ...ruleFiles].filter(path => importReadAllowed(path, allowed) && isFile(path));
}

function strings(value: unknown, out: string[], depth = 0): void {
  if (depth > 12) return;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out, depth + 1);
  else if (value && typeof value === "object") for (const item of Object.values(value)) strings(item, out, depth + 1);
}

function skillRoots(cwd: string, home: string): string[] {
  const claude = process.env.CLAUDE_CONFIG_DIR ?? join(home, ".claude");
  const codex = process.env.CODEX_HOME ?? join(home, ".codex");
  return [
    ...(cwd ? [join(cwd, ".claude", "skills"), join(cwd, ".agents", "skills")] : []),
    join(home, ".agents", "skills"), join(claude, "skills"), join(codex, "skills"), join(home, ".hermes", "skills"),
  ];
}

function pluginSkill(plugin: string, skill: string, home: string, allowed?: ImportPathAllowed): string | null {
  const walk = (dir: string, depth: number, underPlugin: boolean): string | null => {
    if (depth > 7 || !importReadAllowed(dir, allowed)) return null;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name === ".git") continue;
      const path = join(dir, entry.name);
      if (entry.name === skill && basename(dir) === "skills" && (underPlugin || path.includes(`${sep}${plugin}${sep}`)) && importReadAllowed(join(path, "SKILL.md"), allowed) && isFile(join(path, "SKILL.md"))) return realpathSync(path);
      const found = walk(path, depth + 1, underPlugin);
      if (found) return found;
    }
    return null;
  };
  return walk(join(process.env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "plugins"), 0, false)
    ?? walk(join(home, "Library", "Application Support", "Claude", "local-agent-mode-sessions", "skills-plugin"), 0, true);
}

function findSkill(name: string, cwd: string, home: string, allowed?: ImportPathAllowed): string | null {
  const [scope, skill] = name.includes(":") ? name.split(":", 2) as [string, string] : [null, name];
  if (scope && skill) return pluginSkill(scope, skill, home, allowed);
  for (const root of skillRoots(cwd, home)) {
    const direct = join(root, name);
    if (importReadAllowed(join(direct, "SKILL.md"), allowed) && isFile(join(direct, "SKILL.md"))) return realpathSync(direct);
  }
  return null;
}

/**
 * The skills the conversation loaded: the directory Claude Code names when a
 * skill loads, a `Skill` tool call's name resolved against this computer's
 * skill folders, and any `SKILL.md` a tool read. Each directory once.
 */
export function loadedSkills(records: readonly unknown[], touched: readonly string[], cwd: string, home = homedir(), allowed?: ImportPathAllowed): { found: LoadedSkill[]; missing: string[] } {
  const dirs = new Map<string, string>();
  const missing = new Set<string>();
  const add = (dir: string, name = basename(dir)) => {
    if (!importReadAllowed(join(dir, "SKILL.md"), allowed) || !isFile(join(dir, "SKILL.md"))) return false;
    const real = realpathSync(dir);
    if (![...dirs.values()].includes(real)) dirs.set(name, real);
    return true;
  };
  const called: string[] = [];
  for (const record of records) {
    const texts: string[] = [];
    strings(record, texts);
    for (const text of texts) for (const match of text.matchAll(SKILL_LINE)) add(match[1]!.trim().replace(/[.,;:)]+$/, ""));
    const content = (record as { message?: { content?: unknown } })?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const b = block as { type?: unknown; name?: unknown; input?: { skill?: unknown } };
      if (b?.type === "tool_use" && b.name === "Skill" && typeof b.input?.skill === "string") called.push(b.input.skill.replace(/^\//, ""));
    }
  }
  for (const path of touched) if (basename(path) === "SKILL.md") add(dirname(path));
  for (const name of called) {
    if (!name || dirs.has(name) || [...dirs.keys()].some((key) => key.endsWith(`:${name}`) || name.endsWith(`:${key}`))) continue;
    const dir = findSkill(name, cwd, home, allowed);
    if (!dir || !add(dir, name)) missing.add(name);
  }
  return { found: [...dirs].map(([name, dir]) => ({ name: name.replace(/[^A-Za-z0-9._:-]/g, "-"), dir })), missing: [...missing] };
}

type ServerDef = Record<string, unknown>;

function readJson(path: string, allowed?: ImportPathAllowed): Record<string, unknown> | null {
  if (!importReadAllowed(path, allowed)) return null;
  try { const value = JSON.parse(readFileSync(path, "utf8")); return value && typeof value === "object" ? value : null; } catch { return null; }
}

function names(value: unknown): string[] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const keys = Object.keys(value as object).sort();
  return keys.length ? keys : undefined;
}

function safeUrl(raw: string): { url: string; query?: string[] } | null {
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return null;
    const query = [...new Set([...url.searchParams.keys()])].sort();
    return { url: `${url.protocol}//${url.host}${url.pathname}`, ...(query.length ? { query } : {}) };
  } catch {
    return null;
  }
}

function serverEntry(name: string, def: ServerDef, scope: McpServerEntry["scope"]): McpServerEntry | null {
  if (!def || typeof def !== "object") return null;
  const env = names(def.env);
  const headers = names(def.headers ?? def.http_headers);
  if (typeof def.url === "string") {
    const url = safeUrl(def.url);
    if (!url) return null;
    const type = def.type === "sse" ? "sse" : "http";
    return { name, scope, transport: type, ...url, ...(headers ? { headers } : {}), ...(env ? { env } : {}) };
  }
  if (typeof def.command !== "string" || !def.command) return null;
  const args = Array.isArray(def.args) ? def.args.filter((arg): arg is string => typeof arg === "string") : [];
  return { name, scope, transport: "stdio", command: def.command, ...(args.length ? { args } : {}), ...(env ? { env } : {}) };
}

/**
 * The tool servers the source agent had for this working directory, as the
 * agent's own configuration lists them: Claude Code's user and per-project
 * entries in `~/.claude.json` and the repository's `.mcp.json`, Codex's
 * `config.toml`. Environment and header values, URL credentials and query
 * values never leave this computer; only their names do.
 */
export function mcpServers(harness: string, cwd: string, home = homedir(), allowed?: ImportPathAllowed): McpServerEntry[] {
  const out: McpServerEntry[] = [];
  const push = (servers: unknown, scope: McpServerEntry["scope"]) => {
    if (!servers || typeof servers !== "object") return;
    for (const [name, def] of Object.entries(servers as Record<string, ServerDef>)) {
      const entry = serverEntry(name, def, scope);
      if (entry && !out.some((existing) => existing.name === name)) out.push(entry);
    }
  };
  if (harness === "claude_code") {
    const config = readJson(join(process.env.CLAUDE_CONFIG_DIR ? dirname(process.env.CLAUDE_CONFIG_DIR) : home, ".claude.json"), allowed);
    const projects = config?.projects && typeof config.projects === "object" ? config.projects as Record<string, { mcpServers?: unknown }> : {};
    const root = cwd && importReadAllowed(cwd, allowed) ? repositoryRoot(cwd, allowed) || cwd : "";
    if (cwd) push(projects[cwd]?.mcpServers ?? projects[root]?.mcpServers, "local");
    if (root) push(readJson(join(root, ".mcp.json"), allowed)?.mcpServers, "project");
    push(config?.mcpServers, "user");
  }
  if (harness === "codex") {
    try {
      const path = join(process.env.CODEX_HOME ?? join(home, ".codex"), "config.toml");
      if (!importReadAllowed(path, allowed)) return out;
      const config = parseToml(readFileSync(path, "utf8")) as { mcp_servers?: unknown };
      push(config.mcp_servers, "user");
    } catch { /* no config */ }
  }
  return out;
}

function remoteWithoutCredentials(remote: string): string {
  return remote.trim().replace(/\/\/[^@/]+@/, "//").replace(/^[^@/]+@([^:]+):/, "$1:");
}

/**
 * The working directory's repository state and file list, and the
 * uncommitted change as a patch (null when the tree is clean or not a
 * repository). Every value read here is redacted with the rest of the upload.
 */
export function workspaceState(cwd: string, harness: string, skills: { found: LoadedSkill[]; missing: string[] }, home = homedir(), title: string | null = null, allowed?: ImportPathAllowed): { manifest: WorkspaceManifest; patch: string | null } {
  const present = !!cwd && importReadAllowed(cwd, allowed) && isDir(cwd);
  const root = present ? repositoryRoot(cwd, allowed) : null;
  let gitState: WorkspaceManifest["git"] = null;
  let tree: string[] = [];
  let patch: string | null = null;
  if (root && importReadAllowed(root, allowed)) {
    const dirty = (git(root, "status", "--porcelain=v1", "--untracked-files=normal") ?? "").split("\n").filter(Boolean).map((line) => line.slice(3));
    const ahead = git(root, "rev-list", "--count", "@{upstream}..HEAD");
    const remote = git(root, "remote", "get-url", "origin");
    const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD")?.trim() || null;
    gitState = {
      remote: remote ? remoteWithoutCredentials(remote) : null,
      branch: branch === "HEAD" ? null : branch,
      commit: git(root, "rev-parse", "HEAD")?.trim() || null,
      dirty: dirty.slice(0, 500),
      ahead: ahead === null ? null : Number(ahead.trim()) || 0,
    };
    tree = (git(cwd, "-c", "core.quotePath=false", "ls-files") ?? "").split("\n").filter(Boolean);
    if (dirty.length) {
      const changed = (git(cwd, "diff", "HEAD", "--name-only", "-z", "--relative", "--", ".") ?? "").split("\0").filter(Boolean);
      const paths = changed.filter(path => {
        const absolute = resolve(cwd, path);
        return importPathAllowed(absolute) && importReadAllowed(absolute, allowed)
          && (!existsSync(absolute) || importPathAllowed(realpathSync(absolute)));
      });
      if (paths.length) patch = git(cwd, "diff", "HEAD", "--no-color", "--no-ext-diff", "--no-textconv", "--relative", "--", ...paths) || null;
    }
  }
  return {
    manifest: {
      format: "agentsky.import-workspace", format_version: 1, harness, title: title?.trim().slice(0, 120) || null,
      cwd: cwd ? cwd.replace(home, "~") : null,
      project: cwd ? basename(root ?? cwd) : null,
      git: gitState,
      tree: tree.slice(0, MAX_TREE), tree_truncated: tree.length > MAX_TREE,
      skills: [...skills.found.map((skill) => ({ name: skill.name, found: true })), ...skills.missing.map((name) => ({ name, found: false }))],
      mcp_servers: mcpServers(harness, cwd, home, allowed),
    },
    patch,
  };
}

/** Every regular file of a skill, as `skills/<name>/<path>` resource names, skipping dependency and VCS folders. */
export function skillFiles(skill: LoadedSkill, allowed?: ImportPathAllowed): { path: string; name: string }[] {
  const out: { path: string; name: string }[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 8 || out.length > 400 || !importReadAllowed(dir, allowed)) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "__pycache__" || entry.name === ".venv") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, depth + 1);
      else if (entry.isFile() && importReadAllowed(path, allowed)) out.push({ path, name: `skills/${skill.name}/${relative(skill.dir, path).split(sep).join("/")}` });
    }
  };
  if (existsSync(skill.dir)) walk(skill.dir, 0);
  return out;
}

/** Codex's own name for a thread, from `session_index.jsonl` beside its sessions (the newest entry wins). */
export function codexThreadName(sessionId: string, home = homedir()): string | null {
  let name: string | null = null;
  try {
    for (const line of readFileSync(join(process.env.CODEX_HOME ?? join(home, ".codex"), "session_index.jsonl"), "utf8").split("\n")) {
      if (!line.includes(sessionId)) continue;
      try {
        const entry = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
        if (entry.id === sessionId && typeof entry.thread_name === "string" && entry.thread_name.trim()) name = entry.thread_name.trim();
      } catch { /* a torn line */ }
    }
  } catch { /* no index */ }
  return name;
}

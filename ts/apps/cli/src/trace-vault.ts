// sky trace record — record every local Claude Code session with its
// environment into the owner's vault, in the segment layout agent pods write,
// so the same exporter turns a local session into task environments. Nothing
// here uploads: the vault is plain files on this machine.
import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync,
  writeFileSync, appendFileSync, lstatSync, readlinkSync,
} from "node:fs";
import { homedir, platform, release } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { configPath } from "./config.js";

/** How long the prompt hook holds a turn while the tree it starts from is read. */
export const TURN_START_HOLD_MS = 2_000;
/** Free space a stored file must leave on the vault's disk. */
export const DISK_FLOOR_BYTES = 1024 ** 3;
/** Files up to this size are scrubbed of known secret values as they are stored. */
const SCRUB_MAX_BYTES = 64 * 1024 * 1024;
const TRANSCRIPT_SETTLE_MS = 300;
const TRANSCRIPT_SETTLE_MAX_MS = 1_500;
const LOCK_STALE_MS = 10 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 10_000;
const HARNESS = "claude-code";
const AGENT_TYPE = "claude_code";

/** The four boundaries a segment is sealed at, named as pods name them. */
export type SealReason = "boot" | "turn_start" | "turn_end" | "shutdown";

/** What `sky trace record --enable` saves for the hook. */
export type VaultConfig = { enabled: boolean; vault?: string; settings?: string; enabled_at?: string; max_bytes?: number };

/** The fields of a Claude Code hook payload the recorder reads. */
export type RecordHookInput = {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  prompt?: string;
  source?: string;
  reason?: string;
};

type SessionState = {
  epoch?: string;
  epochs: string[];
  next_sequence: number;
  opened_at?: string;
  partial?: boolean;
  native_offsets: Record<string, number>;
  call_names: Record<string, string>;
};

type SealJob = {
  reason: SealReason;
  epoch: string;
  sequence: string;
  opened_at: string;
  cut_at: string;
  session_id: string;
  transcript_path?: string;
  cwd?: string;
  started_mid_session?: boolean;
  hook_source?: string;
  end_reason?: string;
};

type TreeEntry = {
  path: string; size?: number; mode?: number; sha256?: string; link?: string;
  withheld?: true; scrubbed?: true; changed_while_read?: true; not_stored?: "disk_floor" | "unreadable";
};

const now = () => new Date().toISOString();

/** Where the recorder's settings live. */
export function vaultConfigPath(): string {
  return join(dirname(configPath()), "trace-vault.json");
}

export function loadVaultConfig(): VaultConfig {
  try {
    return JSON.parse(readFileSync(vaultConfigPath(), "utf8")) as VaultConfig;
  } catch {
    return { enabled: false };
  }
}

export function saveVaultConfig(config: VaultConfig): void {
  mkdirSync(dirname(vaultConfigPath()), { recursive: true, mode: 0o700 });
  writeFileSync(vaultConfigPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

/** The vault folder: `TRACE_VAULT_DIR`, then the saved choice, then `~/.trace-vault`. */
export function vaultDir(config: VaultConfig = loadVaultConfig()): string {
  return resolve(process.env.TRACE_VAULT_DIR ?? config.vault ?? join(homedir(), ".trace-vault"));
}

/** The folder one session's epochs and segments live in. */
export function sessionDir(vault: string, sessionId: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) throw new Error(`unusable session id ${JSON.stringify(sessionId)}`);
  return join(vault, "sessions", HARNESS, sessionId);
}

/** The Claude Code hooks block that runs the recorder at each boundary. */
export function recordHooksConfig(command = "sky trace record hook"): Record<string, unknown> {
  const entry = (timeout: number) => [{ hooks: [{ type: "command", command, timeout }] }];
  return { SessionStart: entry(10), UserPromptSubmit: entry(10), Stop: entry(10), SessionEnd: entry(10) };
}

const reasonFor: Record<string, SealReason> = { SessionStart: "boot", UserPromptSubmit: "turn_start", Stop: "turn_end", SessionEnd: "shutdown" };

function stateDir(session: string): string {
  return join(session, ".state");
}

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameSync(tmp, path);
}

function readState(session: string): SessionState {
  return readJson<SessionState>(join(stateDir(session), "state.json"), { epochs: [], next_sequence: 0, native_offsets: {}, call_names: {} });
}

function writeState(session: string, state: SessionState): void {
  writeJson(join(stateDir(session), "state.json"), state);
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function tryLock(path: string): boolean {
  try {
    mkdirSync(path);
    return true;
  } catch {
    try {
      if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // Another process took or released it meanwhile.
    }
    return false;
  }
}

function withLock<T>(path: string, waitMs: number, fn: () => T): T {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + waitMs;
  while (!tryLock(path)) {
    if (Date.now() > deadline) throw new Error(`${path} is busy`);
    sleepSync(20);
  }
  try {
    return fn();
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
}

function newEpoch(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

function inboundRecord(prompt: string, at: string): Record<string, unknown> {
  const id = randomBytes(16).toString("hex");
  return {
    t: at, id,
    message: { id, role: "user", created_at: at, parts: [{ type: "text", index: 0, text: prompt }], content: [], system: [], metadata: {} },
  };
}

/**
 * Cut the open segment of a session at one hook boundary. The boundary is
 * exact: what the hook carries after the cut (a new prompt) lands in the next
 * segment. Trees, events and the environment are filled in afterwards by
 * {@link sealPending}. Returns the job, or null for an event the recorder
 * does not seal at.
 */
export function cutSegment(input: RecordHookInput, vault: string, at = now()): SealJob | null {
  const reason = reasonFor[input.hook_event_name ?? ""];
  if (!reason || !input.session_id) return null;
  const session = sessionDir(vault, input.session_id);
  return withLock(join(stateDir(session), "cut.lock"), 3_000, () => {
    const state = readState(session);
    let startedMid = false;
    if (reason === "boot" || !state.epoch) {
      startedMid = reason !== "boot";
      state.epoch = newEpoch();
      state.epochs.push(state.epoch);
      state.next_sequence = 0;
      state.opened_at = at;
    }
    const sequence = String(state.next_sequence++).padStart(6, "0");
    const pending = join(session, state.epoch, `.pending-${sequence}`);
    mkdirSync(pending, { recursive: true, mode: 0o700 });
    const open = join(stateDir(session), "open");
    for (const name of existsSync(open) ? readdirSync(open) : []) renameSync(join(open, name), join(pending, name));
    const job: SealJob = {
      reason, epoch: state.epoch, sequence, opened_at: state.opened_at ?? at, cut_at: at, session_id: input.session_id!,
      ...(input.transcript_path ? { transcript_path: input.transcript_path } : {}),
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(startedMid ? { started_mid_session: true } : {}),
      ...(input.source ? { hook_source: input.source } : {}),
      ...(input.reason ? { end_reason: input.reason } : {}),
    };
    writeJson(join(pending, "job.json"), job);
    state.opened_at = at;
    if (reason === "turn_start" && input.prompt !== undefined) {
      mkdirSync(open, { recursive: true, mode: 0o700 });
      appendFileSync(join(open, "inbound.jsonl"), `${JSON.stringify(inboundRecord(input.prompt, at))}\n`, { mode: 0o600 });
    }
    writeState(session, state);
    return job;
  });
}

/** Note a hook failure so every later segment of the session says its environment is partial. */
export function markPartial(vault: string, sessionId: string | undefined, error: unknown): void {
  try {
    if (!sessionId) return;
    const session = sessionDir(vault, sessionId);
    appendFileSync(join(vault, "failures.jsonl"), `${JSON.stringify({ t: now(), session_id: sessionId, error: String(error instanceof Error ? error.message : error) })}\n`);
    withLock(join(stateDir(session), "cut.lock"), 3_000, () => {
      const state = readState(session);
      state.partial = true;
      writeState(session, state);
    });
  } catch {
    // The recorder never interferes with the agent it watches.
  }
}

function sealedPath(session: string, job: Pick<SealJob, "epoch" | "sequence">): string {
  return join(session, job.epoch, job.sequence);
}

/** Start the sealer for a session in the background and, for a turn start, wait (bounded) until that segment is sealed. */
export function startSealer(session: string, job: SealJob, argv: string[], holdMs = TURN_START_HOLD_MS): boolean {
  const child = spawn(argv[0]!, [...argv.slice(1), session], { detached: true, stdio: "ignore" });
  child.unref();
  if (job.reason !== "turn_start") return true;
  const deadline = Date.now() + holdMs;
  while (Date.now() < deadline) {
    if (existsSync(join(sealedPath(session, job), "manifest.json"))) return true;
    sleepSync(25);
  }
  return false;
}

function pendingJobs(session: string, state: SessionState): Array<{ dir: string; job: SealJob }> {
  return state.epochs.flatMap((epoch) => {
    const folder = join(session, epoch);
    if (!existsSync(folder)) return [];
    return readdirSync(folder).filter((name) => name.startsWith(".pending-")).sort().flatMap((name) => {
      const job = readJson<SealJob | null>(join(folder, name, "job.json"), null);
      return job ? [{ dir: join(folder, name), job }] : [];
    });
  });
}

/**
 * Seal every cut segment of a session, oldest first, under the session's
 * sealer lock so segments seal in the order they were cut. Returns how many
 * were sealed.
 */
export async function sealPending(session: string, options: { claudeHome?: string; maxBytes?: number } = {}): Promise<number> {
  const lock = join(stateDir(session), "seal.lock");
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + LOCK_STALE_MS;
  while (!tryLock(lock)) {
    if (Date.now() > deadline) throw new Error(`${lock} is busy`);
    await new Promise((wake) => setTimeout(wake, 20));
  }
  let sealed = 0;
  try {
    for (;;) {
      const next = pendingJobs(session, readState(session))[0];
      if (!next) {
        if (options.maxBytes) enforceCap(resolve(session, "..", "..", ".."), options.maxBytes);
        return sealed;
      }
      await sealOne(session, next.dir, next.job, options.claudeHome ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
      sealed++;
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function secretValues(environ: NodeJS.ProcessEnv = process.env): Array<[string, string]> {
  return Object.entries(environ)
    .filter((entry): entry is [string, string] => /(TOKEN|SECRET|KEY|PASSWORD|CREDENTIAL)/i.test(entry[0]) && typeof entry[1] === "string" && entry[1].length >= 8)
    .sort((a, b) => b[1].length - a[1].length);
}

/** Replace every known secret value in a text with `[secret:<NAME>]`; returns the text and whether anything changed. */
export function scrubSecrets(text: string, secrets: Array<[string, string]>): { text: string; scrubbed: boolean } {
  let out = text;
  for (const [name, value] of secrets) out = out.split(value).join(`[secret:${name}]`);
  return { text: out, scrubbed: out !== text };
}

const CACHE_DIRS = new Set([".git", ".cache", ".npm", ".bun", ".yarn", ".pnpm-store", "node_modules", ".venv", "__pycache__"]);
const CREDENTIAL_FILE = /(^\.?credentials(\.json)?$|^auth\.json$|^\.netrc$|^\.git-credentials$|^\.pgpass$|^\.npmrc$|^\.pypirc$|^\.env(\..+)?$|^id_[a-z0-9]+$|\.(pem|key|p12|pfx|keystore|jks|kdbx)$|oauth|token)/i;

function sha256File(path: string): string {
  const hash = createHash("sha256");
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) hash.update(buffer.subarray(0, read));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function freeBytes(path: string): number {
  try {
    const fs = statfsSync(path);
    return Number(fs.bavail) * Number(fs.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** The folder whose tree a session's turns are read against: the git top level of its cwd, never the home folder or the root. */
export function workspaceRoot(cwd: string | undefined, home = homedir()): string | null {
  if (!cwd || !existsSync(cwd)) return null;
  const top = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", timeout: COMMAND_TIMEOUT_MS });
  const root = resolve(top.status === 0 && top.stdout.trim() ? top.stdout.trim() : cwd);
  return root === resolve(home) || root === resolve("/") ? null : root;
}

/**
 * The workspace tree at a seal: path, size, mode and sha256 per file, each
 * symlink with its target. A file this session has not stored yet is copied
 * into the segment's `blobs/` (scrubbed of known secret values) while the disk
 * keeps {@link DISK_FLOOR_BYTES} free. Credential-shaped files are listed as
 * withheld, with no hash, and never read. Caches and `.git` are skipped; git
 * state is in `environment.json`.
 */
export function readTree(
  root: string, segment: string, shipped: Record<string, true>, cache: Record<string, [number, number, string]>,
  secrets: Array<[string, string]>, exclude: string[] = [],
): TreeEntry[] {
  const entries: TreeEntry[] = [];
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      if (exclude.some((skip) => path === skip || path.startsWith(`${skip}${sep}`))) continue;
      const rel = relative(root, path).split(sep).join("/");
      let info;
      try {
        info = lstatSync(path);
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) {
        try {
          entries.push({ path: rel, link: readlinkSync(path) });
        } catch {
          // A link that vanished while the tree was read.
        }
        continue;
      }
      if (info.isDirectory()) {
        if (!CACHE_DIRS.has(name)) walk(path);
        continue;
      }
      if (!info.isFile()) continue;
      const mode = info.mode & 0o7777;
      if (CREDENTIAL_FILE.test(name)) {
        entries.push({ path: rel, size: info.size, mode, withheld: true });
        continue;
      }
      const stamp: [number, number] = [info.size, Math.trunc(info.mtimeMs * 1000)];
      let digest: string;
      try {
        const cached = cache[path];
        digest = cached && cached[0] === stamp[0] && cached[1] === stamp[1] ? cached[2] : sha256File(path);
      } catch {
        entries.push({ path: rel, size: info.size, mode, not_stored: "unreadable" });
        continue;
      }
      cache[path] = [...stamp, digest];
      const entry: TreeEntry = { path: rel, size: info.size, mode, sha256: digest };
      if (!shipped[digest]) {
        const stored = storeBlob(path, segment, digest, info.size, secrets);
        if (stored === "disk_floor" || stored === "unreadable") entry.not_stored = stored;
        else {
          if (stored.scrubbed) entry.scrubbed = true;
          if (stored.digest !== digest) {
            entry.sha256 = digest = stored.digest;
            entry.changed_while_read = true;
            delete cache[path];
          }
          shipped[digest] = true;
        }
      }
      entries.push(entry);
    }
  };
  walk(root);
  return entries;
}

function storeBlob(path: string, segment: string, digest: string, size: number, secrets: Array<[string, string]>):
  { digest: string; scrubbed: boolean } | "disk_floor" | "unreadable" {
  const blobs = join(segment, "blobs");
  if (freeBytes(segment) - size < DISK_FLOOR_BYTES) return "disk_floor";
  mkdirSync(blobs, { recursive: true });
  try {
    if (size > SCRUB_MAX_BYTES) {
      copyFileSync(path, join(blobs, digest));
      const read = sha256File(join(blobs, digest));
      if (read !== digest) renameSync(join(blobs, digest), join(blobs, read));
      return { digest: read, scrubbed: false };
    }
    const bytes = readFileSync(path);
    const read = createHash("sha256").update(bytes).digest("hex");
    const clean = secrets.length && !bytes.includes(0) ? scrubSecrets(bytes.toString("utf8"), secrets) : null;
    writeFileSync(join(blobs, read), clean?.scrubbed ? clean.text : bytes);
    return { digest: read, scrubbed: Boolean(clean?.scrubbed) };
  } catch {
    return "unreadable";
  }
}

type CommandResult = { exit: number | null; stdout: string; stderr: string } | { error: string };

function run(argv: string[]): Promise<CommandResult> {
  return new Promise((done) => {
    execFile(argv[0]!, argv.slice(1), { encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") done({ error: `${error.name}: ${error.message}` });
      else done({ exit: error ? (error.code as number) : 0, stdout, stderr: stderr.slice(-2000) });
    });
  });
}

const LOCKFILES = [
  "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock", "uv.lock", "poetry.lock", "Pipfile.lock", "requirements.txt",
  "Cargo.lock", "go.sum", "Gemfile.lock", "composer.lock", "mix.lock", "pubspec.lock", "Package.resolved",
];

/**
 * The machine around a session: environment variable names (never values),
 * OS and toolchain versions, global package lists, the lockfiles in the
 * workspace, and every git repository in it with remotes stripped of
 * credentials. Processes, sockets and other personal state of this machine
 * are not read.
 */
export async function readEnvironment(root: string | null): Promise<Record<string, unknown>> {
  const commands: Record<string, string[]> = {
    uname: ["uname", "-a"],
    node: ["node", "--version"],
    npm: ["npm", "--version"],
    npm_global: ["npm", "ls", "-g", "--depth=0", "--json"],
    python: ["python3", "--version"],
    pip: ["python3", "-m", "pip", "list", "--format=json"],
    git: ["git", "--version"],
    ...(platform() === "darwin" ? { sw_vers: ["sw_vers"], brew: ["brew", "list", "--versions"] } : { os_release: ["cat", "/etc/os-release"], apt: ["dpkg-query", "-W", "-f=${Package}\t${Version}\n"] }),
  };
  const captured: Record<string, unknown> = { env_names: Object.keys(process.env).sort(), platform: platform(), release: release(), arch: process.arch };
  const [results, repositories] = await Promise.all([
    Promise.all(Object.entries(commands).map(async ([name, argv]) => [name, await run(argv)] as const)),
    root ? gitRepositories(root) : Promise.resolve([]),
  ]);
  for (const [name, result] of results) captured[name] = result;
  captured.lockfiles = root ? LOCKFILES.filter((name) => existsSync(join(root, name))) : [];
  captured.git_repositories = repositories;
  return captured;
}

async function gitRepositories(root: string): Promise<Array<Record<string, unknown>>> {
  const found: Array<Promise<Record<string, unknown>>> = [];
  const walk = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    if (names.includes(".git")) found.push(gitState(root, dir));
    if (depth >= 3) return;
    for (const name of names) {
      if (CACHE_DIRS.has(name)) continue;
      try {
        if (lstatSync(join(dir, name)).isDirectory()) walk(join(dir, name), depth + 1);
      } catch {
        // Gone while walking.
      }
    }
  };
  walk(root, 0);
  return Promise.all(found);
}

async function gitState(root: string, dir: string): Promise<Record<string, unknown>> {
  const queries = [["head", ["rev-parse", "HEAD"]], ["branch", ["rev-parse", "--abbrev-ref", "HEAD"]], ["status", ["status", "--porcelain"]], ["remotes", ["remote", "-v"]], ["log", ["log", "--oneline", "-20"]]] as const;
  const answers = await Promise.all(queries.map(([, args]) => run(["git", "-C", dir, ...args])));
  const info: Record<string, unknown> = { path: relative(root, dir).split(sep).join("/") || "." };
  queries.forEach(([key], index) => {
    const out = answers[index]!;
    info[key] = "stdout" in out ? out.stdout.replace(/:\/\/[^/@\s]+@/g, "://[credentials]@") : null;
  });
  return info;
}

const INSTRUCTION_FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".claude/CLAUDE.md", "CLAUDE.local.md"];

function instructionFiles(root: string | null): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of root ? INSTRUCTION_FILES : []) {
    try {
      const path = join(root!, name);
      if (lstatSync(path).isFile()) found[name] = readFileSync(path, "utf8");
    } catch {
      // Not there.
    }
  }
  return found;
}

function waitForSettled(path: string): void {
  const deadline = Date.now() + TRANSCRIPT_SETTLE_MAX_MS;
  let last = -1;
  for (;;) {
    const size = existsSync(path) ? statSync(path).size : 0;
    if (size === last || Date.now() > deadline) return;
    last = size;
    sleepSync(TRANSCRIPT_SETTLE_MS);
  }
}

/** The current session's native files: its transcript and anything Claude Code keeps beside it for this session (subagent transcripts). */
export function nativeFiles(transcript: string | undefined, sessionId: string): string[] {
  if (!transcript || !existsSync(transcript)) return [];
  const files = [transcript];
  const beside = join(dirname(transcript), sessionId);
  const walk = (dir: string) => {
    for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
      const path = join(dir, name);
      try {
        const info = lstatSync(path);
        if (info.isDirectory()) walk(path);
        else if (info.isFile()) files.push(path);
      } catch {
        // Gone while walking.
      }
    }
  };
  walk(beside);
  return files;
}

/**
 * Copy what each native file gained since the last seal into `native/`:
 * appended bytes as `native/<path>@<offset>` up to the last complete line, a
 * file that shrank whole as `native/<path>`. Returns the manifest's `native`
 * list and, per file, the new complete lines for conversion.
 */
export function nativeDelta(files: string[], claudeHome: string, segment: string, offsets: Record<string, number>, secrets: Array<[string, string]>):
  { native: Array<Record<string, unknown>>; lines: Array<{ file: string; text: string }> } {
  const native: Array<Record<string, unknown>> = [];
  const lines: Array<{ file: string; text: string }> = [];
  for (const file of files) {
    const size = statSync(file).size;
    const previous = offsets[file] ?? 0;
    const rewritten = size < previous;
    const start = rewritten ? 0 : previous;
    if (size === start) continue;
    const fd = openSync(file, "r");
    const bytes = Buffer.alloc(size - start);
    try {
      readSync(fd, bytes, 0, bytes.length, start);
    } finally {
      closeSync(fd);
    }
    const end = bytes.lastIndexOf(0x0a) + 1;
    if (end === 0) continue;
    const chunk = bytes.subarray(0, end).toString("utf8");
    const rel = relative(claudeHome, file).startsWith("..") ? basename(file) : relative(claudeHome, file).split(sep).join("/");
    const name = rewritten ? rel : `${rel}@${start}`;
    const target = join(segment, "native", name);
    mkdirSync(dirname(target), { recursive: true });
    const clean = scrubSecrets(chunk, secrets);
    writeFileSync(target, clean.text);
    native.push({ path: rel, file: `native/${name}`, offset: start, bytes: end, ...(rewritten ? { rewritten: true } : {}), ...(clean.scrubbed ? { scrubbed: true } : {}) });
    lines.push({ file, text: chunk });
    offsets[file] = start + end;
  }
  return { native, lines };
}

type ClaudeRow = {
  type?: string; uuid?: string; timestamp?: string; isSidechain?: boolean; version?: string; cwd?: string; gitBranch?: string;
  message?: { id?: string; role?: string; model?: string; content?: unknown };
};

/**
 * Convert Claude Code transcript rows to the `AgentEvent` records pods write:
 * one `message` event per assistant row (text, reasoning and tool calls as
 * parts) and per tool-result row. Plain user prompts are not events; the
 * prompt hook writes them to `inbound.jsonl`. `callNames` carries tool names
 * across segments so a result names the tool that produced it.
 */
export function eventsFromClaudeRows(rows: ClaudeRow[], callNames: Record<string, string>): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const content = row.message?.content;
    if (!Array.isArray(content) || !row.uuid) continue;
    const parts: Array<Record<string, unknown>> = [];
    for (const block of content as Array<Record<string, unknown>>) {
      const index = parts.length;
      if (row.type === "assistant") {
        if (block.type === "text") parts.push({ type: "text", index, text: String(block.text ?? "") });
        else if (block.type === "thinking") parts.push({ type: "reasoning", index, text: String(block.thinking ?? ""), redacted: false });
        else if (block.type === "redacted_thinking") parts.push({ type: "reasoning", index, text: "", redacted: true });
        else if (block.type === "tool_use") {
          const callId = String(block.id ?? "");
          const toolName = String(block.name ?? "");
          callNames[callId] = toolName;
          parts.push({ type: "tool_call", index, call_id: callId, tool_name: toolName, args: (block.input as Record<string, unknown>) ?? {} });
        }
      } else if (row.type === "user" && block.type === "tool_result") {
        const callId = String(block.tool_use_id ?? "");
        parts.push({ type: "tool_result", index, call_id: callId, tool_name: callNames[callId] ?? "", status: block.is_error ? "error" : "ok", result: { content: block.content ?? null } });
      }
    }
    if (!parts.length) continue;
    const at = row.timestamp ?? now();
    events.push({
      id: row.uuid, type: "message", detail: null, created_at: at,
      data: {
        message: {
          id: row.uuid, role: "agent", created_at: at, parts, content: [], system: [],
          metadata: { native_role: row.message?.role ?? row.type, ...(row.message?.model ? { model: row.message.model } : {}), ...(row.message?.id ? { native_message_id: row.message.id } : {}), ...(row.isSidechain ? { sidechain: true } : {}) },
        },
      },
    });
  }
  return events;
}

function parseRows(text: string): ClaudeRow[] {
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as ClaudeRow];
    } catch {
      return [];
    }
  });
}

function scrubSegmentFiles(segment: string, secrets: Array<[string, string]>): void {
  if (!secrets.length) return;
  for (const name of readdirSync(segment)) {
    if (!name.endsWith(".json") && !name.endsWith(".jsonl")) continue;
    const path = join(segment, name);
    const clean = scrubSecrets(readFileSync(path, "utf8"), secrets);
    if (clean.scrubbed) writeFileSync(path, clean.text);
  }
}

async function sealOne(session: string, pending: string, job: SealJob, claudeHome: string): Promise<void> {
  const secrets = secretValues();
  const state = readState(session);
  if (job.transcript_path && job.reason !== "turn_start") waitForSettled(job.transcript_path);
  const root = workspaceRoot(job.cwd);
  const environment = job.reason === "turn_start" ? null : readEnvironment(root);
  const delta = nativeDelta(nativeFiles(job.transcript_path, job.session_id), claudeHome, pending, state.native_offsets, secrets);
  const rows = delta.lines.flatMap((part) => parseRows(part.text));
  const events = eventsFromClaudeRows(rows, state.call_names);
  if (events.length) writeFileSync(join(pending, "events.jsonl"), events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  const model = [...rows].reverse().find((row) => row.message?.model && row.message.model !== "<synthetic>")?.message?.model;
  const version = [...rows].reverse().find((row) => row.version)?.version;
  const shipped = readJson<Record<string, true>>(join(stateDir(session), "blobs-shipped.json"), {});
  const cache = readJson<Record<string, [number, number, string]>>(join(stateDir(session), "tree-cache.json"), {});
  const manifest: Record<string, unknown> = {
    format: "agent-trace-segment", format_version: 1, epoch: job.epoch, opened_at: job.opened_at, sealed_at: job.cut_at, reason: job.reason,
    agent_type: AGENT_TYPE, origin: "local", capture: "exact", conversation_id: null, session_id: job.session_id,
    harness_version: version ?? null, model: model ?? null, cwd: job.cwd ?? null, workspace_root: root,
    workdir_instructions: instructionFiles(root), native: delta.native,
    ...(job.hook_source ? { start: job.hook_source } : {}),
    ...(job.end_reason ? { end_reason: job.end_reason } : {}),
    ...(job.started_mid_session ? { started_mid_session: true } : {}),
  };
  manifest.trees_at = now();
  const vault = resolve(session, "..", "..", "..");
  const workspace = root ? readTree(root, pending, shipped, cache, secrets, [vault, claudeHome]) : [];
  manifest.trees_done_at = now();
  if (!root) manifest.workspace_skipped = job.cwd ? "home_or_root" : "no_cwd";
  if (workspace.some((entry) => entry.not_stored)) manifest.environment = "partial";
  writeFileSync(join(pending, "trees.json"), JSON.stringify({ workspace }));
  writeJson(join(stateDir(session), "blobs-shipped.json"), shipped);
  writeJson(join(stateDir(session), "tree-cache.json"), cache);
  if (environment) writeFileSync(join(pending, "environment.json"), JSON.stringify(await environment));
  withLock(join(stateDir(session), "cut.lock"), 3_000, () => {
    const latest = readState(session);
    latest.native_offsets = state.native_offsets;
    latest.call_names = state.call_names;
    writeState(session, latest);
    if (latest.partial) manifest.environment = "partial";
  });
  rmSync(join(pending, "job.json"), { force: true });
  writeFileSync(join(pending, "manifest.json"), JSON.stringify(manifest));
  scrubSegmentFiles(pending, secrets);
  renameSync(pending, sealedPath(session, job));
}

/** A byte count for people: `512 B`, `3.4 KiB`, `12.0 MiB`, `20.0 GiB`. */
export function formatBytes(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit ? `${value.toFixed(1)} ${units[unit]}` : `${value} B`;
}

/** Parse a size such as `20G`, `500M` or `1048576` into bytes; a size that does not parse is an error. */
export function parseSize(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*([kmgt]?)i?b?$/i.exec(value.trim());
  if (!match) throw new Error(`unreadable size ${JSON.stringify(value)} (use e.g. 500M or 20G)`);
  const power = " kmgt".indexOf((match[2] || " ").toLowerCase());
  const bytes = Math.floor(Number(match[1]) * 1024 ** power);
  if (bytes < 1) throw new Error("a vault cap must be at least one byte");
  return bytes;
}

function treeBytes(path: string): number {
  try {
    const info = lstatSync(path);
    return info.isDirectory() ? readdirSync(path).reduce((sum, name) => sum + treeBytes(join(path, name)), 0) : info.size;
  } catch {
    return 0;
  }
}

/**
 * Keep the vault under `maxBytes` by deleting stored file contents
 * (`blobs/`), oldest sealed segment first, across every session. Transcripts,
 * manifests, events, trees and native deltas are never deleted, so a session
 * stays readable and its trees still name every file. Each eviction is added
 * to the segment manifest's `evicted_blobs` and appended to
 * `<vault>/evictions.jsonl`. Returns the bytes freed.
 */
export function enforceCap(vault: string, maxBytes: number): number {
  let excess = treeBytes(vault) - maxBytes;
  if (excess <= 0) return 0;
  const root = join(vault, "sessions", HARNESS);
  const segments: Array<{ dir: string; sealed: string }> = [];
  for (const id of existsSync(root) ? readdirSync(root) : []) {
    for (const epoch of readdirSync(join(root, id)).filter((name) => !name.startsWith("."))) {
      for (const seq of readdirSync(join(root, id, epoch)).filter((name) => /^\d{6}$/.test(name))) {
        const dir = join(root, id, epoch, seq);
        const manifest = readJson<{ sealed_at?: string } | null>(join(dir, "manifest.json"), null);
        if (manifest && existsSync(join(dir, "blobs"))) segments.push({ dir, sealed: manifest.sealed_at ?? "" });
      }
    }
  }
  segments.sort((a, b) => a.sealed.localeCompare(b.sealed));
  let freed = 0;
  for (const { dir } of segments) {
    if (excess <= 0) break;
    const evicted: string[] = [];
    for (const blob of readdirSync(join(dir, "blobs")).sort()) {
      if (excess <= 0) break;
      const size = treeBytes(join(dir, "blobs", blob));
      rmSync(join(dir, "blobs", blob), { force: true });
      evicted.push(blob);
      excess -= size;
      freed += size;
    }
    if (!evicted.length) continue;
    const manifest = readJson<Record<string, unknown>>(join(dir, "manifest.json"), {});
    manifest.evicted_blobs = [...((manifest.evicted_blobs as string[] | undefined) ?? []), ...evicted];
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    appendFileSync(join(vault, "evictions.jsonl"), `${JSON.stringify({ t: now(), segment: relative(vault, dir), blobs: evicted })}\n`);
  }
  return freed;
}

/** What the vault holds: sessions, segments, turns recorded, and hook failures. */
export function vaultStatus(vault: string): { sessions: number; segments: number; turns: number; partial: number; failures: number; last_sealed_at: string | null; bytes: number } {
  const root = join(vault, "sessions", HARNESS);
  let segments = 0;
  let turns = 0;
  let partial = 0;
  let last: string | null = null;
  let bytes = 0;
  const sessions = existsSync(root) ? readdirSync(root) : [];
  const size = (path: string): number => {
    const info = lstatSync(path);
    return info.isDirectory() ? readdirSync(path).reduce((sum, name) => sum + size(join(path, name)), 0) : info.size;
  };
  for (const id of sessions) {
    const session = join(root, id);
    let sessionPartial = false;
    for (const epoch of readdirSync(session).filter((name) => !name.startsWith("."))) {
      for (const seq of readdirSync(join(session, epoch)).filter((name) => /^\d{6}$/.test(name))) {
        const manifest = readJson<Record<string, unknown> | null>(join(session, epoch, seq, "manifest.json"), null);
        if (!manifest) continue;
        segments++;
        if (existsSync(join(session, epoch, seq, "inbound.jsonl"))) turns++;
        if (manifest.environment === "partial") sessionPartial = true;
        if (typeof manifest.sealed_at === "string" && (!last || manifest.sealed_at > last)) last = manifest.sealed_at;
      }
    }
    if (sessionPartial) partial++;
    bytes += size(session);
  }
  const failuresFile = join(vault, "failures.jsonl");
  const failures = existsSync(failuresFile) ? readFileSync(failuresFile, "utf8").split("\n").filter(Boolean).length : 0;
  return { sessions: sessions.length, segments, turns, partial, failures, last_sealed_at: last, bytes };
}

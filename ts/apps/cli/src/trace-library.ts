// sky trace sync — upload this machine's local agent sessions into the
// matching workspace's trace library, redacted here first.
//
// Claude Code and Codex are read here. Every other agent, and cloud exports
// such as claude.ai or ChatGPT, comes from the vendored trace collector
// (vendor/trace-collect), whose own upload format and keys are used unchanged.
//
// Only the agents' own folders are read. Each session is routed to a
// workspace by the folder it ran in; a session no rule matches stays here.
// Unchanged files are skipped by (size, mtime), and unchanged content by its
// sha256, so a sweep that finds nothing new costs a directory walk.

import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";
import { publicRemote, redactTraceText, SessionSourceCollector, type SessionSourceMeta } from "@agent/spec";
import { apiBase, apiToken } from "./config.js";
import { ApiError } from "./api.js";
import { canonicalSourceApiBase, captureTraceSource, SOURCE_CAPTURE_VERSION, type SourceSnapshot } from "./trace-source.js";
import { uploadLargeFile } from "./resumable-upload.js";
import { gitRemoteAt, TraceReferences, type TraceObject } from "./trace-references.js";
import { beginPendingSource, completePendingCapture, IncompleteSourceCaptureError, listPendingSources, recoverPendingSource, removePendingSource, savePendingSource, writePrivateJson, type PendingSource } from "./trace-pending.js";
import { USER_AGENT } from "./version.js";
import { saveTraceSession, sessionHarness, type TraceSessionBody } from "./trace-session.js";

export type LibraryHarness = "claude_code" | "codex";

/** A session in the trace collector's trace/v1 format. */
export type CollectorTrace = {
  harness: string;
  session_id: string;
  native_session_id?: string;
  source_files?: string[];
  source_gaps?: string[];
  cwd?: string;
  stats: { user_turns: number; tool_calls: number };
};

/** One local session: its transcript files and the signature that says whether they changed. */
export type LocalSession = {
  /** The library's harness key: `claude_code`, `codex`, or a collector agent such as `cursor-chat`. */
  harness: string;
  sessionId: string;
  files: string[];
  signature: string;
  /** Set for a session read by the trace collector rather than by sky's own parsers. */
  trace?: CollectorTrace;
};

export type LibraryMessage = { role: "user" | "assistant" | "tool"; at?: string; text: string };

/** What one local session becomes before upload. */
export type ParsedSession = {
  harness: LibraryHarness;
  sessionId: string;
  cwd?: string;
  gitBranch?: string;
  gitCommit?: string;
  gitRemote?: string;
  /** The model that answered most. */
  model?: string;
  /** Every model that answered, most-used first. */
  models?: string[];
  harnessVersion?: string;
  client?: string;
  modelProvider?: string;
  effort?: string;
  usage?: SessionSourceMeta["usage"];
  /** Pull requests and Gmail messages the session's records name. */
  workObjects?: TraceObject[];
  startedAt?: string;
  endedAt?: string;
  title?: string;
  userTurns: number;
  toolCalls: number;
  partial: boolean;
  messages: LibraryMessage[];
  /** For each message, whether it is part of the conversation as the person had it: the main transcript's own
   *  prompts and replies, not a subagent's or one the harness wrote in the person's place. */
  conversation: boolean[];
};

/** A routing rule: a session whose folder path contains `match` goes to `workspace`. */
export type RouteRule = { match: string; workspace: string };

/** The device's trace sync settings, kept beside the CLI config. */
export type SyncConfig = {
  enabled: boolean;
  enabledAt?: string;
  rules: RouteRule[];
  /** Where a session no rule matches goes; unset keeps it on this machine. */
  fallback?: string;
  device?: string;
  /** False keeps uploads in the trace library only, making no session of them: the Mac app's own uploader, whose
   *  app writes the conversation's session itself. */
  sessions?: boolean;
};

type FileState = { captureVersion?: number; signature: string; workspace: string | null; sha256?: string; status: string; at: string };
type SyncState = { sessions: Record<string, FileState>; lastFullAt?: string };

// These limits apply only to the searchable preview. Every source record is
// retained separately by captureTraceSource before this preview is uploaded.
const MESSAGE_MAX_BYTES = 8 * 1024;
const TOOL_MAX_BYTES = 2 * 1024;
const MESSAGES_MAX = 20_000;
const BODY_MAX_BYTES = 7 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 4;
const FULL_SWEEP_MS = 7 * 24 * 60 * 60 * 1000;
const RETRIES = 3;
const RATE_LIMIT_RETRIES = 30;
const HARNESS_PREAMBLES = ["<environment_context>", "<user_instructions>", "<permissions instructions>", "# AGENTS.md instructions", "<INSTRUCTIONS>", "<external_codex_apps_open_page>"];
const titleOf = (text: string) => (/^\s*</.test(text) ? undefined : text.trim().slice(0, 120) || undefined);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const backoffMs = (attempt: number) => Math.min(30_000, 1_000 * 2 ** attempt);

function skyDir(): string {
  return process.env.SKY_CONFIG_DIR ?? join(homedir(), ".config", "sky");
}

/** Where this device's sync settings live. */
export function syncConfigPath(): string {
  return join(skyDir(), "trace-sync.json");
}

function statePath(): string {
  return join(skyDir(), "trace-sync-state.json");
}

function readJson<T>(path: string, fallback: T): T {
  try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return fallback; }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export function loadSyncConfig(): SyncConfig {
  return readJson<SyncConfig>(syncConfigPath(), { enabled: false, rules: [] });
}

export function saveSyncConfig(config: SyncConfig): void {
  writeJson(syncConfigPath(), config);
}

function claudeRoot(): string {
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
}

function codexRoot(): string {
  return process.env.CODEX_HOME ?? join(homedir(), ".codex");
}

type LibraryBody = { sha256: string } & Record<string, unknown>;

type TraceCollector = {
  STORE: string;
  collect(): Promise<{ id: string; error?: string }[]>;
  importFile(input: string): Promise<{ id?: string; name?: string; total?: number; written?: number; error?: string }>;
  loadSources(): Promise<{ id: string }[]>;
  describeSources(): Promise<{ id: string; name: string; kind: string; found: string[] }[]>;
  sessions(options: { harness: string[]; children: boolean }): AsyncGenerator<{ file: string; trace: CollectorTrace; id: string }>;
  scrubberFor(): { scrub<T>(value: T): T };
};

type AgentskySink = { toLibrary(trace: CollectorTrace, device: string): LibraryBody };

const SKY_PARSED = new Set(["claude-code", "codex"]);
const COLLECTOR_HARNESS: Record<string, string> = { "claude-code": "claude_code", codex: "codex" };

let collectorModules: Promise<{ collector: TraceCollector; sink: AgentskySink }> | undefined;

async function traceCollector(): Promise<{ collector: TraceCollector; sink: AgentskySink }> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "vendor", "trace-collect");
  collectorModules ??= Promise.all([
    import(pathToFileURL(join(dir, "collect.mjs")).href) as Promise<TraceCollector>,
    import(pathToFileURL(join(dir, "sinks", "agentsky.mjs")).href) as Promise<AgentskySink>,
  ]).then(([collector, sink]) => ({ collector, sink }));
  return collectorModules;
}

/** The library key the collector's AgentSky sink uploads a session under. */
export function collectorHarness(harness: string): string {
  return COLLECTOR_HARNESS[harness] ?? harness.replace(/[^a-z0-9_-]/g, "_").slice(0, 40);
}

/** The folders sync reads, for telling the person before they turn it on. */
export async function sourceFolders(): Promise<string[]> {
  const { collector } = await traceCollector();
  const others = (await collector.describeSources()).filter((source) => !SKY_PARSED.has(source.id)).flatMap((source) => source.found);
  return [claudeRoot(), join(codexRoot(), "sessions"), join(codexRoot(), "archived_sessions"), ...others, collector.STORE];
}

/** Every agent sync uploads, and whether it is on this machine (a cloud export never is). */
export async function supportedAgents(): Promise<{ id: string; name: string; kind: string; found: boolean }[]> {
  const { collector } = await traceCollector();
  return (await collector.describeSources()).map(({ id, name, kind, found }) => ({ id, name, kind, found: found.length > 0 }));
}

/** Convert a downloaded cloud export (claude.ai, ChatGPT, …) so the next sync uploads its sessions. */
export async function importExport(input: string): Promise<{ agent: string; sessions: number }> {
  const { collector } = await traceCollector();
  const result = await collector.importFile(input);
  if (result.error) throw new Error(result.error);
  return { agent: result.name ?? result.id ?? "export", sessions: result.total ?? 0 };
}

function signatureOf(files: string[]): string | null {
  const parts: string[] = [];
  for (const file of files) {
    try {
      const stat = statSync(file);
      parts.push(`${file}:${stat.size}:${Math.floor(stat.mtimeMs)}`);
    } catch { return null; }
  }
  return parts.join("|");
}

function claudeSessions(): LocalSession[] {
  const root = claudeRoot();
  const found: LocalSession[] = [];
  let projects: string[];
  try { projects = readdirSync(root); } catch { return found; }
  for (const project of projects) {
    const dir = join(root, project);
    let entries: string[];
    try { entries = readdirSync(dir); } catch { continue; }
    for (const entry of entries) {
      if (!entry.endsWith(".jsonl")) continue;
      const sessionId = entry.slice(0, -".jsonl".length);
      const files = [join(dir, entry)];
      const subagents = join(dir, sessionId, "subagents");
      try {
        files.push(...readdirSync(subagents).filter((name) => name.endsWith(".jsonl")).sort().map((name) => join(subagents, name)));
      } catch { /* no subagents */ }
      const signature = signatureOf(files);
      if (signature) found.push({ harness: "claude_code", sessionId, files, signature });
    }
  }
  return found;
}

async function* readLines(file: string): AsyncGenerator<string> {
  const raw = createReadStream(file);
  const input = file.endsWith(".gz") ? raw.pipe(createGunzip()) : raw;
  const reader = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of reader) yield line;
  } finally {
    reader.close();
    raw.destroy();
  }
}

async function firstLine(file: string): Promise<string> {
  for await (const line of readLines(file)) return line.length > 1024 * 1024 ? "" : line;
  return "";
}

function codexIdCachePath(): string {
  return join(skyDir(), "trace-sync-codex-ids.json");
}

async function codexSessions(): Promise<LocalSession[]> {
  const byId = new Map<string, LocalSession & { mtime: number }>();
  const cached = readJson<Record<string, { signature: string; id: string }>>(codexIdCachePath(), {});
  const seen: Record<string, { signature: string; id: string }> = {};
  const walk = async (dir: string) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!entry.name.startsWith("rollout-") || !/\.jsonl(\.gz)?$/.test(entry.name)) continue;
      const signature = signatureOf([full]);
      if (!signature) continue;
      let id = cached[full]?.signature === signature ? cached[full]!.id : undefined;
      if (!id) {
        try {
          const meta = JSON.parse(await firstLine(full));
          if (meta?.type === "session_meta" && typeof meta.payload?.id === "string") id = meta.payload.id;
        } catch { continue; }
      }
      if (!id) continue;
      seen[full] = { signature, id };
      const mtime = statSync(full).mtimeMs;
      const known = byId.get(id);
      if (!known || mtime > known.mtime) byId.set(id, { harness: "codex", sessionId: id, files: [full], signature, mtime });
    }
  };
  await walk(join(codexRoot(), "sessions"));
  await walk(join(codexRoot(), "archived_sessions"));
  try { writeJson(codexIdCachePath(), seen); } catch { /* the cache is an optimisation */ }
  return [...byId.values()].map(({ mtime: _mtime, ...session }) => session);
}

function claudeSessionAt(path: string): LocalSession | null {
  const root = claudeRoot();
  if (!path.startsWith(`${root}${sep}`) || !path.endsWith(".jsonl") || basename(dirname(dirname(path))) !== basename(root)) return null;
  const sessionId = basename(path, ".jsonl");
  const files = [path];
  const subagents = join(dirname(path), sessionId, "subagents");
  try {
    files.push(...readdirSync(subagents).filter((name) => name.endsWith(".jsonl")).sort().map((name) => join(subagents, name)));
  } catch { /* no subagents */ }
  const signature = signatureOf(files);
  return signature ? { harness: "claude_code", sessionId, files, signature } : null;
}

async function collectorSessions(): Promise<LocalSession[]> {
  const { collector } = await traceCollector();
  const report = await collector.collect();
  const failed = report.filter((entry: { error?: string }) => entry.error);
  if (failed.length) throw new Error(failed.map((entry: { id?: string; error?: string }) => `${entry.id}: ${entry.error}`).join("; "));
  const harness = (await collector.loadSources()).map((source) => source.id).filter((id) => !SKY_PARSED.has(id));
  const found = new Map<string, LocalSession>();
  for await (const { file, trace, id } of collector.sessions({ harness, children: true })) {
    const signature = signatureOf([file]);
    if (!signature) continue;
    const session = { harness: collectorHarness(trace.harness), sessionId: String(id).slice(0, 200), files: [file], signature, trace };
    found.set(`${session.harness}:${session.sessionId}`, session);
  }
  return [...found.values()];
}

/** Every local session sync can see. A collector failure is reported and leaves Claude Code and Codex syncing. */
export async function discoverSessions(onCollectorError?: (error: Error) => void): Promise<LocalSession[]> {
  let others: LocalSession[] = [];
  try {
    others = await collectorSessions();
  } catch (error) {
    if (!onCollectorError) throw error;
    onCollectorError(error as Error);
  }
  return [...claudeSessions(), ...(await codexSessions()), ...others];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length ? value : undefined;
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => str(asRecord(part)?.text) ?? "").filter(Boolean).join("\n");
  return "";
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value); } catch { return ""; }
}

class Collector {
  readonly messages: LibraryMessage[] = [];
  readonly conversation: boolean[] = [];
  partial = false;
  bytes = 0;
  push(role: LibraryMessage["role"], text: string, at?: string, inConversation = true): void {
    const trimmed = text.replace(/\u0000/g, "").trim();
    if (!trimmed) return;
    if (this.messages.length >= MESSAGES_MAX) { this.partial = true; return; }
    const safe = redactTraceText(trimmed, role === "tool" ? TOOL_MAX_BYTES : MESSAGE_MAX_BYTES);
    if (safe.truncated) this.partial = true;
    this.bytes += Buffer.byteLength(safe.text) + 80;
    this.messages.push({ role, text: safe.text, ...(at ? { at } : {}) });
    this.conversation.push(inConversation);
  }
}

function isoOrUndefined(value: unknown): string | undefined {
  const text = str(value);
  if (!text) return undefined;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

/** A collector session as the collector's AgentSky sink uploads it: scrubbed by its scrubber, then its body and digest. */
export async function collectorBody(trace: CollectorTrace, device: string, scrubber?: { scrub<T>(value: T): T }): Promise<LibraryBody> {
  const { collector, sink } = await traceCollector();
  const scrubbed = (scrubber ?? collector.scrubberFor()).scrub(trace);
  return sink.toLibrary({ ...scrubbed, cwd: trace.cwd, stats: trace.stats }, device);
}

/** Read a Claude Code session (its main transcript, then its subagents) into messages. */
export async function parseClaudeSession(session: LocalSession): Promise<ParsedSession> {
  const out: ParsedSession = { harness: "claude_code", sessionId: session.sessionId, userTurns: 0, toolCalls: 0, partial: false, messages: [], conversation: [] };
  const collector = new Collector();
  const source = new SessionSourceCollector();
  const references = new TraceReferences();
  for (const [index, file] of session.files.entries()) {
    for await (const line of readLines(file)) {
      if (!line.trim()) continue;
      references.scan(line);
      let record: Record<string, unknown> | null;
      try { record = asRecord(JSON.parse(line)); } catch { out.partial = true; continue; }
      if (!record) continue;
      source.push(index === 0 ? record : { ...record, isSidechain: true });
      const at = isoOrUndefined(record.timestamp);
      if (index === 0) {
        out.cwd ??= str(record.cwd);
        out.gitBranch ??= str(record.gitBranch);
        if (at) { out.startedAt ??= at; out.endedAt = at; }
      }
      const message = asRecord(record.message);
      if (!message || record.isMeta === true) continue;
      const own = index === 0 && record.isSidechain !== true && record.parent_tool_use_id == null;
      if (record.type === "user") {
        const spoken = own && asRecord(record.origin)?.kind !== "task-notification" && record.promptSource !== "system" && typeof record.wakeupSource !== "string";
        const content = message.content;
        if (typeof content === "string") {
          collector.push("user", content, at, spoken);
          if (index === 0) out.userTurns += 1;
          if (index === 0) out.title ??= titleOf(content);
          continue;
        }
        if (!Array.isArray(content)) continue;
        let typed = false;
        for (const part of content.map(asRecord)) {
          if (part?.type === "text" && str(part.text)) {
            collector.push("user", part.text as string, at, spoken);
            typed = true;
            if (index === 0) out.title ??= titleOf(part.text as string);
          } else if (part?.type === "tool_result") {
            collector.push("tool", toolResultText(part.content), at);
          }
        }
        if (typed && index === 0) out.userTurns += 1;
      } else if (record.type === "assistant") {
        const content = Array.isArray(message.content) ? message.content.map(asRecord) : [];
        for (const part of content) {
          if (part?.type === "text") collector.push("assistant", str(part.text) ?? "", at, own);
          else if (part?.type === "tool_use") {
            out.toolCalls += 1;
            collector.push("tool", `${str(part.name) ?? "tool"} ${stringify(part.input)}`, at);
          }
        }
      }
    }
  }
  return withWorkLinks(finish(withSource(out, source.result()), collector), references);
}

/** Read a Codex rollout into messages. */
export async function parseCodexSession(session: LocalSession): Promise<ParsedSession> {
  const out: ParsedSession = { harness: "codex", sessionId: session.sessionId, userTurns: 0, toolCalls: 0, partial: false, messages: [], conversation: [] };
  const collector = new Collector();
  const source = new SessionSourceCollector();
  const references = new TraceReferences();
  for await (const line of readLines(session.files[0]!)) {
    if (!line.trim()) continue;
    references.scan(line);
    let record: Record<string, unknown> | null;
    try { record = asRecord(JSON.parse(line)); } catch { out.partial = true; continue; }
    source.push(record);
    const payload = asRecord(record?.payload);
    if (!record || !payload) continue;
    const at = isoOrUndefined(record.timestamp);
    if (at) { out.startedAt ??= at; out.endedAt = at; }
    if (record.type === "session_meta") {
      out.cwd ??= str(payload.cwd);
    } else if (record.type === "turn_context") {
      out.cwd ??= str(payload.cwd);
    } else if (record.type === "response_item") {
      if (payload.type === "message") {
        const role = payload.role === "user" ? "user" : payload.role === "assistant" ? "assistant" : null;
        if (!role) continue;
        const text = (Array.isArray(payload.content) ? payload.content : [])
          .map((part) => str(asRecord(part)?.text) ?? "").filter(Boolean).join("\n");
        if (role === "user" && HARNESS_PREAMBLES.some((prefix) => text.trimStart().startsWith(prefix))) continue;
        collector.push(role, text, at);
        if (role === "user" && text.trim()) {
          out.userTurns += 1;
          out.title ??= titleOf(text);
        }
      } else if (payload.type === "function_call" || payload.type === "custom_tool_call" || payload.type === "local_shell_call") {
        out.toolCalls += 1;
        collector.push("tool", `${str(payload.name) ?? payload.type} ${stringify(payload.arguments ?? payload.input ?? payload.action)}`, at);
      } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
        const output = asRecord(payload.output);
        collector.push("tool", str(output?.content) ?? stringify(payload.output), at);
      }
    }
  }
  return withWorkLinks(finish(withSource(out, source.result()), collector), references);
}

function withWorkLinks(out: ParsedSession, references: TraceReferences): ParsedSession {
  const remote = out.gitRemote ?? gitRemoteAt(out.cwd);
  return { ...out, ...(remote ? { gitRemote: publicRemote(remote) } : {}), workObjects: references.objects() };
}

function withSource(out: ParsedSession, meta: SessionSourceMeta): ParsedSession {
  return {
    ...out,
    gitBranch: out.gitBranch ?? meta.git?.branch, gitCommit: meta.git?.commit, gitRemote: meta.git?.remote ? publicRemote(meta.git.remote) : undefined,
    model: meta.models?.[0], models: meta.models, harnessVersion: meta.harness_version, client: meta.client,
    modelProvider: meta.model_provider, effort: meta.effort, usage: meta.usage,
  };
}

function finish(out: ParsedSession, collector: Collector): ParsedSession {
  let messages = collector.messages;
  const conversation = [...collector.conversation];
  let partial = out.partial || collector.partial;
  let bytes = collector.bytes;
  if (bytes > BODY_MAX_BYTES) {
    messages = messages.map((message) => message.role === "tool" && message.text.length > 256 ? { ...message, text: `${message.text.slice(0, 256)}…` } : message);
    bytes = messages.reduce((sum, message) => sum + Buffer.byteLength(message.text) + 80, 0);
    partial = true;
  }
  while (bytes > BODY_MAX_BYTES && messages.length) {
    const from = Math.floor(messages.length / 2), count = Math.max(1, Math.floor(messages.length / 10));
    const dropped = messages.splice(from, count);
    conversation.splice(from, count);
    bytes -= dropped.reduce((sum, message) => sum + Buffer.byteLength(message.text) + 80, 0);
  }
  return { ...out, title: out.title ? redactTraceText(out.title, 300).text : undefined, partial, messages, conversation };
}

/** A session with no real exchange in it, such as a one-line health probe. */
export function isTrivial(session: ParsedSession): boolean {
  if (!session.messages.length) return true;
  const chars = session.messages.reduce((sum, message) => sum + message.text.length, 0);
  return session.toolCalls === 0 && session.messages.length <= 2 && chars < 200;
}

/** The digest the platform stores to tell a repeat upload from a changed one. */
export function sessionDigest(session: ParsedSession): string {
  const hash = createHash("sha256");
  hash.update(`${session.cwd ?? ""}\u0002${session.model ?? ""}\u0002`);
  for (const message of session.messages) hash.update(`${message.role}\u0000${message.text}\u0001`);
  return hash.digest("hex");
}

/** The repository folder a path belongs to, ignoring agent worktree folders. */
export function projectOf(cwd: string): string | undefined {
  const parts = cwd.split(sep).filter(Boolean);
  for (const marker of [".worktrees", "worktrees"]) {
    const at = parts.lastIndexOf(marker);
    if (at > 0) {
      const owner = parts[at - 1] === ".claude" ? at - 2 : at - 1;
      if (owner >= 0) return parts[owner];
    }
  }
  let dir = cwd;
  while (dir && dir !== dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return basename(dir);
    dir = dirname(dir);
  }
  return parts.at(-1);
}

function workspaceFile(cwd: string): string | undefined {
  let dir = cwd;
  while (dir && dir !== dirname(dir)) {
    const file = join(dir, ".agentsky.json");
    if (existsSync(file)) {
      const workspace = str(readJson<Record<string, unknown>>(file, {}).workspace);
      if (workspace) return workspace;
    }
    if (existsSync(join(dir, ".git"))) return undefined;
    dir = dirname(dir);
  }
  return undefined;
}

function gitConfigPath(root: string): string | undefined {
  const dotGit = join(root, ".git");
  try {
    if (statSync(dotGit).isDirectory()) return join(dotGit, "config");
    const pointer = readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
    if (!pointer) return undefined;
    const gitdir = pointer.startsWith("/") ? pointer : join(root, pointer);
    const common = existsSync(join(gitdir, "commondir")) ? readFileSync(join(gitdir, "commondir"), "utf8").trim() : ".";
    return join(common.startsWith("/") ? common : join(gitdir, common), "config");
  } catch { return undefined; }
}

/** The origin URL of the repository a path is in, when the folder still exists. */
export function repoRemote(cwd: string): string | undefined {
  let dir = cwd;
  while (dir && dir !== dirname(dir)) {
    if (existsSync(join(dir, ".git"))) {
      const config = gitConfigPath(dir);
      if (!config) return undefined;
      try {
        const text = readFileSync(config, "utf8");
        return text.match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)?.[1];
      } catch { return undefined; }
    }
    dir = dirname(dir);
  }
  return undefined;
}

/** Which workspace a session goes to: the repo's .agentsky.json, then the first rule matching its folder path or git remote, then the fallback. */
export function routeSession(cwd: string | undefined, config: Pick<SyncConfig, "rules" | "fallback">): string | null {
  if (cwd) {
    const pinned = workspaceFile(cwd);
    if (pinned) return pinned;
    const lower = `${cwd}\n${repoRemote(cwd) ?? ""}`.toLowerCase();
    const rule = config.rules.find((candidate) => lower.includes(candidate.match.toLowerCase()));
    if (rule) return rule.workspace;
  }
  return config.fallback ?? null;
}

function homeLabel(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const home = homedir();
  return path === home || path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

/** Call the public API in a named workspace. */
export async function libraryRequest<T>(method: string, path: string, workspace: string, body?: unknown, timeoutMs = 120_000): Promise<T> {
  const token = apiToken();
  if (!token) throw new ApiError(401, "not_logged_in", "not logged in — run `sky auth login`");
  const payload = body ? JSON.stringify(body) : undefined;
  let res: Response | undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(`${apiBase()}${path}`, {
        method,
        headers: { "user-agent": USER_AGENT, authorization: `Bearer ${token}`, "x-universe": workspace, ...(payload ? { "content-type": "application/json" } : {}) },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (attempt >= RETRIES) throw error;
      await sleep(backoffMs(attempt));
      continue;
    }
    if (res.status === 429 && attempt < RATE_LIMIT_RETRIES) {
      const wait = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait, 65) * 1000 : backoffMs(attempt));
      continue;
    }
    if (res.status >= 500 && res.status !== 503 && attempt < RETRIES) {
      await sleep(backoffMs(attempt));
      continue;
    }
    break;
  }
  if (!res.ok) {
    let code = "http_error";
    let message = `${res.status} ${res.statusText}`;
    try {
      const parsed = (await res.json()) as { error?: { code?: string; message?: string } };
      code = parsed.error?.code ?? code;
      message = parsed.error?.message ?? message;
    } catch { /* not JSON */ }
    throw new ApiError(res.status, code, message);
  }
  return (await res.json()) as T;
}

function uploadBody(session: ParsedSession, sha256: string, device: string) {
  const cwd = homeLabel(session.cwd);
  return {
    sha256, ...(session.workObjects?.length ? { work_objects: session.workObjects } : {}),
    ...(session.title ? { title: session.title } : {}), ...(cwd ? { cwd: cwd.slice(0, 1024) } : {}),
    ...(session.cwd && projectOf(session.cwd) ? { project: projectOf(session.cwd)!.slice(0, 200) } : {}),
    ...(session.gitBranch ? { git_branch: session.gitBranch.slice(0, 300) } : {}),
    ...(session.gitCommit ? { git_commit: session.gitCommit.slice(0, 80) } : {}),
    ...(session.gitRemote ? { git_remote: session.gitRemote.slice(0, 1024) } : {}),
    ...(session.model ? { model: session.model.slice(0, 200) } : {}),
    ...(session.models?.length ? { models: session.models.slice(0, 50).map((model) => model.slice(0, 200)) } : {}),
    ...(session.harnessVersion ? { harness_version: session.harnessVersion.slice(0, 80) } : {}),
    ...(session.client ? { client: session.client.slice(0, 200) } : {}),
    ...(session.modelProvider ? { model_provider: session.modelProvider.slice(0, 100) } : {}),
    ...(session.effort ? { effort: session.effort.slice(0, 100) } : {}),
    ...(session.usage && Object.keys(session.usage).length ? { usage: session.usage } : {}),
    device: device.slice(0, 200), ...(session.startedAt ? { started_at: session.startedAt } : {}),
    ...(session.endedAt ? { ended_at: session.endedAt } : {}),
    user_turns: session.userTurns, tool_calls: session.toolCalls, partial: session.partial, messages: session.messages,
    outside_conversation: session.conversation.flatMap((inside, index) => (inside ? [] : [index])),
  };
}

/** What one sync run did. */
export type SyncReport = {
  scanned: number;
  changed: number;
  uploaded: number;
  unchanged: number;
  local: number;
  owned: number;
  empty: number;
  /** Uploads that also saved the conversation's session. */
  sessions: number;
  failed: number;
  /** Unbound archives from the pre-queue collector, left untouched. */
  legacySources: number;
  byWorkspace: Record<string, number>;
  errors: string[];
};

export type SyncOptions = {
  /** Re-read every session, ignoring the recorded file signatures. */
  full?: boolean;
  /** Only these sessions (by id or transcript path). */
  only?: string[];
  dryRun?: boolean;
  limit?: number;
  onProgress?: (line: string) => void;
};

function lockPath(): string {
  return join(skyDir(), "trace-sync.lock");
}

function takeLock(): boolean {
  const path = lockPath();
  mkdirSync(skyDir(), { recursive: true });
  try {
    mkdirSync(path);
  } catch {
    const pid = Number(readJson<{ pid?: number }>(join(path, "pid.json"), {}).pid);
    let alive = false;
    try { if (pid) { process.kill(pid, 0); alive = true; } } catch { alive = false; }
    if (alive) return false;
    rmSync(path, { recursive: true, force: true });
    try { mkdirSync(path); } catch { return false; }
  }
  writeJson(join(path, "pid.json"), { pid: process.pid });
  return true;
}

function releaseLock(): void {
  rmSync(lockPath(), { recursive: true, force: true });
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  }));
}

/** Upload every new or changed local session to its workspace. Returns null when another run holds the lock. */
export async function syncTraces(options: SyncOptions = {}): Promise<SyncReport | null> {
  const config = loadSyncConfig();
  if (!config.enabled) throw new Error("trace sync is off on this machine — turn it on with `sky trace sync --enable`");
  if (!options.dryRun && !takeLock()) return null;
  try {
    return await runSync(config, options);
  } finally {
    if (!options.dryRun) releaseLock();
  }
}

/** Check a resumed file id through the existing authenticated file reader. A
 * signed storage redirect is followed without forwarding platform credentials. */
async function verifyPendingFile(item: PendingSource, source: SourceSnapshot): Promise<void> {
  const workspace = item.manifest.workspace;
  let url = `${apiBase()}/files/${encodeURIComponent(item.manifest.fileId!)}/content`;
  let response = await fetch(url, { redirect: "manual", headers: { authorization: `Bearer ${apiToken()}`, "x-universe": workspace, "user-agent": USER_AGENT } });
  for (let redirects = 0; response.status >= 300 && response.status < 400 && redirects < 5; redirects++) {
    const location = response.headers.get("location");
    if (!location) throw new Error("Stored source redirect has no location.");
    url = new URL(location, url).href;
    if (!/^https?:/.test(url)) throw new Error("Stored source redirect has an invalid protocol.");
    response = await fetch(url, { redirect: "manual", headers: { "user-agent": USER_AGENT } });
  }
  if (!response.ok || !response.body) throw new Error(`Cannot verify stored source file (${response.status}).`);
  const hash = createHash("sha256"); let bytes = 0;
  const reader = response.body.getReader();
  try {
    while (true) { const part = await reader.read(); if (part.done) break; hash.update(part.value); bytes += part.value.length; }
  } finally { reader.releaseLock(); }
  if (bytes !== source.bytes || hash.digest("hex") !== source.sha256) throw new Error("Stored source file does not match the pending archive; retained for retry.");
}

async function runSync(config: SyncConfig, options: SyncOptions): Promise<SyncReport> {
  const state = readJson<SyncState>(statePath(), { sessions: {} });
  const full = options.full || !state.lastFullAt || Date.now() - Date.parse(state.lastFullAt) > FULL_SWEEP_MS;
  const device = config.device ?? hostname();
  const report: SyncReport = { scanned: 0, changed: 0, uploaded: 0, unchanged: 0, local: 0, owned: 0, empty: 0, sessions: 0, failed: 0, legacySources: 0, byWorkspace: {}, errors: [] };
  const key = (s: { harness: string; sessionId: string }) => `${s.harness}:${s.sessionId}`;
  const selected = (s: { sessionId: string; files: string[] }) => !options.only?.length || options.only.includes(s.sessionId) || s.files.some((file) => options.only!.includes(file));
  const record = (s: { harness: string; sessionId: string; signature: string }, value: Omit<FileState, "signature" | "at">) => {
    state.sessions[key(s)] = { captureVersion: SOURCE_CAPTURE_VERSION, signature: s.signature, at: new Date().toISOString(), ...value };
  };
  const fail = (label: string, error: unknown) => { report.failed++; report.errors.push(`${label}: ${(error as Error).message}`); };
  try { report.legacySources = readdirSync(join(skyDir(), "trace-sources")).filter((name) => /^[a-f0-9]{64}\.jsonl$/.test(name)).length; }
  catch { /* no old source spool */ }
  if (report.legacySources) options.onProgress?.(`${report.legacySources} unbound legacy source archives remain local; they are not uploaded or removed.`);
  const queueRoot = join(skyDir(), "trace-pending");
  const endpoint = canonicalSourceApiBase(apiBase());
  const restored = new Map<string, string>();
  let blocked = false;
  const unreadable = new Set<string>();
  let scrubber: { scrub<T>(value: T): T } | undefined;
  const collectorFailed = (error: Error) => fail("other agents: unreadable", error);
  let discovered: LocalSession[] | undefined;
  const discover = async () => discovered ??= await discoverSessions(collectorFailed);

  const send = async (item: PendingSource) => {
    const { workspace } = item.manifest;
    let capturing = false;
    let { local } = item.manifest;
    try {
      if (item.manifest.apiBase !== endpoint) throw new Error("Pending source belongs to another API endpoint; restore that endpoint before syncing new sources.");
      let source: SourceSnapshot;
      capturing = false;
      try { source = await recoverPendingSource(item); }
      catch (error) {
        if (!(error instanceof IncompleteSourceCaptureError)) throw error;
        capturing = true;
        // A partial file is never an upload. The same native session restarts
        // an interrupted read; one that kept growing is captured as it is now.
        const native = (await discover()).find((s) => key(s) === key(local));
        if (!native) throw error;
        const parsed = native.trace ? null : native.harness === "claude_code" ? await parseClaudeSession(native) : await parseCodexSession(native);
        const nativeCwd = native.trace?.cwd ?? parsed!.cwd;
        if (routeSession(nativeCwd, config) !== workspace) throw new Error("Interrupted capture no longer has its original routing authorization; pending data retained.");
        if (native.signature !== local.signature) {
          const body = native.trace ? await collectorBody(native.trace, device, scrubber ??= (await traceCollector()).collector.scrubberFor())
            : uploadBody(parsed!, sessionDigest(parsed!), device);
          savePendingSource(item, { local: { harness: native.harness, sessionId: native.sessionId, signature: native.signature, files: native.files }, body });
          local = item.manifest.local;
        }
        source = await captureTraceSource(native, item.directory, { workspace, apiBase: item.manifest.apiBase });
        capturing = false;
      }
      if (item.manifest.stage !== "ready") completePendingCapture(item, source);
      const statuses = await libraryRequest<{ sessions: { status: string }[] }>("POST", "/trace-library/check", workspace, {
        sessions: [{ harness: local.harness, session_id: local.sessionId, sha256: source.sha256 }],
      });
      if (statuses.sessions[0]?.status === "owned") { report.owned++; throw new Error("Another member owns this source; pending archive retained."); }
      if (item.manifest.fileId) await verifyPendingFile(item, source);
      else {
        const file = await uploadLargeFile(source.path, "application/x-ndjson", undefined, () => {}, workspace);
        savePendingSource(item, { fileId: file.id });
      }
      const { work_objects: workObjects, outside_conversation: outside, ...previewBody } = item.manifest.body as { work_objects?: TraceObject[]; outside_conversation?: number[] };
      if (config.sessions !== false && sessionHarness(local.harness)) {
        const body = previewBody as unknown as TraceSessionBody;
        const left = new Set(outside ?? []);
        const saved = await saveTraceSession(libraryRequest, { harness: local.harness, sessionId: local.sessionId, workspace,
          body: { ...body, messages: body.messages.filter((_, index) => !left.has(index)) } });
        if (saved.status === "saved") report.sessions++;
        else if (saved.status === "refused") options.onProgress?.(`${key(local)}: kept in the trace library only (${saved.code})`);
      }
      // Re-resolve the authorized canonical link even on a retry; a locally
      // edited receipt must not become authority to associate another Task.
      const saved = await libraryRequest<{ linked_task?: { session_id: string; task_id: string } | null }>("PUT", `/trace-library/${local.harness}/${encodeURIComponent(local.sessionId)}`, workspace, { ...previewBody, sha256: source.sha256 });
      savePendingSource(item, { previewSaved: true, link: saved.linked_task ?? null });
      const link = item.manifest.link;
      const linkKey = createHash("sha256").update(JSON.stringify(link ?? null)).digest("hex").slice(0, 16);
      await libraryRequest("POST", "/events", workspace, { events: [{
        idempotency_key: `trace-source:${source.sha256}:${linkKey}`,
        ...(link ? { session_id: link.session_id, task_id: link.task_id } : {}), log: "workspace", kind: "trace.source",
        source: { system: "local-trace-collector", kind: local.harness, version: String(SOURCE_CAPTURE_VERSION) },
        surface: "cli", actor: { kind: "person" },
        objects: [{ type: "local_session", id: key(local), role: "source" }, ...(workObjects ?? [])],
        payload: { harness: local.harness, session_id: local.sessionId, sha256: source.sha256, redacted_before_upload: true,
          records: source.records, source_files: source.sourceFiles, source_file_id: item.manifest.fileId, gaps: source.gaps, library_is_preview: true },
        bodies: [{ role: "transcript", media_type: "application/x-ndjson", file_id: item.manifest.fileId, complete: source.complete }],
      }] });
      record(local, { workspace, sha256: source.sha256, status: source.complete ? "stored" : "stored_with_gaps" });
      // State acknowledgment is durable before deleting the only retained bytes.
      writePrivateJson(statePath(), state);
      removePendingSource(item);
      restored.set(key(local), local.signature);
      report.uploaded++; report.byWorkspace[workspace] = (report.byWorkspace[workspace] ?? 0) + 1;
    } catch (error) {
      if (capturing) unreadable.add(key(local)); else blocked = true;
      fail(`${key(local)} → ${workspace}`, error);
    }
  };

  if (!options.dryRun) {
    let existing: PendingSource[];
    try { existing = listPendingSources(queueRoot); }
    catch (error) { fail("pending source queue", error); return report; }
    report.scanned = existing.length; report.changed = existing.length;
    for (let start = 0; start < existing.length; start += UPLOAD_CONCURRENCY) {
      await pool(existing.slice(start, start + UPLOAD_CONCURRENCY), UPLOAD_CONCURRENCY, send);
      if (blocked) return report; // No new capture while any old bytes need retry.
    }
  }

  const direct = options.only?.length ? options.only.map(claudeSessionAt) : [];
  const sessions = (direct.length && direct.every(Boolean) ? direct as LocalSession[] : await discover()).filter(selected);
  report.scanned = Math.max(report.scanned, sessions.length);
  let pending = sessions.filter((s) => !unreadable.has(key(s)) && restored.get(key(s)) !== s.signature && (full || state.sessions[key(s)]?.captureVersion !== SOURCE_CAPTURE_VERSION || state.sessions[key(s)]?.signature !== s.signature));
  if (options.limit) pending = pending.slice(0, options.limit);
  report.changed += pending.length;
  const prepare = async (local: LocalSession): Promise<{ workspace: string; body: Record<string, unknown> } | null> => {
    if (local.trace) {
      const workspace = routeSession(local.trace.cwd, config);
      if (!workspace) { report.local++; record(local, { workspace: null, status: "local" }); return null; }
      scrubber ??= (await traceCollector()).collector.scrubberFor();
      return { workspace, body: await collectorBody(local.trace, device, scrubber) };
    }
    const parsed = local.harness === "claude_code" ? await parseClaudeSession(local) : await parseCodexSession(local);
    const workspace = routeSession(parsed.cwd, config);
    if (!workspace) { report.local++; record(local, { workspace: null, status: "local" }); return null; }
    return { workspace, body: uploadBody(parsed, sessionDigest(parsed), device) };
  };

  // A batch owns at most four source files. A failed batch is durable and
  // stops admission of all later sessions; total history is never truncated.
  for (let start = 0; start < pending.length; start += UPLOAD_CONCURRENCY) {
    const ready: PendingSource[] = [];
    await pool(pending.slice(start, start + UPLOAD_CONCURRENCY), UPLOAD_CONCURRENCY, async (local) => {
      try {
        const prepared = await prepare(local);
        if (!prepared) return;
        if (options.dryRun) {
          const directory = mkdtempSync(join(skyDir(), "trace-dry-run-"));
          try {
            const source = await captureTraceSource(local, directory, { workspace: prepared.workspace, apiBase: endpoint });
            const checked = await libraryRequest<{ sessions: { status: string }[] }>("POST", "/trace-library/check", prepared.workspace, { sessions: [{ harness: local.harness, session_id: local.sessionId, sha256: source.sha256 }] });
            if (checked.sessions[0]?.status === "owned") { report.owned++; return; }
            report.uploaded++; report.byWorkspace[prepared.workspace] = (report.byWorkspace[prepared.workspace] ?? 0) + 1;
          } finally { rmSync(directory, { recursive: true, force: true }); }
          return;
        }
        const item = beginPendingSource(queueRoot, { apiBase: endpoint, workspace: prepared.workspace,
          local: { harness: local.harness, sessionId: local.sessionId, signature: local.signature, files: local.files }, body: prepared.body });
        const source = await captureTraceSource(local, item.directory, { workspace: prepared.workspace, apiBase: item.manifest.apiBase });
        completePendingCapture(item, source);
        ready.push(item);
      } catch (error) { fail(`${key(local)}: source capture failed`, error); }
    });
    await pool(ready, UPLOAD_CONCURRENCY, send);
    if (blocked) break;
    options.onProgress?.(`${Math.min(start + UPLOAD_CONCURRENCY, pending.length)}/${pending.length} checked, ${report.uploaded} uploaded so far`);
  }
  if (!options.dryRun) {
    if (full && !options.only?.length && !options.limit && report.failed === 0) state.lastFullAt = new Date().toISOString();
    writePrivateJson(statePath(), state);
  }
  return report;
}

/** The session a Claude Code hook (stdin JSON) or Codex notify (argv JSON) names, if any. */
export function hookSessionRef(payload: string): string | undefined {
  try {
    const value = asRecord(JSON.parse(payload));
    return str(value?.transcript_path) ?? str(value?.session_id) ?? str(value?.["thread-id"]) ?? str(value?.thread_id);
  } catch { return undefined; }
}

const LAUNCHD_LABEL = "dev.agentsky.trace-sync";

/** Install the macOS job that sweeps every 15 minutes. Returns the plist path. */
export function installLaunchd(command: string[], logPath: string): string {
  if (process.platform !== "darwin") throw new Error("the schedule installer covers macOS; on Linux add `*/15 * * * * sky trace sync --quiet` to your crontab");
  const plist = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${command.map((part) => `    <string>${escape(part)}</string>`).join("\n")}
  </array>
  <key>StartInterval</key><integer>900</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${escape(logPath)}</string>
  <key>StandardErrorPath</key><string>${escape(logPath)}</string>
</dict>
</plist>
`);
  return plist;
}

export { LAUNCHD_LABEL };

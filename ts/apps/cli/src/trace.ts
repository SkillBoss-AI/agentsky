// sky trace — the local half of a task trace: correlate a local agent's work
// with the cloud sessions it starts. By default metadata only: span and event
// names, tool names and session ids. Prompts, tool output and chosen files
// are sent only in the scopes the person picked at `sky trace start`, redacted
// here before they reach the spool. Events go to a durable spool first and
// leave it only once the platform has admitted them, so a crash, an offline
// laptop or a restart loses nothing it kept.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { redactTraceText, TRACE_CONTENT_SCOPES, type TraceContent, type TraceContentScope } from "@agent/spec";
import { configPath } from "./config.js";
import { USER_AGENT } from "./version.js";

/** The largest the local spool may grow; past it new events are dropped and one gap marker kept. */
export const SPOOL_MAX_BYTES = 32 * 1024 * 1024;
/** How long an event is retried before it is given up and counted as a gap. */
export const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The most events sent in one request. */
export const BATCH_MAX = 256;

/** What `sky trace start` leaves behind for the hook and the other verbs. */
export type TraceState = {
  trace_id: string;
  grant_id: string;
  token: string;
  source: string;
  api_base: string;
  next_sequence: number;
  root_span?: string;
  /** The content the grant admits beside metadata; absent or empty sends metadata only. */
  content_scopes?: TraceContentScope[];
  /** Files the person chose, by real path; with `dirs`, the only files the `files` scope reads. */
  files?: string[];
  /** Folders whose files the `files` scope may read, by real path. */
  dirs?: string[];
};

/** One event as the platform admits it. */
export type TraceEvent = {
  event_id: string;
  sequence: number;
  span_id: string;
  parent_span_id?: string | null;
  kind: "start" | "end" | "event";
  name?: string;
  outcome?: "running" | "completed" | "failed" | "cancelled" | "unknown";
  coverage?: "complete" | "partial" | "redacted" | "metadata_only";
  session_id?: string;
  task_id?: string;
  source_time?: string;
  attributes?: Record<string, string | number | boolean | null>;
  content?: TraceContent;
};

type Spooled = { spooled_at: number; event: TraceEvent };

/** The folder that holds the current trace and its spool. */
export function traceDir(): string {
  return process.env.SKY_TRACE_DIR ?? join(dirname(configPath()), "trace");
}

const statePath = (dir: string) => join(dir, "current.json");
const spoolPath = (dir: string) => join(dir, "spool.jsonl");
const gapPath = (dir: string) => join(dir, "gaps.json");
const lockPath = (dir: string) => join(dir, "spool.lock");
const LOCK_WAIT_MS = 3_000;
const LOCK_STALE_MS = 30_000;

function withLock<T>(dir: string, fn: () => T): T {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      mkdirSync(lockPath(dir));
      break;
    } catch {
      const age = existsSync(lockPath(dir)) ? Date.now() - statSync(lockPath(dir)).mtimeMs : 0;
      if (age > LOCK_STALE_MS) rmSync(lockPath(dir), { recursive: true, force: true });
      else if (Date.now() > deadline) throw new Error("the trace spool is busy");
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lockPath(dir), { recursive: true, force: true });
  }
}

export function readState(dir: string = traceDir()): TraceState | null {
  try {
    return JSON.parse(readFileSync(statePath(dir), "utf8")) as TraceState;
  } catch {
    return null;
  }
}

export function writeState(state: TraceState, dir: string = traceDir()): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${statePath(dir)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  renameSync(tmp, statePath(dir));
}

export function clearState(dir: string = traceDir()): void {
  rmSync(statePath(dir), { force: true });
}

/** Number events from the state's counter and stamp ids that stay the same across retries. */
export function stamp(state: TraceState, events: Array<Omit<TraceEvent, "event_id" | "sequence">>, now = new Date()): TraceEvent[] {
  return events.map((event) => {
    const sequence = state.next_sequence++;
    return { event_id: `${sequence}-${randomBytes(4).toString("hex")}`, sequence, source_time: now.toISOString(), coverage: "metadata_only", ...event };
  });
}

type Gaps = { dropped_full: number; dropped_expired: number; refused: number };

function readGaps(dir: string): Gaps {
  try {
    return JSON.parse(readFileSync(gapPath(dir), "utf8")) as Gaps;
  } catch {
    return { dropped_full: 0, dropped_expired: 0, refused: 0 };
  }
}

function addGap(dir: string, key: keyof Gaps, count: number): void {
  if (!count) return;
  const gaps = readGaps(dir);
  gaps[key] += count;
  writeFileSync(gapPath(dir), JSON.stringify(gaps), { mode: 0o600 });
}

function append(dir: string, events: TraceEvent[], now: number, maxBytes: number): number {
  const size = existsSync(spoolPath(dir)) ? statSync(spoolPath(dir)).size : 0;
  const lines = events.map((event) => `${JSON.stringify({ spooled_at: now, event } satisfies Spooled)}\n`);
  const bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line), 0);
  if (size + bytes > maxBytes) {
    addGap(dir, "dropped_full", events.length);
    return 0;
  }
  appendFileSync(spoolPath(dir), lines.join(""), { mode: 0o600 });
  return events.length;
}

/**
 * Number the events the current trace stands for and append them to the
 * spool, in one step under the spool's lock so concurrent hooks never share a
 * sequence or lose a line. Past {@link SPOOL_MAX_BYTES} they are dropped and
 * counted as a gap instead; the agent is never blocked. Returns how many were
 * kept, 0 when no trace is running.
 */
export function record(
  build: (state: TraceState) => Array<Omit<TraceEvent, "event_id" | "sequence">>,
  { dir = traceDir(), now = new Date(), maxBytes = SPOOL_MAX_BYTES }: { dir?: string; now?: Date; maxBytes?: number } = {},
): number {
  return withLock(dir, () => {
    const state = readState(dir);
    if (!state) return 0;
    const events = stamp(state, build(state), now);
    if (!events.length) return 0;
    writeState(state, dir);
    return append(dir, events, now.getTime(), maxBytes);
  });
}

function readSpool(dir: string): Spooled[] {
  if (!existsSync(spoolPath(dir))) return [];
  return readFileSync(spoolPath(dir), "utf8").split("\n").filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line) as Spooled];
    } catch {
      return [];
    }
  });
}

function settle(dir: string, done: Set<string>, now: number): void {
  withLock(dir, () => {
    const keep = readSpool(dir).filter((entry) => !done.has(entry.event.event_id) && now - entry.spooled_at < RETRY_WINDOW_MS);
    const tmp = `${spoolPath(dir)}.${process.pid}.tmp`;
    writeFileSync(tmp, keep.map((entry) => `${JSON.stringify(entry)}\n`).join(""), { mode: 0o600 });
    renameSync(tmp, spoolPath(dir));
  });
}

type Result = { event_id: string; status: "admitted" | "duplicate" | "refused"; code?: string };
/** Sends one batch; resolves to the platform's per-event results, or throws when the platform did not answer. */
export type Sender = (events: TraceEvent[]) => Promise<Result[]>;

/** Send to the platform with a grant token. A 4xx other than 408/429 is final for the whole batch. */
export function grantSender(state: TraceState, timeoutMs = 10_000): Sender {
  return async (events) => {
    const res = await fetch(`${state.api_base.replace(/\/$/, "")}/traces/${state.trace_id}/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${state.token}`, "content-type": "application/json", "user-agent": USER_AGENT },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return ((await res.json()) as { results: Result[] }).results;
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      const code = await res.json().then((body: unknown) => (body as { error?: { code?: string } }).error?.code ?? `http_${res.status}`, () => `http_${res.status}`);
      throw new FinalRefusal(code, res.status);
    }
    throw new Error(`trace upload answered ${res.status}`);
  };
}

/** The platform refused the whole batch for good (revoked or expired grant, malformed request). */
export class FinalRefusal extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(`trace upload refused: ${code}`);
  }
}

export type FlushOutcome = { sent: number; refused: number; expired: number; pending: number; stopped?: string };

/**
 * Send what the spool holds, oldest first, in batches. An event leaves the
 * spool when the platform admitted it, recognised it as a duplicate, or
 * refused it; a transport failure keeps it for the next attempt, retried with
 * backoff up to `attempts` times. Events older than the retry window are given
 * up and counted as a gap.
 */
export async function flush(
  send: Sender,
  { dir = traceDir(), now = Date.now(), attempts = 1, backoffMs = 500, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)) }:
    { dir?: string; now?: number; attempts?: number; backoffMs?: number; sleep?: (ms: number) => Promise<unknown> } = {},
): Promise<FlushOutcome> {
  const all = readSpool(dir);
  const fresh = all.filter((entry) => now - entry.spooled_at < RETRY_WINDOW_MS);
  const expired = all.length - fresh.length;
  addGap(dir, "dropped_expired", expired);
  let pending = fresh;
  let sent = 0;
  let refused = 0;
  let stopped: string | undefined;
  const done = new Set<string>();
  for (let attempt = 0; attempt < attempts && pending.length && !stopped; attempt++) {
    if (attempt) await sleep(backoffMs * 2 ** (attempt - 1));
    while (pending.length) {
      const batch = pending.slice(0, BATCH_MAX);
      let results: Result[];
      try {
        results = await send(batch.map((entry) => entry.event));
      } catch (error) {
        if (error instanceof FinalRefusal) stopped = error.code;
        break;
      }
      for (const result of results) done.add(result.event_id);
      refused += results.filter((result) => result.status === "refused").length;
      sent += results.filter((result) => result.status !== "refused").length;
      const settledNow = new Set(results.map((result) => result.event_id));
      pending = [...batch.filter((entry) => !settledNow.has(entry.event.event_id)), ...pending.slice(BATCH_MAX)];
      settle(dir, done, now);
      if (settledNow.size === 0) break;
    }
  }
  if (expired && !done.size) settle(dir, done, now);
  addGap(dir, "refused", refused);
  return { sent, refused, expired, pending: pending.length, ...(stopped ? { stopped } : {}) };
}

/** What the spool and gap counters say right now. */
export function spoolStatus(dir: string = traceDir()): { pending: number } & Gaps {
  return { pending: readSpool(dir).length, ...readGaps(dir) };
}

/** The fields of a Claude Code hook payload this adapter reads. Prompts and tool output are read only by {@link contentForClaudeHook}. */
export type ClaudeHookInput = {
  hook_event_name?: string;
  session_id?: string;
  prompt?: string;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  source?: string;
  reason?: string;
};

const SESSION_REF = /\bsess_[A-Za-z0-9]{8,48}\b/g;
const startsCloudWork = (input: ClaudeHookInput) =>
  Boolean(input.tool_name?.startsWith("mcp__agentsky")) ||
  (input.tool_name === "Bash" && /(^|[\s;&|(])(sky|npx\s+(-y\s+)?@agentsky\/sky)\s/.test(String((input.tool_input as { command?: unknown } | undefined)?.command ?? "")));

/**
 * The trace events one Claude Code hook call stands for. A Claude Code session
 * is a span; a subagent (the Task tool) a child span; every other tool use an
 * event. When a tool that reaches AgentSky names a session in its result, that
 * session becomes a child span carrying its id, which links the cloud work.
 */
export function eventsForClaudeHook(input: ClaudeHookInput, state: Pick<TraceState, "root_span">): Array<Omit<TraceEvent, "event_id" | "sequence">> {
  if (!input.session_id) return [];
  const span = `claude-code:${input.session_id}`;
  const tool = input.tool_name ?? null;
  const useId = input.tool_use_id ?? null;
  switch (input.hook_event_name) {
    case "SessionStart":
      return [{ span_id: span, parent_span_id: state.root_span ?? null, kind: "start", name: "claude code session", attributes: { start: input.source ?? null } }];
    case "UserPromptSubmit":
      return [{ span_id: span, kind: "event", name: "turn.start" }];
    case "Stop":
      return [{ span_id: span, kind: "event", name: "turn.end" }];
    case "SessionEnd":
      return [{ span_id: span, kind: "end", name: "claude code session", outcome: "completed", attributes: { reason: input.reason ?? null } }];
    case "PreToolUse":
      if (tool === "Task" && useId) return [{ span_id: `claude-code:${useId}`, parent_span_id: span, kind: "start", name: "subagent" }];
      return [{ span_id: span, kind: "event", name: "tool.start", attributes: { tool, tool_use_id: useId } }];
    case "PostToolUse": {
      if (tool === "Task" && useId) return [{ span_id: `claude-code:${useId}`, kind: "end", name: "subagent", outcome: "completed" }];
      const events: Array<Omit<TraceEvent, "event_id" | "sequence">> = [{ span_id: span, kind: "event", name: "tool.end", attributes: { tool, tool_use_id: useId } }];
      if (startsCloudWork(input)) {
        const named = new Set(JSON.stringify(input.tool_response ?? "").match(SESSION_REF) ?? []);
        for (const session of named) {
          events.push({ span_id: `cloud:${session}`, parent_span_id: span, kind: "start", name: "cloud session", session_id: session, attributes: { via: tool } });
        }
      }
      return events;
    }
    default:
      return [];
  }
}

/** The hooks block that runs this adapter for every Claude Code event it reads. */
export function claudeHooksConfig(command = "sky trace hook"): Record<string, unknown> {
  const entry = [{ hooks: [{ type: "command", command, timeout: 10 }] }];
  const matched = [{ matcher: "*", hooks: [{ type: "command", command, timeout: 10 }] }];
  return {
    SessionStart: entry,
    UserPromptSubmit: entry,
    PreToolUse: matched,
    PostToolUse: matched,
    Stop: entry,
    SessionEnd: entry,
  };
}

type HookGroups = Record<string, Array<{ hooks?: Array<{ command?: string }> }>>;

function rewriteClaudeHooks(settingsPath: string, command: string, add: Record<string, unknown>): string {
  const settings = existsSync(settingsPath) ? (JSON.parse(readFileSync(settingsPath, "utf8")) as Record<string, unknown>) : {};
  const hooks = (settings.hooks ?? {}) as HookGroups;
  for (const event of Object.keys(hooks)) {
    hooks[event] = hooks[event]!.filter((group) => !group.hooks?.some((hook) => hook.command === command));
    if (!hooks[event]!.length) delete hooks[event];
  }
  for (const [event, entries] of Object.entries(add)) hooks[event] = [...(hooks[event] ?? []), ...(entries as HookGroups[string])];
  mkdirSync(dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath, `${JSON.stringify({ ...settings, hooks }, null, 2)}\n`);
  return settingsPath;
}

/**
 * Merge a hooks block (default {@link claudeHooksConfig}) into a Claude Code
 * settings file, replacing any earlier entries that run `command` and leaving
 * its other hooks alone. Returns the path written.
 */
export function installClaudeHooks(settingsPath: string, command = "sky trace hook", config: Record<string, unknown> = claudeHooksConfig(command)): string {
  return rewriteClaudeHooks(settingsPath, command, config);
}

/** Remove every hook entry that runs `command` from a Claude Code settings file; a missing file is left missing. Returns the path, or null when there was none. */
export function uninstallClaudeHooks(settingsPath: string, command: string): string | null {
  return existsSync(settingsPath) ? rewriteClaudeHooks(settingsPath, command, {}) : null;
}

/** The largest file the `files` scope reads; a bigger one is sent cut to the content limit. */
const FILE_READ_MAX_BYTES = 1024 * 1024;
const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);
const CONTENT_ESCAPED_MAX_BYTES = 56 * 1024;
const NEVER_READ = [
  /(^|\/)\.env(\.|$)/, /(^|\/)\.(ssh|aws|gnupg|docker|kube|gcloud|azure|password-store|git)\//,
  /(^|\/)\.(netrc|npmrc|pypirc|pgpass|git-credentials)$/, /\.(pem|key|p12|pfx|keystore|jks|kdbx)$/i, /(^|\/)id_(rsa|dsa|ecdsa|ed25519)/,
  /(^|\/)(credentials|secrets?)(\.[a-z]+)?$/i, /cookies/i, /(^|\/)\.(claude|codex|gemini|cursor)\//, /Library\/Keychains\//,
];

/** Parse `--capture prompts,tool_output,files`; an unknown scope is an error. */
export function parseContentScopes(value: string | undefined): TraceContentScope[] {
  if (!value) return [];
  const scopes = [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))];
  for (const scope of scopes) {
    if (!(TRACE_CONTENT_SCOPES as readonly string[]).includes(scope)) throw new Error(`unknown capture scope ${scope} (use ${TRACE_CONTENT_SCOPES.join(", ")})`);
  }
  return scopes as TraceContentScope[];
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Whether the `files` scope may read a path: it is one of the files the
 * person chose or lies under one of the folders they chose, and it is never a
 * credential, key, cookie, repository-internal or agent-state file, wherever
 * it lives.
 */
export function fileAllowed(path: string, state: Pick<TraceState, "files" | "dirs">): boolean {
  const real = realPath(path);
  if (NEVER_READ.some((pattern) => pattern.test(real.split(sep).join("/")))) return false;
  if (state.files?.includes(real)) return true;
  return (state.dirs ?? []).some((dir) => {
    const rel = relative(dir, real);
    return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
  });
}

/** Content ready for the spool: redacted here, then cut to the limit. When redaction fails nothing is kept and the event says so. */
export function contentEvent(span: string, name: string, scope: TraceContentScope, text: string, extra: { path?: string } = {}): Omit<TraceEvent, "event_id" | "sequence"> {
  try {
    let safe = redactTraceText(text);
    const escaped = Buffer.byteLength(JSON.stringify(safe.text));
    if (escaped > CONTENT_ESCAPED_MAX_BYTES) {
      const fitted = redactTraceText(text, Math.floor(Buffer.byteLength(safe.text) * (CONTENT_ESCAPED_MAX_BYTES / escaped)));
      safe = { ...fitted, truncated: true };
    }
    return {
      span_id: span, kind: "event", name,
      coverage: safe.redactions ? "redacted" : safe.truncated ? "partial" : "complete",
      content: { scope, text: safe.text, ...extra, ...(safe.truncated ? { truncated: true } : {}), ...(safe.redactions ? { redactions: safe.redactions } : {}) },
    };
  } catch {
    return { span_id: span, kind: "event", name, coverage: "metadata_only", attributes: { content_omitted: "redaction_failed" } };
  }
}

/** A chosen file as one content event, or null when it may not or cannot be read as text. */
export function fileEvent(span: string, path: string, state: Pick<TraceState, "files" | "dirs" | "content_scopes">): Omit<TraceEvent, "event_id" | "sequence"> | null {
  if (!state.content_scopes?.includes("files") || !fileAllowed(path, state)) return null;
  try {
    const real = realPath(path);
    if (!statSync(real).isFile()) return null;
    const bytes = readFileSync(real).subarray(0, FILE_READ_MAX_BYTES);
    if (bytes.includes(0)) return null;
    return contentEvent(span, "file", "files", bytes.toString("utf8"), { path: real });
  } catch {
    return null;
  }
}

/**
 * The content one Claude Code hook call carries, in the scopes the trace was
 * started with: the prompt a turn began with, a tool's output, and a chosen
 * file a file tool touched. Each is its own event on the session's span.
 * Nothing is read from the agent's own state folders or transcripts.
 */
export function contentForClaudeHook(input: ClaudeHookInput, state: Pick<TraceState, "content_scopes" | "files" | "dirs">): Array<Omit<TraceEvent, "event_id" | "sequence">> {
  const scopes = state.content_scopes ?? [];
  if (!input.session_id || !scopes.length) return [];
  const span = `claude-code:${input.session_id}`;
  if (input.hook_event_name === "UserPromptSubmit") {
    return scopes.includes("prompts") && input.prompt ? [contentEvent(span, "prompt", "prompts", input.prompt)] : [];
  }
  if (input.hook_event_name !== "PostToolUse") return [];
  const events: Array<Omit<TraceEvent, "event_id" | "sequence">> = [];
  if (scopes.includes("tool_output") && input.tool_response !== undefined && input.tool_name !== "Task") {
    const text = typeof input.tool_response === "string" ? input.tool_response : JSON.stringify(input.tool_response);
    const event = contentEvent(span, "tool.output", "tool_output", text);
    events.push({ ...event, attributes: { ...event.attributes, tool: input.tool_name ?? null, tool_use_id: input.tool_use_id ?? null } });
  }
  const touched = input.tool_input as { file_path?: unknown; notebook_path?: unknown } | undefined;
  const path = typeof touched?.file_path === "string" ? touched.file_path : typeof touched?.notebook_path === "string" ? touched.notebook_path : null;
  if (path && FILE_TOOLS.has(input.tool_name ?? "")) {
    const event = fileEvent(span, path, state);
    if (event) events.push(event);
  }
  return events;
}

/** The chosen files and folders as real paths, checked to exist; a file the scope would never read is an error. */
export function chosenPaths(files: string[], dirs: string[]): { files: string[]; dirs: string[] } {
  const check = (path: string, kind: "file" | "folder") => {
    const real = realPath(path);
    if (!existsSync(real)) throw new Error(`${path} does not exist`);
    if (kind === "file" ? !statSync(real).isFile() : !statSync(real).isDirectory()) throw new Error(`${path} is not a ${kind}`);
    if (kind === "file" && !fileAllowed(real, { files: [real] })) throw new Error(`${basename(path)} looks like a credential or agent-state file and is never captured`);
    return real;
  };
  return { files: files.map((path) => check(path, "file")), dirs: dirs.map((path) => check(path, "folder")) };
}

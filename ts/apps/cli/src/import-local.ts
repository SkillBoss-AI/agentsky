// sky import — read a local Claude Code or Codex session deterministically
// and stream it to the AgentSky cloud import pipeline.
//
// No LLM involved on the client side: the transcript is read directly from
// disk, secrets are redacted locally before bytes leave the machine (same
// patterns as ts/apps/agent-use/src/lib/import/redact.ts), and the raw JSONL
// is streamed to POST /v1/consumer/traces/ingest where the platform decodes it.
//
// Apache-2.0 notice: the session-discovery logic below was ported from
// Omnigent's session_import/local.py (omnigent/session_import/local.py) by
// the AgentSky team. Omnigent is Apache-2.0.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { redactImportLine, SessionSourceCollector } from "@agent/spec";
import { collectSessionFiles, type AttachedFile, type LeftOutFile, type SessionSetup } from "./import-files.js";
import { codexThreadName } from "./import-workspace.js";
import { packEnvironment, resourcesOf } from "./import-environment.js";
import { transfer, type FileUploadSession } from "./resumable-upload.js";
import { apiBase, apiToken } from "./config.js";
import { ApiError } from "./api.js";
import { USER_AGENT } from "./version.js";

/** Redact a transcript line with the same structured policy as cloud ingestion. */
export function redactLine(raw: string): string {
  return redactImportLine(raw).line;
}

// ---------------------------------------------------------------------------
// Session discovery
// ---------------------------------------------------------------------------

export type Harness = "claude_code" | "codex";

export type SessionInfo = {
  harness: Harness;
  sessionId: string;
  /** URL-decoded workspace path for claude_code; rollout dir for codex. */
  workspace: string;
  title: string | null;
  mtimeMs: number;
  /** Absolute paths to JSONL transcript files, main transcript first. */
  files: string[];
  discoveryError?: string;
};

function decodeWorkspace(encoded: string): string {
  try {
    return decodeURIComponent(encoded.replace(/-/g, "%").replace(/_/g, "%5F"));
  } catch {
    return encoded;
  }
}

/** Discovery reads a bounded prefix; selected imports still validate every byte. */
function readPrefix(filePath: string): string {
  const fd = openSync(filePath, "r");
  try {
    const bytes = Buffer.alloc(256 * 1024);
    return bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, 0)).toString("utf8");
  } finally { closeSync(fd); }
}

/** Best-effort: first non-empty user message text in the JSONL. */
function sniffTitle(filePath: string): string | null {
  try {
    const data = readPrefix(filePath);
    for (const raw of data.split("\n")) {
      if (!raw.trim()) continue;
      let line: unknown;
      try {
        line = JSON.parse(redactLine(raw));
      } catch {
        continue;
      }
      if (!line || typeof line !== "object") continue;
      const rec = line as Record<string, unknown>;
      // Claude Code format
      if (rec.type === "user" && rec.message && typeof rec.message === "object") {
        const msg = rec.message as Record<string, unknown>;
        if (Array.isArray(msg.content)) {
          for (const block of msg.content) {
            if (typeof block === "object" && block !== null) {
              const b = block as Record<string, unknown>;
              if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
                return b.text.trim().slice(0, 120);
              }
            }
          }
        }
        if (typeof msg.content === "string" && msg.content.trim()) {
          return msg.content.trim().slice(0, 120);
        }
      }
      // Codex format
      if (rec.type === "event_msg" && rec.payload && typeof rec.payload === "object") {
        const payload = rec.payload as Record<string, unknown>;
        if (payload.type === "user_message" && typeof payload.message === "string") return redactLine(payload.message).slice(0, 120);
      }
      if (rec.type === "response_item" && rec.payload && typeof rec.payload === "object") {
        const payload = rec.payload as Record<string, unknown>;
        if (payload.type === "message" && payload.role === "user" && Array.isArray(payload.content)) {
          const text = payload.content.find((part: { text?: unknown }) => typeof part?.text === "string")?.text;
          if (typeof text === "string" && text.trim()) return redactLine(text.trim()).slice(0, 120);
        }
      }
      if (rec.type === "session_meta") continue;
      if (rec.type === "user_turn" || (rec.type === "message" && rec.role === "user")) {
        const content = rec.content;
        if (typeof content === "string" && content.trim()) return content.trim().slice(0, 120);
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Claude Code sessions from ~/.claude/projects/{project}/{session-id}.jsonl */
export function listClaudeCodeSessions(limit: number): SessionInfo[] {
  const root = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  const projectsDir = join(root, "projects");
  if (!existsSync(projectsDir)) return [];

  const sessions: SessionInfo[] = [];
  try {
    for (const encoded of readdirSync(projectsDir)) {
      const projectDir = join(projectsDir, encoded);
      let entries: string[];
      try {
        entries = readdirSync(projectDir);
      } catch {
        continue;
      }
      const workspace = decodeWorkspace(encoded);
      for (const entry of entries) {
        if (!entry.endsWith(".jsonl")) continue;
        // Skip subagent directories — they're included via the session's own file list.
        const sessionId = entry.slice(0, -6); // strip .jsonl
        const mainFile = join(projectDir, entry);
        let stat;
        try {
          stat = statSync(mainFile);
        } catch {
          continue;
        }
        if (!stat.isFile()) continue;
        let discoveryError: string | undefined;
        // Include subagent files in order
        const subagentFiles: string[] = [];
        const subagentDir = join(projectDir, sessionId, "subagents");
        if (existsSync(subagentDir)) {
          try {
            const subFiles = readdirSync(subagentDir)
              .filter((f) => f.endsWith(".jsonl"))
              .sort();
            for (const f of subFiles) {
              subagentFiles.push(join(subagentDir, f));
            }
          } catch {
            discoveryError = "Cannot read all recorded subagent conversations. Fix local file access before importing this session.";
          }
        }
        sessions.push({
          harness: "claude_code",
          sessionId,
          workspace,
          title: sniffTitle(mainFile),
          mtimeMs: stat.mtimeMs,
          files: [mainFile, ...subagentFiles],
          ...(discoveryError ? { discoveryError } : {}),
        });
      }
    }
  } catch {
    // projectsDir not readable
  }
  return sessions
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit);
}

/** Discover main Codex conversations and retain their recorded descendants. */
export function listCodexSessions(limit: number): SessionInfo[] {
  const sessionsDir = join(process.env.CODEX_HOME ?? process.env.CODEX_CONFIG_DIR ?? join(homedir(), ".codex"), "sessions");
  const records: { session: SessionInfo; parent?: string }[] = [];
  function walk(dir: string) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile() || !entry.name.startsWith("rollout-") || !entry.name.endsWith(".jsonl")) continue;
      try {
        const first = readPrefix(full).split("\n", 1)[0]!;
        const meta = JSON.parse(first);
        if (meta.type !== "session_meta" || typeof meta.payload?.id !== "string") continue;
        const data = meta.payload;
        const parent = data.forked_from_id ?? data.source?.spawn?.parent_thread_id ?? data.source?.subagent?.spawn?.parent_thread_id;
        records.push({
          session: { harness: "codex", sessionId: data.id, workspace: typeof data.cwd === "string" ? data.cwd : dir,
            title: sniffTitle(full), mtimeMs: statSync(full).mtimeMs, files: [full] },
          ...(typeof parent === "string" ? { parent } : {}),
        });
      } catch { continue; }
    }
  }
  walk(sessionsDir);
  function descendants(id: string, visited: Set<string>): string[] {
    if (visited.has(id)) return [];
    visited.add(id);
    return records.filter(item => item.parent === id).flatMap(item => [
      ...item.session.files, ...descendants(item.session.sessionId, visited),
    ]);
  }
  return records.filter(item => !item.parent).map(({ session }) => ({
    ...session, files: [...new Set([...session.files, ...descendants(session.sessionId, new Set())])],
  })).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

export function listRecentSessions(
  harness: Harness | "all" | undefined,
  limit: number,
): SessionInfo[] {
  const claudeSessions =
    harness === "codex" ? [] : listClaudeCodeSessions(limit);
  const codexSessions =
    harness === "claude_code" ? [] : listCodexSessions(limit);
  return [...claudeSessions, ...codexSessions]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Return the agent-use base URL (agentsky.dev app, not the /api/v1 base). */
export function agentUseBase(): string {
  const env = process.env.AGENT_USE_URL?.trim().replace(/\/$/, "");
  if (env) return env;
  // Derive from the asteroids API base: strip /api/v1 or /v1 suffix.
  const api = apiBase().replace(/\/$/, "");
  // api.agentsky.dev/v1 → agentsky.dev
  // http://localhost:3000/api/v1 → http://localhost:3002
  const derived = api
    .replace(/\/api\/v1$/, "")
    .replace(/\/v1$/, "")
    .replace("api.agentsky.dev", "agentsky.dev");
  // In local dev the asteroids base is 3000 but agent-use is 3002.
  if (derived.includes("localhost:3000")) return derived.replace("localhost:3000", "localhost:3002");
  return derived;
}

/** A category of content that could not be fully transferred (transparent to the server). */
export type ImportGap = { kind: "encrypted_reasoning" | "compaction" | "unreadable"; count: number };

export type ImportResult = {
  traceId: string;
  url: string;
  harness: Harness;
  sessionId: string;
  transcriptFiles: number;
  bytes: number;
  redactionCount: number;
  gaps: ImportGap[];
  attachedFiles: AttachedFile[];
  leftOutFiles: LeftOutFile[];
  setup: SessionSetup;
  /** The working folder as it went up, or why it did not. */
  environment: { folder: string; files: number; bytes: number; redacted: number; leftOut: number } | { error: string } | null;
};

export type ImportOptions = {
  session: SessionInfo;
  agentUseUrl?: string;
  onProgress?: (msg: string) => void;
  /** Path to a pre-written summary JSON file (asteroids.session-summary v1). Overrides the auto-generated summary. */
  summaryPath?: string;
  /** Pre-minted import grant key — skips mintTrace. Must be paired with grantTraceId. */
  importKey?: string;
  /** Trace id paired with importKey. */
  grantTraceId?: string;
  /** Attach the local files the conversation worked with (default true). */
  files?: boolean;
  /** Upload the whole working folder as the session's environment (default true; off with `files: false`). */
  environment?: boolean;
};

/** Detect the session id of the currently-running agent, if any.
 *  Claude Code sets CLAUDE_CODE_SESSION_ID; Codex sets CODEX_THREAD_ID.
 *  Returns undefined when neither is set. */
export function currentSessionEnv(): { harness: Harness; sessionId: string } | undefined {
  const claudeId = process.env.CLAUDE_CODE_SESSION_ID;
  if (claudeId) return { harness: "claude_code", sessionId: claudeId };
  const codexId = process.env.CODEX_THREAD_ID;
  if (codexId) return { harness: "codex", sessionId: codexId };
  return undefined;
}

async function mintTrace(base: string, harness: string): Promise<{ traceId: string; key: string }> {
  const token = apiToken();
  if (!token) throw new ApiError(401, "not_logged_in", "not logged in — run `sky auth login`");
  const res = await fetch(`${base}/api/v1/consumer/traces`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "user-agent": USER_AGENT,
    },
    body: JSON.stringify({ harness }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : `Failed to create import (${res.status}).`,
    );
  }
  return (await res.json()) as { traceId: string; key: string };
}

/** Validate and parse a summary JSON file. Returns the redacted summary JSON string. */
function loadSummaryFile(summaryPath: string): string {
  let raw: string;
  try {
    raw = readFileSync(summaryPath, "utf8");
  } catch {
    throw new Error(`Cannot read summary file: ${summaryPath}`);
  }
  let pkg: unknown;
  try {
    pkg = JSON.parse(raw);
  } catch {
    throw new Error("Summary file is not valid JSON.");
  }
  if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("Summary file must be a JSON object.");
  const p = pkg as Record<string, unknown>;
  if (p.format !== "asteroids.session-summary") throw new Error("Summary file must have format \"asteroids.session-summary\".");
  if (p.format_version !== 1) throw new Error("Summary file must have format_version 1.");
  const redacted = redactLine(raw.trimEnd());
  return redacted;
}

export type PreparedImport = {
  body: string;
  transcriptLines: number;
  outputBytes: number;
  redactionCount: number;
  gaps: ImportGap[];
  attachedFiles: AttachedFile[];
  leftOutFiles: LeftOutFile[];
  setup: SessionSetup;
  /** The working directory the conversation ran in, and the resources it carried, for its environment. */
  cwd: string;
  resourceLines: string[];
};

/** The most one import upload may carry; the platform refuses anything larger. */
export const MAX_IMPORT_BYTES = 30 * 1024 * 1024;
const SUMMARY_RESERVE_BYTES = 128 * 1024;
const MAX_LISTED_ARTIFACTS = 99;

function leftOutLine(left: LeftOutFile[]): string {
  const counts = new Map<string, number>();
  for (const file of left) counts.set(file.reason, (counts.get(file.reason) ?? 0) + 1);
  const files = [...counts].map(([reason, n]) => `${n} ${n === 1 ? "file" : "files"} (${reason})`).join(", ");
  return `Not transferred: ${files ? `${files}; ` : ""}runtime state such as running processes, installed tools and environment variables; and reasoning the source harness stored unreadably.`;
}

/** Capture and redact the complete selected transcript, and the local files it worked with, before minting an upload.
 *  An optional summaryPath replaces the auto-generated import.summary record. */
export function prepareImport(session: SessionInfo, summaryPath?: string, options: { files?: boolean } = {}): PreparedImport {
  if (session.discoveryError) throw new Error(session.discoveryError);
  const maximum = 16 * 1024 * 1024;
  let inputBytes = 0;
  let outputBytes = 0;
  const lines: string[] = [];
  const digest = createHash("sha256");
  let nativeId: string | undefined;
  let redactionCount = 0;
  let encryptedReasoningCount = 0;
  let compactionCount = 0;
  let unreadableCount = 0;
  const source = new SessionSourceCollector();
  const records: Record<string, unknown>[] = [];
  for (const path of session.files) {
    const stat = statSync(path);
    if (!stat.isFile() || (inputBytes += stat.size) > maximum) throw new Error("Selected transcript exceeds the 16 MiB limit or is not a regular file.");
    const text = readFileSync(path, "utf8");
    for (const raw of text.split("\n")) {
      if (!raw.trim()) continue;
      let record: unknown;
      try {
        record = JSON.parse(raw);
      } catch {
        unreadableCount++;
        continue;
      }
      if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Transcript records must be JSON objects.");
      const rec = record as Record<string, unknown>;
      if (String(rec.type).startsWith("import.")) throw new Error("Native transcripts cannot supply import protocol records.");
      if (path === session.files[0]) source.push(rec);
      records.push(rec);
      // Detect gaps: encrypted Codex reasoning and compaction markers.
      if (rec.type === "response_item") {
        const payload = rec.payload as Record<string, unknown> | undefined;
        if (payload?.type === "reasoning" && typeof payload?.encrypted_content === "string" && payload.encrypted_content) {
          encryptedReasoningCount++;
          // Include the record but mark it as a gap — the server receives the opaque blob.
        }
      }
      if (rec.type === "compacted") {
        compactionCount++;
      }
      const id = rec.type === "session_meta" ? (rec.payload as Record<string, unknown> | undefined)?.id : rec.sessionId;
      if (!nativeId && typeof id === "string") nativeId = id;
      const result = redactImportLine(raw.replace(/\r$/, ""), { requireStructured: true });
      if (Object.keys(result.hits).length > 0) redactionCount++;
      const line = result.line + "\n";
      outputBytes += Buffer.byteLength(line);
      if (outputBytes > maximum) throw new Error("Redacted transcript exceeds the 16 MiB limit.");
      digest.update(line);
      lines.push(line);
    }
  }
  if (!lines.length) throw new Error("The selected transcript is empty.");
  const sourceId = nativeId ?? session.sessionId;
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(sourceId) || redactLine(JSON.stringify(sourceId)) !== JSON.stringify(sourceId)) throw new Error("The source conversation has an invalid identifier.");
  const meta = source.result();
  const files = options.files === false
    ? { lines: [], bytes: 0, attached: [], leftOut: [], setup: { skills: [], missingSkills: [], mcpServers: [], git: false } }
    : collectSessionFiles(records, {
      harness: session.harness, cwd: meta.cwd ?? (session.harness === "claude_code" ? session.workspace : ""),
      budget: MAX_IMPORT_BYTES - outputBytes - SUMMARY_RESERVE_BYTES, exclude: session.files,
      title: meta.title ?? (session.harness === "codex" ? codexThreadName(session.sessionId) : null),
    });
  const attachedNote = files.attached.length
    ? ` The ${files.attached.length} local ${files.attached.length === 1 ? "file" : "files"} it read, wrote or ran under, the skills it loaded and its workspace description (repository state and tool servers, agentsky/workspace.json) are attached as well (listed in artifacts).`
    : "";

  let summaryJson: string;
  if (summaryPath) {
    summaryJson = loadSummaryFile(summaryPath);
  } else {
    const summary = {
      format: "asteroids.session-summary", format_version: 1,
      source_harness: session.harness, source_harness_version: meta.harness_version?.slice(0, 100) ?? null,
      source_session_id: sourceId, created_at: new Date().toISOString(),
      summary: `The complete selected local conversation is attached as a transcript.${attachedNote} Review it before continuing; this automatic handoff does not infer the user's unfinished objective or claim any work is complete.`,
      context: {
        objective: "Review the imported conversation and continue its latest unfinished authorized objective.",
        constraints: [], decisions: [], completed: [],
        pending: ["Read the complete imported transcript, reconcile the latest human instructions and completed work, then continue."],
        verification: [], blockers: [leftOutLine(files.leftOut), ...(files.setup.missingSkills.length ? [`Skills it loaded that are not on this computer any more: ${files.setup.missingSkills.slice(0, 20).join(", ")}.`] : [])],
        artifacts: files.attached.slice(0, MAX_LISTED_ARTIFACTS).map((file) => ({ path: file.name, description: `Attached from the local ${file.kind === "text" ? "workspace" : file.kind} the conversation used (${file.bytes} bytes).` })), provenance: { native_checkpoint_sha256: digest.digest("hex"), selected_native_session_id: sourceId, context_bytes: outputBytes },
      },
    };
    summaryJson = JSON.stringify(summary);
  }

  const body = lines.join("") + files.lines.join("") + JSON.stringify({ type: "import.summary", package: JSON.parse(summaryJson) }) + "\n"
    + JSON.stringify({ type: "import.end", records: lines.length + files.lines.length + 1 }) + "\n";
  const gaps: ImportGap[] = [];
  if (encryptedReasoningCount > 0) gaps.push({ kind: "encrypted_reasoning", count: encryptedReasoningCount });
  if (compactionCount > 0) gaps.push({ kind: "compaction", count: compactionCount });
  if (unreadableCount > 0) gaps.push({ kind: "unreadable", count: unreadableCount });
  const cwd = meta.cwd ?? (session.harness === "claude_code" ? session.workspace : "");
  return { body, transcriptLines: lines.length, outputBytes, redactionCount, gaps, attachedFiles: files.attached, leftOutFiles: files.leftOut, setup: files.setup, cwd, resourceLines: files.lines };
}

/** Upload one complete redacted conversation through the existing import contract. */
export async function importSession(opts: ImportOptions): Promise<ImportResult> {
  const base = (opts.agentUseUrl ?? agentUseBase()).replace(/\/$/, "");
  const destination = new URL(base);
  if (destination.username || destination.password || (destination.protocol !== "https:" && !(destination.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(destination.hostname)))) {
    throw new Error("Import requires HTTPS, or a loopback development server.");
  }
  opts.onProgress?.("Reading transcript and redacting secrets locally…");
  const { body, transcriptLines, outputBytes, redactionCount, gaps, attachedFiles, leftOutFiles, setup, cwd, resourceLines } = prepareImport(opts.session, opts.summaryPath, { files: opts.files });

  let traceId: string;
  let key: string;
  if (opts.importKey && opts.grantTraceId) {
    traceId = opts.grantTraceId;
    key = opts.importKey;
  } else {
    opts.onProgress?.("Minting import key…");
    ({ traceId, key } = await mintTrace(base, opts.session.harness));
  }

  opts.onProgress?.("Uploading the complete transcript…");
  const response = await fetch(`${base}/api/v1/consumer/traces/ingest`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(120_000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-ndjson", "x-source-harness": opts.session.harness, "user-agent": USER_AGENT },
    body,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { error?: string | { message?: string } } | null;
    throw new Error(typeof result?.error === "string" ? result.error : result?.error?.message ?? `Upload failed (${response.status}).`);
  }
  const result = await response.json() as { traceId?: string; url?: string };
  const finalTraceId = result.traceId ?? traceId;
  const environment = opts.files === false || opts.environment === false || !cwd || !existsSync(cwd)
    ? null
    : await uploadEnvironment(base, key, finalTraceId, cwd, resourceLines, opts.onProgress).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  return {
    traceId: finalTraceId,
    url: `${base}/playground/new?import=${encodeURIComponent(finalTraceId)}`,
    harness: opts.session.harness,
    sessionId: opts.session.sessionId,
    transcriptFiles: opts.session.files.length,
    bytes: outputBytes,
    redactionCount,
    gaps,
    attachedFiles,
    leftOutFiles,
    setup,
    environment,
  };
}

async function grantCall<T>(base: string, key: string, path: string, body: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(300_000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify(body),
  });
  const answer = await response.json().catch(() => null) as { error?: string | { message?: string } } | null;
  if (!response.ok) throw new Error(typeof answer?.error === "string" ? answer.error : answer?.error?.message ?? `The environment upload failed (${response.status}).`);
  return answer as T;
}

/** Packs the working folder and uploads it as the import's environment through the import's own key. */
async function uploadEnvironment(base: string, key: string, traceId: string, cwd: string, resourceLines: readonly string[], onProgress?: (msg: string) => void): Promise<NonNullable<ImportResult["environment"]>> {
  onProgress?.("Packing the working folder (secrets redacted locally)…");
  const packed = await packEnvironment(cwd, resourcesOf(resourceLines));
  try {
    const path = `/api/v1/consumer/traces/${encodeURIComponent(traceId)}/environment`;
    const { upload } = await grantCall<{ upload: FileUploadSession }>(base, key, path, { name: packed.folder, size: packed.bytes, sha256: packed.sha256, files: packed.files });
    let shown = -1;
    await transfer(upload, packed.path, (sent, total) => {
      const percent = Math.floor((sent / total) * 100);
      if (percent >= shown + 10 || sent === total) { shown = percent; onProgress?.(`Uploading the working folder… ${percent}% of ${(total / 1024 / 1024).toFixed(1)} MiB`); }
    });
    await grantCall(base, key, `${path}/complete`, {});
    return { folder: packed.folder, files: packed.files, bytes: packed.bytes, redacted: packed.redacted, leftOut: packed.leftOut.length };
  } finally {
    packed.dispose();
  }
}

// A session's workspace, who may use it, and handing it to another agent,
// over the CLI. Reads never wake a parked pod; the API answers
// session_parked and the CLI says to send a message first.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { api, apiBytes, ApiError, apiRaw } from "./api.js";

export type WorkspaceEntry = { name: string; type: "file" | "directory"; size?: number; mtime?: string };
export type WorkspaceChanges = { root: string; repos: { path: string; status: string | null; stat: string | null }[] };
export type WorkspacePatch = { repo: string; base_branch: string; base_commit: string; commits: string[]; patch: string };
export type WorkspaceUpload = {
  id: string;
  parts: number;
  part_size: number;
  received: number[];
  state: "uploading" | "verified" | "importing" | "imported" | "failed";
  path?: string;
  files?: number;
  error?: { code: string; message: string };
};
export type SessionAccess = {
  session_id: string;
  title: string | null;
  visibility: "workspace" | "private";
  access: "owner" | "member" | "viewer";
  owner: { name: string | null; email: string | null };
  workspace: { slug: string; name: string; personal: boolean };
  viewers: { email: string; added_at: string; notification?: "sent" | "not_sent" | null }[] | null;
  logins_shared?: { enabled: boolean; sites: string[] | null; suspended: "prompt_link" | "unavailable" | null } | null;
};
export type SessionHandoff = {
  id: string;
  status: string;
  workspace_carried?: boolean | null;
  resolved_mode: "native_fork" | "summary";
  target_session: string | null;
  status_url: string;
  error: { code: string; message: string; retryable: boolean } | null;
};

/** The single-request import's limit; a bigger archive goes up in parts. */
export const SINGLE_IMPORT_MAX = 25 * 1024 * 1024;
const PART_SIZE = 8 * 1024 * 1024;
const SKIPPED = new Set([".git", "node_modules"]);

const workspacePath = (id: string) => `/sessions/${encodeURIComponent(id)}/workspace`;

export async function listFiles(id: string, path: string | undefined, hidden: boolean): Promise<{ path: string; entries: WorkspaceEntry[]; truncated?: boolean }> {
  const query = new URLSearchParams();
  if (path) query.set("path", path);
  if (hidden) query.set("hidden", "true");
  const qs = query.toString();
  return api("GET", `${workspacePath(id)}/files${qs ? `?${qs}` : ""}`);
}

export function entryLine(e: WorkspaceEntry): string {
  const size = e.type === "directory" ? "-" : String(e.size ?? 0);
  return `${e.type === "directory" ? "d" : "-"} ${size.padStart(10)}  ${(e.mtime ?? "").slice(0, 16).replace("T", " ")}  ${e.name}${e.type === "directory" ? "/" : ""}`;
}

export async function readFile(id: string, path: string): Promise<Uint8Array> {
  return (await apiBytes("GET", `${workspacePath(id)}/files/content?path=${encodeURIComponent(path)}`)).bytes;
}

export function renderChanges(changes: WorkspaceChanges): string[] {
  if (!changes.repos.length) return [`no git repository under ${changes.root}`];
  return changes.repos.flatMap((r) => [
    `${r.path === "." ? changes.root : r.path}: ${r.status ? "changed" : "clean"}`,
    ...(r.stat ?? r.status ?? "").split("\n").filter(Boolean).map((line) => `  ${line}`),
  ]);
}

export async function workspacePatch(id: string, repo: string): Promise<{ meta: Omit<WorkspacePatch, "patch">; patch: Buffer }> {
  const { patch, ...meta } = await api<WorkspacePatch>("POST", `${workspacePath(id)}/patch`, { repo });
  return { meta, patch: Buffer.from(patch, "base64") };
}

/** The files a folder import carries: what git tracks plus untracked files it
 *  does not ignore, or, outside a repository, everything but `.git` and
 *  `node_modules`. */
export function folderFiles(dir: string): string[] {
  const git = spawnSync("git", ["-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
  const top = spawnSync("git", ["-C", dir, "rev-parse", "--show-prefix"], { encoding: "utf8" });
  if (git.status === 0 && top.status === 0) {
    return git.stdout.split("\0").filter((path) => path && statSync(join(dir, path), { throwIfNoEntry: false })?.isFile());
  }
  const files: string[] = [];
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (SKIPPED.has(entry.name)) continue;
      const full = join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(relative(dir, full));
    }
  };
  walk(dir);
  return files;
}

/** A gzipped tar of `files`, relative to `dir`. */
export function folderArchive(dir: string, files: string[]): Buffer {
  const tar = spawnSync("tar", ["--format=ustar", "-czf", "-", "-C", dir, "-T", "-"], {
    input: files.join("\n"),
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    maxBuffer: 2 * 1024 * 1024 * 1024,
  });
  if (tar.status !== 0) throw new ApiError(400, "archive_failed", `tar failed: ${tar.stderr.toString().trim()}`);
  return tar.stdout;
}

/** Copies a local folder into the session's workspace as `name`; archives
 *  over 25 MB go up as a resumable upload. */
export async function importFolder(
  id: string,
  dir: string,
  opts: { name?: string; pollMs?: number; archive?: Buffer } = {},
): Promise<{ path: string; files: number }> {
  const root = resolve(dir);
  const name = opts.name ?? basename(root);
  const archive = opts.archive ?? folderArchive(root, folderFiles(root));
  if (archive.length <= SINGLE_IMPORT_MAX) {
    const res = await apiBytes("POST", `${workspacePath(id)}/import?name=${encodeURIComponent(name)}`, { bytes: archive, mediaType: "application/gzip" });
    return res.json() as { path: string; files: number };
  }
  const sha256 = createHash("sha256").update(archive).digest("hex");
  let upload = await api<WorkspaceUpload>("POST", `${workspacePath(id)}/imports`, { name, size: archive.length, sha256, part_size: PART_SIZE });
  const uploadPath = `${workspacePath(id)}/imports/${encodeURIComponent(upload.id)}`;
  for (let part = 0; part < upload.parts; part += 1) {
    if (upload.received.includes(part)) continue;
    const bytes = archive.subarray(part * upload.part_size, (part + 1) * upload.part_size);
    await apiBytes("PUT", `${uploadPath}/parts/${part}`, { bytes, mediaType: "application/octet-stream" });
  }
  upload = await api<WorkspaceUpload>("POST", `${uploadPath}/complete`);
  while (upload.state !== "imported" && upload.state !== "failed") {
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 2000));
    upload = await api<WorkspaceUpload>("GET", uploadPath);
  }
  if (upload.state === "failed") throw new ApiError(422, upload.error?.code ?? "import_failed", upload.error?.message ?? "the import failed");
  return { path: upload.path ?? name, files: upload.files ?? 0 };
}

export function renderAccess(a: SessionAccess): string[] {
  const lines = [
    `${a.session_id}${a.title ? ` — ${a.title}` : ""}`,
    `  ${a.visibility === "private" ? "private to its owner" : `visible to ${a.workspace.name} (${a.workspace.slug})`} · you are its ${a.access}`,
    `  owner: ${a.owner.name ?? a.owner.email ?? "unknown"}`,
  ];
  if (a.viewers) lines.push(a.viewers.length ? `  viewers: ${a.viewers.map((v) => (v.notification === "not_sent" ? `${v.email} (email not sent; send them the link)` : v.email)).join(", ")}` : "  viewers: none");
  if (a.logins_shared?.enabled) {
    const sites = a.logins_shared.sites?.join(", ") ?? "every site except Google";
    lines.push(`  owner's logins shared: ${sites}${a.logins_shared.suspended ? " (not used while anyone with the link can send messages)" : ""}`);
  }
  return lines;
}

export function accessPatch(opts: { private?: boolean; members?: boolean; addViewer?: string[]; removeViewer?: string[]; browserVisible?: boolean; shareLogins?: boolean | string[] }): object {
  if (opts.private && opts.members) throw new ApiError(400, "invalid_request", "pass --private or --members, not both");
  return {
    ...(opts.shareLogins === undefined ? {} : { logins_shared: { enabled: opts.shareLogins !== false, ...(Array.isArray(opts.shareLogins) ? { sites: opts.shareLogins } : {}) } }),
    ...(opts.private ? { visibility: "private" } : opts.members ? { visibility: "workspace" } : {}),
    ...(opts.addViewer?.length ? { add_viewers: opts.addViewer, ...(opts.browserVisible ? { browser_visible: true } : {}) } : {}),
    ...(opts.removeViewer?.length ? { remove_viewers: opts.removeViewer } : {}),
  };
}

/** The `PATCH /sessions/{id}` body for a model and thinking-level switch; null when neither is given. */
export function engineChange(model?: string, thinking?: string): { llm?: string; reasoningEffort?: string | null } | null {
  if (!model && !thinking) return null;
  return {
    ...(model ? { llm: model } : {}),
    ...(thinking ? { reasoningEffort: thinking === "default" ? null : thinking } : {}),
  };
}

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/** Switches the agent and engine that take a session's next turn, in the same session; `message` is that turn. */
export async function handoff(
  id: string,
  targetAgent: string,
  message: string,
  opts: { model?: string; thinking?: string; idempotencyKey?: string } = {},
): Promise<SessionHandoff> {
  const { handoff: h } = await api<{ handoff: SessionHandoff }>("POST", `/sessions/${encodeURIComponent(id)}/handoff`, {
    target_agent: targetAgent, message,
    ...(opts.model ? { llm: opts.model } : {}),
    ...(opts.thinking ? { reasoningEffort: opts.thinking === "default" ? null : opts.thinking } : {}),
  }, { idempotencyKey: opts.idempotencyKey ?? randomUUID() });
  if (TERMINAL.has(h.status) && h.status !== "completed") throw new ApiError(422, h.error?.code ?? "handoff_failed", h.error?.message ?? "the handoff failed");
  return h;
}

/** Forks a session into a new one on `targetAgent` and, with `wait`, follows the copy until it ends. */
export async function fork(
  id: string,
  targetAgent: string,
  opts: { fromMessage?: string; model?: string; thinking?: string; wait?: boolean; pollMs?: number; idempotencyKey?: string; onStatus?: (h: SessionHandoff) => void } = {},
): Promise<SessionHandoff> {
  let { handoff: h } = await api<{ handoff: SessionHandoff }>("POST", `/sessions/${encodeURIComponent(id)}/fork`, {
    target_agent: targetAgent,
    ...(opts.fromMessage ? { last_message_id: opts.fromMessage } : {}),
    ...(opts.model ? { llm: opts.model } : {}),
    ...(opts.thinking ? { reasoningEffort: opts.thinking === "default" ? null : opts.thinking } : {}),
  }, { idempotencyKey: opts.idempotencyKey ?? randomUUID() });
  opts.onStatus?.(h);
  while (opts.wait && !TERMINAL.has(h.status)) {
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 2000));
    const next = (await api<{ handoff: SessionHandoff }>("GET", `/session-handoffs/${encodeURIComponent(h.id)}`)).handoff;
    if (next.status !== h.status) opts.onStatus?.(next);
    h = next;
  }
  return h;
}

function zipEntries(archive: Buffer): Map<string, Buffer> {
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new ApiError(422, "checkpoint_invalid", "the downloaded conversation is not a readable archive");
  const entries = new Map<string, Buffer>();
  let at = archive.readUInt32LE(end + 16);
  for (let index = archive.readUInt16LE(end + 10); index > 0; index -= 1) {
    const method = archive.readUInt16LE(at + 10);
    const size = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const packed = archive.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new ApiError(422, "checkpoint_invalid", "the downloaded conversation uses an unsupported compression");
    entries.set(archive.subarray(at + 46, at + 46 + nameLength).toString("utf8"), method === 8 ? inflateRawSync(packed) : Buffer.from(packed));
    at += 46 + nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
  }
  return entries;
}

/**
 * The files of the moved conversation in a downloaded `asteroids.native-checkpoint` v1 ZIP, each checked against
 * its manifest: Claude Code's `projects/<folder>/<id>.jsonl` and `<id>/` subfolder, or Codex's rollout under
 * `sessions/`. Other files the sandbox kept are left out.
 */
export function conversationFiles(archive: Buffer, harness: string): { nativeId: string; files: { path: string; data: Buffer }[] } {
  const entries = zipEntries(archive);
  const manifest = JSON.parse(entries.get("manifest.json")?.toString("utf8") ?? "null") as
    | { format?: string; source_harness?: string; files?: { path: string; size: number; sha256: string }[]; metadata?: { native_session_id?: string } }
    | null;
  const nativeId = manifest?.metadata?.native_session_id ?? "";
  if (manifest?.format !== "asteroids.native-checkpoint" || manifest.source_harness !== harness || !Array.isArray(manifest.files) || !/^[A-Za-z0-9_-]{1,200}$/.test(nativeId)) {
    throw new ApiError(422, "checkpoint_invalid", "the downloaded conversation is not one this computer can continue");
  }
  const ours = (path: string) => {
    const parts = path.split("/");
    if (parts.some((part) => !part || part === "." || part === "..")) return false;
    if (harness === "claude_code") return parts[0] === "projects" && parts.length >= 3 && (parts[2] === `${nativeId}.jsonl` || parts[2] === nativeId);
    return parts[0] === "sessions" && parts.at(-1)!.startsWith("rollout-") && parts.at(-1)!.endsWith(`${nativeId}.jsonl`);
  };
  const files = manifest.files.filter((file) => ours(file.path)).map((file) => {
    const data = entries.get(`files/${file.path}`);
    if (!data || data.length !== file.size || createHash("sha256").update(data).digest("hex") !== file.sha256) {
      throw new ApiError(422, "checkpoint_invalid", "the downloaded conversation is incomplete; try again");
    }
    return { path: file.path, data };
  });
  if (!files.length) throw new ApiError(422, "checkpoint_invalid", "the downloaded conversation has no transcript");
  return { nativeId, files };
}

async function verifiedDownload(path: string): Promise<Buffer> {
  const res = await apiRaw("GET", path);
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(res.status, body?.error?.code ?? "request_failed", body?.error?.message ?? `AgentSky answered ${res.status}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const expected = res.headers.get("x-content-sha256");
  if (expected && createHash("sha256").update(bytes).digest("hex") !== expected) throw new ApiError(502, "download_corrupt", "the download was damaged; try again");
  return bytes;
}

/**
 * Moves an idle Claude Code or Codex cloud session onto this computer: the platform exports its exact conversation
 * (and its workspace where carried), which is restored under `~/.claude` or `~/.codex` (CLAUDE_CONFIG_DIR and
 * CODEX_HOME honoured) and `dir`. A different local file of the same session is kept beside it. The cloud session
 * then takes no more turns until `session return-to-cloud`; the answer says how to resume it here.
 */
export async function continueHere(
  id: string,
  dir: string,
  opts: { idempotencyKey?: string; pollMs?: number; onStatus?: (h: SessionHandoff) => void } = {},
): Promise<{ harness: string; nativeId: string; folder: string; workspaceCarried: boolean; resume: string }> {
  const session = (await api<{ session: { agentType: string } }>("GET", `/sessions/${encodeURIComponent(id)}`)).session;
  const harness = session.agentType;
  if (harness !== "claude_code" && harness !== "codex") throw new ApiError(409, "harness_unsupported", "only Claude Code and Codex sessions can continue on a computer");
  let { handoff: h } = await api<{ handoff: SessionHandoff }>("POST", `/sessions/${encodeURIComponent(id)}/local-handoff`, { machine: hostname().slice(0, 120) }, { idempotencyKey: opts.idempotencyKey ?? randomUUID() });
  opts.onStatus?.(h);
  while (!TERMINAL.has(h.status)) {
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 2000));
    const next = (await api<{ handoff: SessionHandoff }>("GET", `/session-handoffs/${encodeURIComponent(h.id)}`)).handoff;
    if (next.status !== h.status) opts.onStatus?.(next);
    h = next;
  }
  if (h.status !== "completed") throw new ApiError(422, h.error?.code ?? "handoff_failed", h.error?.message ?? "the session could not be moved; it stays in the cloud");
  const { nativeId, files } = conversationFiles(await verifiedDownload(`/session-handoffs/${encodeURIComponent(h.id)}/checkpoint`), harness);
  const root = harness === "codex" ? process.env.CODEX_HOME || join(homedir(), ".codex") : process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const stamp = Date.now();
  for (const file of files) {
    const target = join(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target)) {
      if (!lstatSync(target).isFile()) throw new ApiError(409, "restore_blocked", `something other than a file is in the way at ${target}`);
      if (readFileSync(target).equals(file.data)) continue;
      renameSync(target, `${target}.before-agentsky-${stamp}`);
    }
    writeFileSync(target, file.data, { mode: 0o600 });
  }
  const folder = resolve(dir);
  mkdirSync(folder, { recursive: true });
  const carried = h.workspace_carried === true;
  if (carried) {
    const archive = join(tmpdir(), `agentsky-workspace-${h.id}.tar.gz`);
    writeFileSync(archive, await verifiedDownload(`/session-handoffs/${encodeURIComponent(h.id)}/workspace`), { mode: 0o600 });
    const tar = spawnSync("tar", ["-xzf", archive, "-C", folder]);
    if (tar.status !== 0) throw new ApiError(422, "workspace_unpack_failed", `tar failed: ${tar.stderr.toString().trim()}`);
  }
  const resume = harness === "codex" ? `cd ${JSON.stringify(folder)} && codex resume ${nativeId}` : `cd ${JSON.stringify(folder)} && claude --resume ${nativeId}`;
  return { harness, nativeId, folder, workspaceCarried: carried, resume };
}

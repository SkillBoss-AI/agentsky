"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { execFile } = require("node:child_process");
const { ApiError } = require("./api");
const { TranscriptReader } = require("./local-transcripts");
const { isAgentConfigPath, agentConfigTarExcludes } = require("./local-tools/agent-config-paths");
const { withoutAppContext } = require("./app-context");
const { keepPlainGitConfig } = require("./guarded-git");

const { harnessName, isLocalHarness } = require("../shared/local-run.cjs");
const NATIVE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const POLL_MS = 2000;
const RETURNED = "returned";
const POLL_LIMIT = 300;
const SKIPPED_FOLDERS = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".cache", ".next", "dist", "build"]);
const WALK_FILES = 3000;
const WALK_FILE_BYTES = 1024 * 1024;
const WALK_TOTAL_BYTES = 200 * 1024 * 1024;
const AGENT_SETTINGS = "agent settings";

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function stateRoot(agent, env, home) {
  if (agent === "codex") return env.CODEX_HOME || path.join(home, ".codex");
  return env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
}

/** The entries of a ZIP (stored or deflated), read from its central directory, as `{ name, data }`. */
function unzip(archive) {
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw refuse("checkpoint_invalid", "This chat could not be moved to this Mac. It stays in the cloud.");
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    if (archive.readUInt32LE(at) !== 0x02014b50) throw refuse("checkpoint_invalid", "This chat could not be moved to this Mac. It stays in the cloud.");
    const method = archive.readUInt16LE(at + 10);
    const packedSize = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    const commentLength = archive.readUInt16LE(at + 32);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const packed = archive.subarray(start, start + packedSize);
    if (method !== 0 && method !== 8) throw refuse("checkpoint_invalid", "This chat could not be moved to this Mac. It stays in the cloud.");
    entries.push({ name, data: method === 8 ? zlib.inflateRawSync(packed) : Buffer.from(packed) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * The files of one conversation in a downloaded `asteroids.native-checkpoint` v1 archive, checked against its
 * manifest: Claude Code's `projects/<folder>/<id>.jsonl` and its `<id>/` subfolder, or Codex's rollout under
 * `sessions/`. Everything else the sandbox kept (other conversations, the cloud's Codex thread marker) stays out.
 */
function checkpointFiles(archive, agent) {
  const entries = new Map(unzip(archive).map((entry) => [entry.name, entry.data]));
  let manifest;
  try { manifest = JSON.parse(entries.get("manifest.json")?.toString("utf8") ?? ""); } catch {}
  if (manifest?.format !== "asteroids.native-checkpoint" || manifest.format_version !== 1 || manifest.source_harness !== agent || !Array.isArray(manifest.files)) {
    throw refuse("checkpoint_invalid", "The downloaded conversation is not one this Mac can continue.");
  }
  const nativeId = manifest.metadata?.native_session_id;
  if (!NATIVE_ID.test(String(nativeId ?? ""))) throw refuse("checkpoint_invalid", "This chat could not be moved to this Mac. It stays in the cloud.");
  const ours = (relative) => {
    const parts = relative.split("/");
    if (parts.some((part) => !part || part === "." || part === "..")) return false;
    if (agent === "claude_code") return parts[0] === "projects" && parts.length >= 3 && (parts[2] === `${nativeId}.jsonl` || parts[2] === nativeId);
    return parts[0] === "sessions" && parts.at(-1).startsWith("rollout-") && parts.at(-1).endsWith(".jsonl");
  };
  const files = [];
  for (const file of manifest.files) {
    if (typeof file?.path !== "string" || !ours(file.path)) continue;
    const data = entries.get(`files/${file.path}`);
    if (!data || data.length !== file.size || crypto.createHash("sha256").update(data).digest("hex") !== file.sha256) {
      throw refuse("checkpoint_invalid", "The downloaded conversation is incomplete. Try again.");
    }
    files.push({ path: file.path, data });
  }
  if (agent === "codex") {
    const { codexSessionFiles } = require("./continue-in-cloud");
    const buffers = new Map(files.map(file => [file.path, file.data]));
    const selected = codexSessionFiles("/", nativeId, { entries: buffers, rolloutPath: manifest.metadata?.native_rollout_path, rolloutPaths: manifest.metadata?.native_rollout_paths ?? {} });
    if (Object.keys(manifest.metadata?.native_rollout_paths ?? {}).some(id => !selected.threads[id])) throw refuse("checkpoint_invalid", "The downloaded conversation contains an unrelated native thread.");
    return { nativeId, files: selected.files.map(relative => ({ path: relative, data: buffers.get(relative).subarray(0, selected.byteLimits[relative]) })), transcript: selected.transcript, threads: selected.threads, segments: selected.segments, version: manifest.source_harness_version ?? null };
  }
  const transcript = files.find(file => file.path.endsWith(`/${nativeId}.jsonl`) && file.path.split("/").length === 3);
  if (!transcript) throw refuse("checkpoint_invalid", "The downloaded conversation has no transcript.");
  return { nativeId, files, transcript: transcript.path, version: manifest.source_harness_version ?? null };
}

/** The conversation's messages as the events a local chat keeps, so the moved chat shows its history. */
async function historyEvents(agent, nativeId, file, segments = null) {
  const reader = new TranscriptReader({ harness: agent, sessionId: nativeId, file, segments });
  await reader.readAsync();
  const events = [];
  for (const id of reader.conversation.order) {
    const message = reader.conversation.messages.get(id);
    const text = withoutAppContext((message?.parts ?? []).filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n\n"));
    if (!text) continue;
    events.push(message.role === "user"
      ? { type: "user.message", id: `cloud:${id}`, content: [{ type: "text", text }] }
      : { type: "agent.message", id: `cloud:${id}`, text });
  }
  return { events, model: reader.conversation.model, effort: reader.conversation.effort, nativeFolder: reader.conversation.cwd };
}

function freeFolder(base, name) {
  const clean = String(name ?? "").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Cloud chat";
  for (let index = 1; ; index += 1) {
    const candidate = path.join(base, index === 1 ? clean : `${clean} ${index}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

/** The line the first local message carries, so the agent knows its cloud folder is now on this Mac. */
function landingNote(landed) {
  const where = landed.folderCopied
    ? `Your cloud workspace (/workspace) is now copied to ${landed.folder} on my Mac; work there.`
    : `Your cloud workspace was not copied; work in ${landed.folder} on my Mac.`;
  const skipped = landed.skipped ? ` ${landed.skipped} files were left in the cloud (${landed.skippedReason}).` : "";
  return `(Continued from the cloud on my Mac. ${where}${skipped})`;
}

/**
 * Moves a Claude Code or Codex cloud chat onto this Mac: the platform exports the cloud session's native
 * conversation (`POST /v1/sessions/{id}/local-handoff`), which is restored into this Mac's `~/.claude` or `~/.codex`
 * so the local CLI resumes that exact conversation, with the cloud workspace copied into a folder under
 * `~/AgentSky`. The chat continues as a local chat on the same agent; the cloud session is marked moved and takes no
 * more turns. A request id kept per thread makes every retry admit the same move.
 */
class MacContinue {
  constructor({ api, chats, dataDir, installed, machineId = () => null, env = process.env, home = os.homedir(), machine = os.hostname(), now = () => Date.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), untar = untarFile }) {
    this.api = api;
    this.chats = chats;
    this.dataDir = dataDir;
    this.installed = installed;
    this.machineId = machineId;
    this.env = env;
    this.home = home;
    this.machine = machine;
    this.now = now;
    this.wait = wait;
    this.untar = untar;
    this.moving = new Map();
  }

  /** The local chat a cloud thread already moved to, if any. */
  landedFrom(threadId) {
    return this.chats.listChats(this.dataDir()).find((entry) => entry.landed?.threadId === threadId && !entry.lifted) ?? null;
  }

  /** Marks a landed chat as gone back to the cloud: it takes no more turns here. */
  noteReturned(entry) {
    this.chats.updateChat(this.dataDir(), entry.chatId, {
      lifted: { threadId: entry.landed.threadId, sessionId: entry.landed.sessionId, mode: RETURNED, at: new Date(this.now()).toISOString(), folder: entry.folder ?? null, folderName: null, notePending: false },
    });
    return this.chats.listChats(this.dataDir()).find((candidate) => candidate.chatId === entry.chatId);
  }

  /** Whether the cloud session a landed chat came from has gone on without it, its owner having brought it back or
   *  a cloud send having released it. An unreachable or unknown session says nothing. */
  async wentBack(entry, context = {}) {
    if (!entry?.landed?.sessionId || entry.lifted) return false;
    try {
      const { session } = await this.api.request("GET", `/sessions/${encodeURIComponent(entry.landed.sessionId)}`, undefined, context);
      return session?.continuedOnMac?.handoffId !== entry.landed.handoffId;
    } catch {
      return false;
    }
  }

  /** Hears about every landed chat whose cloud session went on without it; answers the chats that changed. */
  async sweepReturned(context = {}) {
    const landed = this.chats.listChats(this.dataDir()).filter((entry) => entry.landed && !entry.lifted);
    const changed = [];
    for (const entry of landed) if (await this.wentBack(entry, context)) changed.push(this.noteReturned(entry));
    return changed;
  }

  /** Brings a cloud session continued on a computer back to the cloud; a landed chat of it takes no more turns here. */
  async returnToCloud({ sessionId }, context = {}) {
    await this.api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/return-to-cloud`, {}, context);
    const entry = this.chats.listChats(this.dataDir()).find((candidate) => candidate.landed?.sessionId === sessionId && !candidate.lifted);
    return entry ? this.noteReturned(entry) : null;
  }

  /** Whether `agentType` can continue here: Claude Code or Codex, installed on this Mac. */
  async canContinue(agentType) {
    return isLocalHarness(agentType) && await this.installed(agentType);
  }

  requestFile(threadId) {
    if (!NATIVE_ID.test(String(threadId ?? ""))) throw refuse("not_found", "That cloud chat cannot be moved.");
    return path.join(this.dataDir(), "local-chats", "landings", `${threadId}.json`);
  }

  /** Continues the cloud thread `threadId` (its session `sessionId`) on this Mac; answers the new local chat's entry.
   *  A second request for a thread already moving answers that same move. */
  continueHere(thread, options = {}) {
    const running = this.moving.get(thread.threadId);
    if (running) return running;
    const move = this.move(thread, options).finally(() => this.moving.delete(thread.threadId));
    this.moving.set(thread.threadId, move);
    return move;
  }

  async move({ threadId, sessionId, agentType, title }, { context = {}, cancelled = () => false, onStage = () => {} } = {}) {
    const known = this.landedFrom(threadId);
    if (known) return known;
    if (!isLocalHarness(agentType)) throw refuse("unsupported_agent", "Only Claude Code and Codex chats can continue on this Mac.");
    if (!await this.installed(agentType)) throw refuse("agent_missing", `Install ${harnessName(agentType)} on this Mac to continue this chat here.`);
    const file = this.requestFile(threadId);
    let request = null;
    try { request = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    if (request?.sessionId !== sessionId) {
      request = { requestId: crypto.randomUUID(), sessionId, threadId, agentType, title: title ?? null };
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify(request), { mode: 0o600 });
    }
    const session = encodeURIComponent(sessionId);
    onStage("exporting");
    let { handoff } = await this.api.request("POST", `/sessions/${session}/local-handoff`, { machine: this.machine.slice(0, 120) }, { ...context, idempotencyKey: request.requestId });
    for (let attempt = 0; handoff.status !== "completed"; attempt += 1) {
      if (handoff.status === "failed" || handoff.status === "cancelled") {
        fs.rmSync(file, { force: true });
        throw refuse(handoff.error?.code ?? "handoff_failed", "The cloud chat could not be moved to this Mac. It stays in the cloud; try again.");
      }
      if (cancelled()) return null;
      if (attempt >= POLL_LIMIT) throw refuse("handoff_timeout", "Moving this chat is taking longer than expected. Try again in a minute.");
      await this.wait(POLL_MS);
      ({ handoff } = await this.api.request("GET", `/session-handoffs/${encodeURIComponent(handoff.id)}`, undefined, context));
    }
    onStage("restoring");
    let archive;
    try {
      archive = await this.download(`/session-handoffs/${encodeURIComponent(handoff.id)}/checkpoint`, context);
    } catch (error) {
      if (error?.code !== "handoff_returned") throw error;
      fs.rmSync(file, { force: true });
      throw refuse("handoff_returned", "This chat went on in the cloud before this Mac took it. Continue it here again to take the latest.");
    }
    let landed;
    try {
      landed = await this.land({ threadId, sessionId, agentType, title }, handoff, archive, request, context);
    } catch (error) {
      if (this.machineId()) await this.api.request("POST", `/sessions/${session}/return-to-cloud`, {}, context).catch(() => {});
      throw error;
    }
    fs.rmSync(file, { force: true });
    return landed;
  }

  async land({ threadId, sessionId, agentType, title }, handoff, archive, request, context) {
    const checkpoint = checkpointFiles(archive, agentType);
    const { prepareNativeState, nativeEnvironment } = require("./local-native-state");
    prepareNativeState(agentType, { dataDir: this.dataDir(), env: this.env, home: this.home });
    const env = nativeEnvironment(this.dataDir(), this.env);
    const root = stateRoot(agentType, env, this.home);
    for (const entry of checkpoint.files) writeKept(path.join(root, entry.path), entry.data, this.now(), this.dataDir());
    const folder = freeFolder(path.join(this.home, "AgentSky"), title);
    fs.mkdirSync(folder, { recursive: true });
    let copied = { folderCopied: false, skipped: 0, skippedReason: null };
    if (handoff.workspace_carried) {
      const tarball = await this.download(`/session-handoffs/${encodeURIComponent(handoff.id)}/workspace`, context);
      const scratch = path.join(this.dataDir(), "local-chats", "landings", `${request.requestId}.tar.gz`);
      fs.writeFileSync(scratch, tarball, { mode: 0o600 });
      let left = [];
      try { left = (await this.untar(scratch, folder))?.skipped ?? []; } finally { fs.rmSync(scratch, { force: true }); }
      copied = { folderCopied: true, skipped: left.length, skippedReason: left.length ? AGENT_SETTINGS : null };
    } else {
      copied = await this.copyWorkspace(sessionId, folder, context);
    }
    const history = await historyEvents(agentType, checkpoint.nativeId, path.join(root, checkpoint.transcript), checkpoint.segments?.map(segment => ({ ...segment, path: path.join(root, segment.path) })));
    const dataDir = this.dataDir();
    const chatId = this.chats.createChat(dataDir, { ownerUserId: context.ownerUserId, ownerCredentialId: context.ownerCredentialId, agent: agentType, folder, workspace: context.workspace ?? "" });
    for (const event of history.events) this.chats.appendEvent(dataDir, chatId, event);
    const landed = { threadId, sessionId, handoffId: handoff.id, at: new Date(this.now()).toISOString(), folder, nativeFolder: history.nativeFolder, ...copied, notePending: true };
    this.chats.updateChat(dataDir, chatId, {
      cliSessionId: checkpoint.nativeId, nativeState: true, nativeRegistered: false, title: title ?? null,
      ...(agentType === "codex" ? { nativeRolloutPath: path.join(root, checkpoint.transcript), nativeRolloutPaths: Object.fromEntries(Object.entries(checkpoint.threads).map(([id, relative]) => [id, path.join(root, relative)])) } : {}),
      ...(history.model ? { model: history.model } : {}), ...(history.effort ? { effort: history.effort } : {}),
      landed,
    });
    return this.chats.listChats(dataDir).find((entry) => entry.chatId === chatId);
  }

  async download(route, context) {
    const machineId = this.machineId();
    const response = await this.api.send(`${this.api.apiBase}${route}`, { headers: this.api.headers(machineId ? { "x-agentsky-machine": machineId } : {}, route, context.workspace, context.bearerToken), signal: context.signal });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new ApiError(response.status, payload?.error?.code ?? "request_failed", payload?.error?.message ?? "AgentSky had a problem. Try again.");
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const expected = response.headers.get("x-content-sha256");
    if (expected && crypto.createHash("sha256").update(bytes).digest("hex") !== expected) {
      throw refuse("download_corrupt", "The download was damaged on the way. Try again.");
    }
    return bytes;
  }

  /**
   * Copies the cloud workspace file by file through the public workspace files API, for a move whose archive was not
   * carried. Folders a package manager rebuilds (and `.git`) stay in the cloud, as do files over 1 MB; the count says
   * what stayed.
   */
  async copyWorkspace(sessionId, folder, context) {
    const session = encodeURIComponent(sessionId);
    let files = 0;
    let bytes = 0;
    let skipped = 0;
    const reasons = new Set();
    const walk = async (relative) => {
      let listing;
      try {
        listing = await this.api.request("GET", `/sessions/${session}/workspace/files?${new URLSearchParams({ path: relative, hidden: "true" })}`, undefined, context);
      } catch (error) {
        if (relative === "") throw error;
        skipped += 1;
        reasons.add("unreadable");
        return;
      }
      for (const entry of listing.entries ?? []) {
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        if (!entry.name || entry.name.includes("/") || entry.name === "." || entry.name === "..") continue;
        if (isAgentConfigPath(entry.name)) { skipped += 1; reasons.add(AGENT_SETTINGS); continue; }
        if (entry.type === "directory") {
          if (SKIPPED_FOLDERS.has(entry.name)) { skipped += 1; reasons.add(`${entry.name} folders`); continue; }
          fs.mkdirSync(path.join(folder, child), { recursive: true });
          await walk(child);
        } else if (entry.type === "file") {
          if (entry.size > WALK_FILE_BYTES || files >= WALK_FILES || bytes + entry.size > WALK_TOTAL_BYTES) { skipped += 1; reasons.add("too large"); continue; }
          const data = await this.download(`/sessions/${session}/workspace/files/content?${new URLSearchParams({ path: child })}`, context).catch(() => null);
          if (!data) { skipped += 1; reasons.add("unreadable"); continue; }
          fs.writeFileSync(path.join(folder, child), data);
          files += 1;
          bytes += data.length;
        }
      }
      if (listing.truncated) { skipped += 1; reasons.add("folder listing cut off"); }
    };
    try {
      await walk("");
    } catch (error) {
      if (error?.code === "session_parked" || error?.status === 404) return { folderCopied: false, skipped: 0, skippedReason: null };
      throw error;
    }
    return { folderCopied: true, skipped, skippedReason: skipped ? [...reasons].join(", ") : null };
  }

  /** The note the next local message of `chatId` carries, when it has not gone yet. */
  pendingNote(chatId) {
    const entry = this.chats.listChats(this.dataDir()).find((candidate) => candidate.chatId === chatId);
    return entry?.landed?.notePending ? landingNote(entry.landed) : null;
  }

  /** Records that the landing note went with a local message. */
  noteSent(chatId) {
    const entry = this.chats.listChats(this.dataDir()).find((candidate) => candidate.chatId === chatId);
    if (entry?.landed?.notePending) this.chats.updateChat(this.dataDir(), chatId, { landed: { ...entry.landed, notePending: false } });
  }
}

function writeKept(file, data, now, profile) {
  require("./local-native-state").privateDirectory(path.dirname(file), profile);
  const existing = fs.lstatSync(file, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isFile()) throw refuse("restore_blocked", `Something other than a file is in the way at ${file}.`);
    if (fs.readFileSync(file).equals(data)) return;
    fs.renameSync(file, `${file}.before-agentsky-${now}`);
  }
  const temporary = `${file}.agentsky-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(temporary, data, { mode: 0o600, flag: "wx" });
    require("./local-native-state").privateDirectory(path.dirname(file), profile);
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function tar(args) {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/tar", args, { timeout: 600_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => (error ? reject(refuse("workspace_unpack_failed", "This chat's folder could not be copied to this Mac. Try again.")) : resolve(stdout)));
  });
}

function anyCase(name) {
  return [...name].map((letter) => /[a-z]/.test(letter) ? `[${letter}${letter.toUpperCase()}]` : letter).join("");
}

function gitHookTarExcludes() {
  return [anyCase(".git/hooks"), `${anyCase(".git/modules")}/*/${anyCase("hooks")}`];
}

/** Unpacks the cloud workspace into `folder`, leaving out agent settings a local CLI would run and the git hooks a local git would run, and keeping of each git configuration only what names the repository and its remotes; answers the top-most agent settings left out. */
async function untarFile(archive, folder) {
  const names = String(await tar(["-tzf", archive])).split("\n").map((name) => name.replace(/^\.\//, "").replace(/\/$/, "")).filter(Boolean);
  const topmost = (name) => { const parts = name.split("/"); return parts.slice(0, parts.findIndex((part) => isAgentConfigPath(part)) + 1).join("/"); };
  const skipped = [...new Set(names.filter(isAgentConfigPath).map(topmost))];
  await tar(["-xzf", archive, "-C", folder, ...[...agentConfigTarExcludes(), ...gitHookTarExcludes()].flatMap((pattern) => ["--exclude", pattern])]);
  await keepPlainGitConfig(folder);
  return { skipped };
}

/** Whether a chat that left this Mac drops out of the list: yes unless it went back to the cloud with turns of its own here, which stay readable. */
function leftTheList(chat) {
  if (!chat.lifted?.threadId) return false;
  return !(chat.lifted.mode === RETURNED && chat.landed && !chat.landed.notePending);
}

module.exports = { MacContinue, leftTheList, checkpointFiles, unzip, landingNote, historyEvents, untarFile };

"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { TranscriptReader, readTranscriptSegments } = require("./local-transcripts");
const { sessionFilesAsync, NATIVE_RECORD_BYTES } = require("./local-codex-history");
const { uploadPersonalFile } = require("./personal-file-upload");

const NATIVE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const CODEX_MARKER = "codex-thread.json";
const TRANSCRIPT_FOLDER = "agentsky-local-chat";
const TRANSCRIPT_FILE = "transcript.jsonl";
const { harnessName, isLocalHarness, otherLocalHarness } = require("../shared/local-run.cjs");
const { CARRY_LIMITS } = require("../shared/carry-limits.cjs");
const PENDING_ATTEMPTS = 120;
const MAX_TABS = 20;
const MAX_INLINE_CHECKPOINT_BYTES = 16 * 1024 ** 2;
const MAX_FILE_CHECKPOINT_BYTES = CARRY_LIMITS.nativeCheckpointBytes;
const MAX_TAB_URL = 2048;
const SECRET_PARAM = /^(access_token|id_token|refresh_token|token|code|password|passwd|secret|api_?key|sig|signature)$/i;
const UNREACHABLE_HOST = /^(localhost|.*\.localhost|.*\.local|127\..*|0\.0\.0\.0|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|169\.254\..*|\[.*\])$/;

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function sessionTranscript(found) {
  return found.segments
    ? Buffer.concat([...readTranscriptSegments(found.segments.map(segment => ({ ...segment, path: path.join(found.root, segment.path) })))])
    : fs.readFileSync(path.join(found.root, found.transcript));
}

function stateRoot(agent, env, home) {
  if (agent === "codex") return env.CODEX_HOME || path.join(home, ".codex");
  return env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
}

function regularFiles(root, relative, found, budget = null, depth = 0) {
  if (budget && (++budget.directories > 2000 || depth > 8 || Date.now() > budget.deadline)) throw refuse("required_action", "This chat's history could not be found on this Mac. Keep working here.");
  let entries;
  try {
    const directory = path.join(root, relative);
    if (!fs.lstatSync(directory).isDirectory()) return found;
    if (!fs.realpathSync(directory).startsWith(`${fs.realpathSync(root)}${path.sep}`)) return found;
    if (budget) {
      const opened = fs.opendirSync(directory);
      entries = (function* () {
        try { for (let entry; (entry = opened.readSync()) !== null;) yield entry; }
        finally { opened.closeSync(); }
      })();
    } else entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch { return found; }
  for (const entry of entries) {
    if (budget && (++budget.entries > 100000 || Date.now() > budget.deadline)) throw refuse("required_action", "This chat's history could not be found on this Mac. Keep working here.");
    const child = `${relative}/${entry.name}`;
    if (entry.isDirectory()) regularFiles(root, child, found, budget, depth + 1);
    else if (entry.isFile()) found.push(child);
  }
  return found;
}

/** Read the first native record without expanding the rest of the transcript. */
function firstLine(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc(64 * 1024), chunks = [];
    let size = 0;
    while (size < NATIVE_RECORD_BYTES) {
      const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, NATIVE_RECORD_BYTES - size), size);
      if (!count) break;
      const end = buffer.subarray(0, count).indexOf(10);
      chunks.push(Buffer.from(buffer.subarray(0, end < 0 ? count : end)));
      size += count;
      if (end >= 0) return Buffer.concat(chunks).toString("utf8");
    }
    if (size === NATIVE_RECORD_BYTES) throw refuse("required_action", "This native history record is too large to read safely.");
    return Buffer.concat(chunks).toString("utf8");
  } finally { fs.closeSync(fd); }
}

function selectedSessionFolder(file, agent, nativeId, folder, recordedFolder) {
  const fd = agent === "codex" ? null : fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc(256 * 1024);
    const lines = agent === "codex" ? [firstLine(file)] : buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8").split("\n");
    for (const line of lines) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      const meta = agent === "codex" && record.type === "session_meta" ? record.payload : agent === "claude_code" && ["user", "assistant"].includes(record.type) ? record : null;
      if (!meta || typeof meta.cwd !== "string") continue;
      const id = agent === "codex" ? meta.id : meta.sessionId;
      const sameFolder = recordedFolder ? path.normalize(meta.cwd) === recordedFolder : fs.realpathSync(meta.cwd) === fs.realpathSync(folder);
      if ((id !== undefined && id !== nativeId) || !sameFolder) break;
      return;
    }
  } finally { if (fd !== null) fs.closeSync(fd); }
  throw refuse("required_action", "This chat's history doesn't match its folder. Keep working here.");
}

/** Select one native Codex history and its dependencies, from disk or verified checkpoint entries. */
function codexSessionFiles(root, nativeId, options) {
  const selection = selectCodexSessionFiles(root, nativeId, options);
  try {
    let step = selection.next();
    while (!step.done) {
      const read = step.value;
      step = selection.next(read ? fs.readSync(read.fd, read.buffer, 0, read.length, read.offset) : undefined);
    }
    return step.value;
  } finally { selection.return(); }
}

/** The same native selector, yielding file reads so large history does not block the app. */
async function codexSessionFilesAsync(root, nativeId, options) {
  const selection = selectCodexSessionFiles(root, nativeId, options);
  try {
    let step = selection.next();
    while (!step.done) {
      const read = step.value;
      const count = read ? await new Promise((resolve, reject) => fs.read(read.fd, read.buffer, 0, read.length, read.offset, (error, count) => error ? reject(error) : resolve(count))) : await new Promise(resolve => setImmediate(resolve));
      step = selection.next(count);
    }
    return step.value;
  } finally { selection.return(); }
}

function* selectCodexSessionFiles(root, nativeId, { rolloutPath, rolloutPaths = {}, onlyMain, budget, entries, includeChildren = true, onRead = () => {}, allowed = () => true } = {}) {
  const byRollout = new Map(), byThread = new Map();
  const relativePath = supplied => {
    try { return typeof supplied === "string" && path.isAbsolute(supplied)
      ? path.relative(entries ? root : fs.realpathSync(root), entries ? supplied : fs.realpathSync(supplied)) : supplied; }
    catch { throw refuse("required_action", "This chat's native history path no longer matches. Read its current native state and try again."); }
  };
  const requestedPath = relativePath(rolloutPath ?? rolloutPaths[nativeId]);
  const checkBudget = () => {
    if (!allowed()) throw refuse("required_action", "Native history access changed.");
    if (budget && Date.now() > budget.deadline) throw refuse("required_action", "This chat's history could not be found on this Mac. Keep working here.");
  };
  const stagedSize = relative => entries ? entries.get(relative).length : fs.statSync(path.join(root, relative)).size;
  const size = relative => { onRead(relative, { whole: true }); return stagedSize(relative); };
  for (const directory of ["sessions", "archived_sessions"]) {
    const paths = entries ? Array.from(entries.keys()).filter(relative => relative.startsWith(`${directory}/`) && relative.split("/").every(part => part && part !== "." && part !== "..")) : regularFiles(root, directory, [], budget);
    for (const relative of paths) {
      checkBudget();
      yield null;
      const name = path.basename(relative);
      if (!name.startsWith("rollout-") || !name.endsWith(".jsonl")) continue;
      if (onlyMain && !name.endsWith(`${nativeId}.jsonl`) && relative !== requestedPath) continue;
      let meta;
      try {
        const record = JSON.parse(entries ? entries.get(relative).subarray(0, NATIVE_RECORD_BYTES).toString("utf8").split("\n", 1)[0] : firstLine(path.join(root, relative)));
        if (record?.type !== "session_meta" || typeof record.payload?.id !== "string" || !NATIVE_ID.test(record.payload.id)) continue;
        const value = record.payload;
        meta = { id: value.id, history_mode: value.history_mode, history_base: value.history_base, forked_from_id: value.forked_from_id, forked_from_ordinal_exclusive: value.forked_from_ordinal_exclusive ?? (value.forked_from_id === (value.parent_thread_id ?? value.source?.subagent?.thread_spawn?.parent_thread_id) ? value.subagent_history_start_ordinal : undefined), parent_thread_id: value.parent_thread_id ?? value.source?.subagent?.thread_spawn?.parent_thread_id };
      } catch { continue; }
      const rolloutId = /[-_]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(name)?.[1] ?? meta.id;
      const record = { relative, meta, rolloutId };
      for (const [index, key] of [[byRollout, rolloutId], [byThread, meta.id]]) {
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(record);
      }
    }
  }
  const resolve = (id, immutable = false) => {
    const candidates = (immutable ? byRollout : byThread).get(id) ?? [];
    const supplied = immutable ? undefined : id === nativeId ? rolloutPath ?? rolloutPaths[id] : rolloutPaths[id];
    if (supplied !== undefined) {
      const relative = relativePath(supplied);
      const found = candidates.find(record => record.relative === relative);
      if (!found) throw refuse("required_action", "This chat's native history path no longer matches. Read its current native state and try again.");
      return found;
    }
    if (!candidates.length) throw refuse(immutable ? "required_action" : "session_missing", "This chat's native history is incomplete. Keep working on its original computer.");
    if (immutable && candidates.length > 1) throw refuse("required_action", "This chat's native history has an ambiguous source rollout.");
    if (onlyMain && candidates.some(record => record.meta.history_mode === "paginated")) throw Object.assign(refuse("required_action", "Read this chat's current native history before continuing."), { nativeSessionId: id, resolveNativePath: true });
    if (!immutable && candidates.some(record => record.meta.history_mode === "paginated") && candidates.length > 1) {
      throw Object.assign(refuse("required_action", "Read this chat's current native history before continuing."), { nativeSessionId: id, resolveNativePath: true });
    }
    return candidates.slice().sort((a, b) => Number(a.relative.startsWith("archived_sessions/")) - Number(b.relative.startsWith("archived_sessions/")) || (entries ? 0 : fs.statSync(path.join(root, b.relative)).mtimeMs - fs.statSync(path.join(root, a.relative)).mtimeMs) || a.relative.localeCompare(b.relative))[0];
  };
  const main = resolve(nativeId);
  if (onlyMain) return { transcript: main.relative, files: [main.relative], byteLimits: {}, threads: { [nativeId]: main.relative }, segments: [{ path: main.relative, endByte: stagedSize(main.relative) }] };
  const limits = new Map(), threads = {}, pending = [main], seenThreads = new Set(), segments = [];
  let recordBuffer;
  const scan = function* (record, limit, visit) {
    onRead(record.relative, { bytes: limit });
    const fd = entries ? null : fs.openSync(path.join(root, record.relative), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const buffer = Buffer.alloc(64 * 1024);
      let offset = 0, pendingBytes = 0;
      for (;;) {
        checkBudget();
        const length = Math.min(buffer.length, limit - offset);
        const count = entries ? entries.get(record.relative).copy(buffer, 0, offset, offset + length) : yield { fd, buffer, length, offset };
        if (!count) break;
        offset += count;
        let start = 0, end;
        while ((end = buffer.subarray(0, count).indexOf(10, start)) >= 0) {
          if (pendingBytes + end - start + 1 > NATIVE_RECORD_BYTES) throw refuse("required_action", "This chat's native history contains a record that cannot be safely copied.");
          if (pendingBytes) buffer.copy(recordBuffer, pendingBytes, start, end);
          const bytes = pendingBytes ? recordBuffer.subarray(0, pendingBytes + end - start) : buffer.subarray(start, end);
          let event;
          try { event = JSON.parse(bytes.toString("utf8")); } catch {}
          start = end + 1; pendingBytes = 0;
          if (!event) throw refuse("required_action", "This chat's native history contains an incomplete record. Try again.");
          if (visit(event, offset - count + end + 1) === false) return;
        }
        if (pendingBytes + count - start > NATIVE_RECORD_BYTES) throw refuse("required_action", "This chat's native history contains a record that cannot be safely copied.");
        if (start < count) {
          recordBuffer ??= Buffer.allocUnsafe(NATIVE_RECORD_BYTES);
          buffer.copy(recordBuffer, pendingBytes, start, count); pendingBytes += count - start;
        }
      }
      if (pendingBytes || offset !== limit) throw refuse("required_action", "This chat's native history contains an incomplete record. Try again.");
    } finally { if (fd !== null) fs.closeSync(fd); }
  };
  const references = function* (record, limit) {
    const ids = new Map(), calls = new Map();
    yield* scan(record, limit, event => {
      const payload = event.payload;
      if (event.type === "event_msg" && payload?.type === "collab_agent_spawn_end" && payload.sender_thread_id === record.meta.id && typeof payload.new_thread_id === "string") ids.set(payload.new_thread_id, true);
      if (event.type === "event_msg" && payload?.type === "sub_agent_activity" && payload.kind === "started" && typeof payload.agent_thread_id === "string" && !ids.has(payload.agent_thread_id)) ids.set(payload.agent_thread_id, false);
      if (event.type !== "response_item") return;
      if (payload?.type === "function_call") calls.set(payload.call_id, payload.name === "spawn_agent" && (payload.namespace === undefined || payload.namespace === "multi_agent_v1"));
      if (payload?.type === "function_call_output" && calls.get(payload.call_id)) {
        try { const output = JSON.parse(payload.output); if (typeof output.agent_id === "string" && !ids.has(output.agent_id)) ids.set(output.agent_id, false); } catch {}
        calls.delete(payload.call_id);
      }
    });
    return ids;
  };
  const ordinalPrefix = function* (record, boundary) {
    let end = 0;
    onRead(record.relative, { ordinal: boundary });
    yield* scan(record, stagedSize(record.relative), (event, position) => {
      if (!Number.isSafeInteger(event.ordinal) || event.ordinal < 0) throw refuse("required_action", "This chat's native history has an invalid ordinal.");
      if (event.type !== "session_meta" && event.ordinal >= boundary) return false;
      end = position;
    });
    if (!end) throw refuse("required_action", "This chat's native history is incomplete. Keep working on its original computer.");
    return end;
  };
  const lineage = function* (record, limit, visiting = new Set(), ordinalLimit = Infinity, ordered = null) {
    if (visiting.has(record.rolloutId)) throw refuse("required_action", "This chat's native history contains a cycle.");
    if (limits.has(record.relative) && limits.get(record.relative) >= limit) return;
    visiting.add(record.rolloutId);
    limits.set(record.relative, limit);
    const base = record.meta.history_base;
    if (base !== undefined && base !== null) {
      if (typeof base.thread_id !== "string" || !NATIVE_ID.test(base.thread_id) || !Number.isSafeInteger(base.end_byte_offset) || base.end_byte_offset < 1 || !Number.isSafeInteger(base.end_ordinal_exclusive) || base.end_ordinal_exclusive < 1) throw refuse("required_action", "This chat's native history has an invalid boundary.");
      const source = resolve(base.thread_id, true);
      const boundary = Math.min(base.end_ordinal_exclusive, ordinalLimit);
      const bytes = boundary < base.end_ordinal_exclusive ? Math.min(base.end_byte_offset, yield* ordinalPrefix(source, boundary)) : base.end_byte_offset;
      onRead(source.relative, { bytes });
      if (bytes > stagedSize(source.relative)) throw refuse("required_action", "This chat's native history is incomplete. Keep working on its original computer.");
      yield* lineage(source, bytes, visiting, boundary, ordered);
    } else if (record.meta.history_mode === "paginated" && record.meta.forked_from_id !== undefined) {
      const ownBoundary = record.meta.forked_from_ordinal_exclusive;
      if (typeof record.meta.forked_from_id !== "string" || !NATIVE_ID.test(record.meta.forked_from_id) || !Number.isSafeInteger(ownBoundary) || ownBoundary < 1) throw refuse("required_action", "This chat's native history has an invalid boundary.");
      const boundary = Math.min(ownBoundary, ordinalLimit);
      const source = resolve(record.meta.forked_from_id);
      yield* lineage(source, yield* ordinalPrefix(source, boundary), visiting, boundary, ordered);
    }
    const copiedFork = record.meta.history_mode !== "paginated" && record.meta.forked_from_id && !record.meta.history_base && record.meta.forked_from_ordinal_exclusive == null;
    for (const [id, explicitSender] of includeChildren ? yield* references(record, limit) : []) {
      if (copiedFork && !explicitSender && Object.keys(rolloutPaths).length && !Object.hasOwn(rolloutPaths, id)) continue;
      if (!NATIVE_ID.test(id)) throw refuse("required_action", "This chat's native child identity is invalid.");
      try {
        const child = resolve(id);
        if (child.meta.parent_thread_id !== record.meta.id) {
          if (copiedFork && !explicitSender && !Object.hasOwn(rolloutPaths, id) && child.meta.parent_thread_id) continue;
          throw refuse("required_action", "This native child does not belong to the selected conversation.");
        }
        pending.push(child);
      }
      catch (error) {
        if (error.code !== "session_missing") throw error;
        throw refuse("required_action", "This chat's native child history is missing. Keep working on its original computer.");
      }
    }
    ordered?.push({ path: record.relative, endByte: limit });
    visiting.delete(record.rolloutId);
  };
  while (pending.length) {
    const current = pending.shift(), id = current.meta.id;
    if (seenThreads.has(id)) continue;
    seenThreads.add(id);
    threads[id] = current.relative;
    if (includeChildren) for (const childId of Object.keys(rolloutPaths)) {
      if (childId === id || !byThread.get(childId)?.some(record => record.meta.parent_thread_id === id)) continue;
      const child = resolve(childId);
      if (child.meta.parent_thread_id !== id) throw refuse("required_action", "This native child does not belong to the selected conversation.");
      pending.push(child);
    }
    yield* lineage(current, size(current.relative), new Set(), Infinity, current === main ? segments : null);
  }
  return { transcript: main.relative, files: Array.from(limits.keys()), byteLimits: Object.fromEntries(limits), threads, segments };
}

/**
 * The files a local CLI keeps for one conversation, relative to its state root
 * (`~/.claude` or `~/.codex`, or CLAUDE_CONFIG_DIR / CODEX_HOME): Claude Code's
 * `projects/<folder>/<id>.jsonl` with its `<id>/` subfolder, or Codex's
 * `sessions/…/rollout-…-<id>.jsonl` (or its archived copy when no active file exists).
 * `transcript` is the main conversation file. A selected-chat caller supplies
 * `folder` for exact Claude project lookup, `bounded` for limited filename-only
 * traversal, and `onlyMain` to validate the native header and omit child files.
 */
function sessionFiles(agent, nativeId, { env = process.env, home = os.homedir(), folder, recordedFolder, onlyMain = false, bounded = false, dataDir = null, isolated = false, rolloutPath, rolloutPaths } = {}) {
  if (!isLocalHarness(agent)) throw refuse("unsupported_agent", "Only Claude Code and Codex chats can continue in the cloud.");
  if (!NATIVE_ID.test(String(nativeId ?? ""))) throw refuse("no_session", "Send a message first, then continue in the cloud.");
  if (recordedFolder && (!isolated || !path.isAbsolute(recordedFolder) || path.normalize(recordedFolder) !== recordedFolder)) throw refuse("required_action", "The returned chat needs its original native folder binding.");
  if (dataDir && isolated) {
    const owned = require("./local-native-state").nativeEnvironment(dataDir, env);
    return sessionFiles(agent, nativeId, { env: owned, home, folder, recordedFolder, isolated, onlyMain, bounded, rolloutPath, rolloutPaths });
  }
  const root = stateRoot(agent, env, home);
  const files = [];
  let transcript = null;
  let codex;
  const budget = bounded ? { directories: 0, entries: 0, deadline: Date.now() + 1000 } : null;
  if (agent === "claude_code") {
    let projects = [];
    if (folder !== undefined) {
      if (typeof folder !== "string" || !path.isAbsolute(folder) || path.normalize(folder) !== folder) throw refuse("required_action", "The selected chat needs its original project folder.");
      projects = [{ name: (recordedFolder || folder).replace(/[^a-zA-Z0-9]/g, "-") }];
    } else try { projects = fs.readdirSync(path.join(root, "projects"), { withFileTypes: true }).filter((entry) => entry.isDirectory()); } catch {}
    for (const project of projects) {
      const main = `projects/${project.name}/${nativeId}.jsonl`;
      const stat = fs.lstatSync(path.join(root, main), { throwIfNoEntry: false });
      if (!stat?.isFile()) continue;
      if (onlyMain && fs.realpathSync(path.join(root, main)) !== path.join(fs.realpathSync(root), main)) throw refuse("required_action", "This chat's history moved. Try again.");
      transcript ??= main;
      files.push(main, ...(onlyMain ? [] : regularFiles(root, `projects/${project.name}/${nativeId}`, [], budget)));
    }
  } else {
    codex = codexSessionFiles(root, nativeId, { rolloutPath, rolloutPaths, onlyMain, budget });
    transcript = codex.transcript;
    files.push(...codex.files);
  }
  if (!transcript) throw refuse("session_missing", `${harnessName(agent)} no longer has this chat's session on this Mac.`);
  if (onlyMain) {
    const file = path.join(root, transcript);
    if (fs.realpathSync(file) !== path.join(fs.realpathSync(root), transcript)) throw refuse("required_action", "This chat's history moved. Try again.");
    if (folder !== undefined) selectedSessionFolder(file, agent, nativeId, folder, recordedFolder);
    files.splice(0, files.length, transcript);
  }
  return { root, files, transcript, ...(codex ? { byteLimits: codex.byteLimits, threads: codex.threads, segments: codex.segments } : {}) };
}

/** The CLI version that last wrote the transcript, when it recorded one. */
function harnessVersion(agent, file) {
  try {
    if (agent === "codex") {
      const version = JSON.parse(firstLine(file))?.payload?.cli_version;
      return typeof version === "string" && version.length <= 64 ? version : null;
    }
    const lines = fs.readFileSync(file, "utf8").trimEnd().split("\n").reverse();
    for (const line of lines) {
      try {
        const version = JSON.parse(line)?.version;
        if (typeof version === "string" && version && version.length <= 64) return version;
      } catch {}
    }
  } catch {}
  return null;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function updateCrc32(crc, bytes) {
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return crc;
}

function crc32(bytes) { return (updateCrc32(0xffffffff, bytes) ^ 0xffffffff) >>> 0; }

function zipHeaders(name, size, compressed, crc, offset) {
  const nameBytes = Buffer.from(name, "utf8");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(0x21, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressed, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x0314, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(0x21, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressed, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  central.writeUInt32LE(offset, 42);
  return { nameBytes, local, central };
}

function zipEnd(count, size, offset) {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return end;
}

/** A deflated ZIP with fixed timestamps and the canonical checkpoint headers. */
function zip(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const packed = zlib.deflateRawSync(data);
    const header = zipHeaders(name, data.length, packed.length, crc32(data), offset);
    locals.push(header.local, header.nameBytes, packed);
    central.push(header.central, header.nameBytes);
    offset += header.local.length + header.nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  return Buffer.concat([...locals, directory, zipEnd(entries.length, directory.length, offset)]);
}

function checkpointManifest(agent, nativeId, version, createdAt, files, selected) {
  return {
    format: "asteroids.native-checkpoint",
    format_version: 1,
    source_harness: agent,
    source_harness_version: version ?? null,
    source_session_id: `local-${nativeId}`,
    created_at: new Date(createdAt).toISOString().replace(/\.\d{3}Z$/, "Z"),
    files,
    metadata: { native_session_id: nativeId, ...(selected ? {
      native_rollout_path: selected.transcript.replace(/^archived_sessions\//, "sessions/"),
      native_rollout_paths: Object.fromEntries(Object.entries(selected.threads).map(([id, relative]) => [id, relative.replace(/^archived_sessions\//, "sessions/")])),
    } : {}) },
  };
}

/**
 * Packs one local conversation as the platform's `asteroids.native-checkpoint`
 * v1 archive: a manifest naming every file with its size and SHA-256, and the
 * files under `files/`. A Codex archive also carries the thread marker the
 * cloud runtime resumes from. `createdAt` is kept to whole seconds so the
 * archive is identical every time the same request is packed.
 */
function buildCheckpoint({ agent, nativeId, version, createdAt, root, files, transcript, byteLimits = {}, threads = {} }) {
  // Continuing an archived Codex thread activates it in the cloud. Preserve its bytes,
  // but restore it under the existing checkpoint's sessions/ allowlist without moving the local file.
  const bounds = agent === "codex" && !Object.keys(byteLimits).length ? codexSessionFiles(root, nativeId, { rolloutPath: transcript, rolloutPaths: threads }).byteLimits : byteLimits;
  const selectedFiles = agent === "codex" ? files.filter(relative => Object.hasOwn(bounds, relative)) : files;
  const entries = new Map(selectedFiles.map(relative => {
    if (bounds[relative] === undefined) return [relative, fs.readFileSync(path.join(root, relative))];
    const limit = bounds[relative];
    const fd = fs.openSync(path.join(root, relative), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > fs.fstatSync(fd).size) throw refuse("required_action", "This chat's native history changed while it was being copied. Try again.");
      const bytes = Buffer.alloc(limit);
      let offset = 0;
      while (offset < limit) {
        const count = fs.readSync(fd, bytes, offset, limit - offset, offset);
        if (!count) throw refuse("required_action", "This chat's native history changed while it was being copied. Try again.");
        offset += count;
      }
      return [relative, bytes];
    } finally { fs.closeSync(fd); }
  }));
  const selected = agent === "codex" ? codexSessionFiles(root, nativeId, { entries, rolloutPath: transcript, rolloutPaths: threads }) : null;
  const bodies = (selected?.files ?? files).map((relative) => {
    const bytes = entries.get(relative);
    const limit = selected ? Math.min(selected.byteLimits[relative], byteLimits[relative] ?? bytes.length) : byteLimits[relative];
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > bytes.length)) throw refuse("required_action", "This chat's native history changed while it was being copied. Try again.");
    return { relative: agent === "codex" ? relative.replace(/^archived_sessions\//, "sessions/") : relative, data: limit === undefined ? bytes : bytes.subarray(0, limit) };
  });
  if (agent === "codex") {
    bodies.push({ relative: CODEX_MARKER, data: Buffer.from(JSON.stringify({ version: 1, conversationId: `local-${nativeId}`, threadId: nativeId })) });
  }
  const manifest = checkpointManifest(agent, nativeId, version, createdAt,
    bodies.map(({ relative, data }) => ({ path: relative, size: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex") })), selected);
  const archive = zip([
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) },
    ...bodies.map(({ relative, data }) => ({ name: `files/${relative}`, data })),
  ]);
  return { archive, manifest };
}

async function* checkpointChunks(entry, isCurrent) {
  if (!isCurrent()) throw refuse("required_action", "Native history access changed.");
  if (entry.data) { yield entry.data; return; }
  const handle = await fs.promises.open(entry.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw refuse("required_action", "Native history is not a regular file.");
    const buffer = Buffer.alloc(64 * 1024);
    let offset = 0;
    for (;;) {
      if (!isCurrent()) throw refuse("required_action", "Native history access changed.");
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      if (!bytesRead) break;
      offset += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
    const after = await handle.stat({ bigint: true });
    if (BigInt(offset) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw refuse("file_changed", "Native history changed while packing.");
  } finally { await handle.close(); }
}

async function checkpointEntryInfo(entry, isCurrent) {
  let size = 0, crc = 0xffffffff;
  const hash = crypto.createHash("sha256");
  for await (const bytes of checkpointChunks(entry, isCurrent)) {
    size += bytes.length;
    if (size > CARRY_LIMITS.nativeCheckpointExpandedBytes) throw refuse("too_large", "Native history exceeds its expanded byte limit.");
    hash.update(bytes); crc = updateCrc32(crc, bytes);
  }
  return { size, crc: (crc ^ 0xffffffff) >>> 0, sha256: hash.digest("hex") };
}

async function checkpointVersion(agent, file, isCurrent) {
  let version = null, pending = 0, record;
  const inspect = bytes => {
    try {
      const value = JSON.parse(bytes.toString("utf8"));
      const found = agent === "codex" ? value.payload?.cli_version : value.version;
      if (typeof found === "string" && found.length <= 64 && (agent === "codex" || found)) version = found;
    } catch {}
  };
  for await (const bytes of checkpointChunks({ file }, isCurrent)) {
    let start = 0, end;
    while ((end = bytes.indexOf(10, start)) >= 0) {
      if (pending + end - start + 1 > NATIVE_RECORD_BYTES) throw refuse("too_large", "A native history record exceeds its byte limit.");
      if (pending) bytes.copy(record, pending, start, end);
      inspect(pending ? record.subarray(0, pending + end - start) : bytes.subarray(start, end));
      pending = 0; start = end + 1;
      if (agent === "codex") return version;
    }
    if (pending + bytes.length - start > NATIVE_RECORD_BYTES) throw refuse("too_large", "A native history record exceeds its byte limit.");
    if (start < bytes.length) {
      record ??= Buffer.allocUnsafe(NATIVE_RECORD_BYTES);
      bytes.copy(record, pending, start); pending += bytes.length - start;
    }
  }
  if (pending) inspect(record.subarray(0, pending));
  return version;
}

/** Captures the selected native closure as complete, structured, portably redacted JSONL. */
async function buildTranscriptFile({ agent, nativeId, selection = {}, tmpdir = os.tmpdir(), isCurrent = () => true }) {
  const { secureNativeCheckpointSnapshot } = require("./local-tools/secure-files");
  const { redactImportLine } = require("./import-files");
  const scratch = await fs.promises.mkdtemp(path.join(tmpdir, "agentsky-transcript-"));
  const dispose = () => fs.rmSync(scratch, { recursive: true, force: true });
  let output;
  try {
    await fs.promises.chmod(scratch, 0o700);
    const sourceRoot = path.join(scratch, "history"); await fs.promises.mkdir(sourceRoot, { mode: 0o700 });
    const selected = await secureNativeCheckpointSnapshot(agent, nativeId, selection, sourceRoot, { isCurrent });
    const ordered = [...new Set([...(selected.segments?.map(segment => segment.path) ?? [selected.transcript]), ...selected.files])];
    const sources = ordered.map(relative => { const file = path.join(sourceRoot, relative); return { file, stat: fs.lstatSync(file, { bigint: true }) }; });
    const archive = path.join(scratch, "transcript.jsonl");
    output = await fs.promises.open(archive, "wx", 0o600);
    const rawHash = crypto.createHash("sha256"), deliveredHash = crypto.createHash("sha256");
    let rawBytes = 0, size = 0, records = 0;
    const redactions = Object.create(null);
    const guard = () => { if (!isCurrent()) throw refuse("required_action", "Native history access changed."); };
    const write = async line => {
      guard();
      if (!line.length || line.length > NATIVE_RECORD_BYTES) throw refuse("too_large", "A transcript record is empty or exceeds its byte limit.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(line);
      const masked = redactImportLine(text, { requireStructured: true, preserveTraceSessionIds: true });
      for (const [kind, count] of Object.entries(masked.hits)) redactions[kind] = (redactions[kind] ?? 0) + count;
      const bytes = Buffer.from(masked.line + "\n");
      size += bytes.length; records += 1;
      if (size > MAX_FILE_CHECKPOINT_BYTES) throw refuse("too_large", "The complete transcript exceeds its byte limit.");
      deliveredHash.update(bytes);
      for (let offset = 0; offset < bytes.length;) {
        guard(); const { bytesWritten } = await output.write(bytes, offset, bytes.length - offset);
        if (!bytesWritten) throw refuse("file_changed", "The transcript write stopped making progress.");
        offset += bytesWritten;
      }
    };
    for (const entry of sources) {
      const unchanged = () => {
        const current = fs.lstatSync(entry.file, { bigint: true }), previous = entry.stat;
        if (!current.isFile() || fs.realpathSync(entry.file) !== entry.file || current.dev !== previous.dev || current.ino !== previous.ino || current.size !== previous.size || current.mtimeNs !== previous.mtimeNs || current.ctimeNs !== previous.ctimeNs) throw refuse("file_changed", "The selected transcript changed while copying.");
      };
      unchanged();
      let pending = Buffer.alloc(0);
      for await (const bytes of checkpointChunks(entry, isCurrent)) {
        guard(); rawHash.update(bytes); rawBytes += bytes.length;
        if (rawBytes > MAX_FILE_CHECKPOINT_BYTES) throw refuse("too_large", "The selected transcript exceeds its byte limit.");
        pending = Buffer.concat([pending, bytes]);
        let end;
        while ((end = pending.indexOf(10)) >= 0) { await write(pending.subarray(0, end)); pending = pending.subarray(end + 1); }
        if (pending.length > NATIVE_RECORD_BYTES) throw refuse("too_large", "A transcript record exceeds its byte limit.");
      }
      if (pending.length) await write(pending);
      unchanged();
    }
    guard(); await output.sync(); await output.close(); output = null;
    if (!records) throw refuse("session_missing", "The selected transcript is empty.");
    fs.rmSync(sourceRoot, { recursive: true, force: true });
    return { archive, size, sha256: deliveredHash.digest("hex"), source: { sha256: rawHash.digest("hex"), bytes: rawBytes, records, files: ordered.length }, redactions, dispose };
  } catch (error) { await output?.close().catch(() => {}); dispose(); throw error; }
}

/** Pack a collector-selected native closure to an owned file; the caller must dispose it. */
async function buildCheckpointFile({ agent, nativeId, version, createdAt, selection = {}, tmpdir = os.tmpdir(), isCurrent = () => true }) {
  const { secureNativeCheckpointSnapshot } = require("./local-tools/secure-files");
  const scratch = await fs.promises.mkdtemp(path.join(tmpdir, "agentsky-checkpoint-"));
  const dispose = () => fs.rmSync(scratch, { recursive: true, force: true });
  let output;
  try {
    await fs.promises.chmod(scratch, 0o700);
    const source = path.join(scratch, "history"); await fs.promises.mkdir(source, { mode: 0o700 });
    const selected = await secureNativeCheckpointSnapshot(agent, nativeId, selection, source, { isCurrent });
    const bodies = selected.files.map(relative => ({ relative: agent === "codex" ? relative.replace(/^archived_sessions\//, "sessions/") : relative, file: path.join(source, relative) }));
    if (agent === "codex") bodies.push({ relative: CODEX_MARKER, data: Buffer.from(JSON.stringify({ version: 1, conversationId: `local-${nativeId}`, threadId: nativeId })) });
    if (bodies.length > 20_000 || new Set(bodies.map(entry => entry.relative)).size !== bodies.length) throw refuse("too_large", "Native history has too many or duplicate files.");
    let expanded = 0, manifestBytes = 0;
    for (const entry of bodies) {
      Object.assign(entry, await checkpointEntryInfo(entry, isCurrent));
      expanded += entry.size;
      manifestBytes += Buffer.byteLength(JSON.stringify({ path: entry.relative, size: entry.size, sha256: entry.sha256 })) + 1;
      if (manifestBytes > CARRY_LIMITS.nativeCheckpointManifestBytes) throw refuse("too_large", "Native checkpoint exceeds its manifest byte limit.");
      if (expanded > CARRY_LIMITS.nativeCheckpointExpandedBytes) throw refuse("too_large", "Native history exceeds its expanded byte limit.");
    }
    const manifest = checkpointManifest(agent, nativeId, version === undefined ? await checkpointVersion(agent, path.join(source, selected.transcript), isCurrent) : version, createdAt,
      bodies.map(entry => ({ path: entry.relative, size: entry.size, sha256: entry.sha256 })), agent === "codex" ? selected : null);
    const metadata = Buffer.from(JSON.stringify(manifest));
    if (metadata.length > CARRY_LIMITS.nativeCheckpointManifestBytes || expanded + metadata.length > CARRY_LIMITS.nativeCheckpointExpandedBytes) throw refuse("too_large", "Native checkpoint exceeds its manifest or expanded byte limit.");
    const entries = [{ name: "manifest.json", data: metadata, ...await checkpointEntryInfo({ data: metadata }, isCurrent) }, ...bodies.map(entry => ({ ...entry, name: `files/${entry.relative}` }))];
    const archive = path.join(scratch, "checkpoint.zip");
    output = await fs.promises.open(archive, "wx", 0o600);
    let offset = 0;
    const write = async (bytes, position = offset) => {
      let written = 0;
      while (written < bytes.length) {
        if (!isCurrent()) throw refuse("required_action", "Native history access changed.");
        const result = await output.write(bytes, written, bytes.length - written, position + written);
        if (!result.bytesWritten) throw refuse("file_changed", "The native checkpoint write stopped making progress.");
        written += result.bytesWritten;
      }
      return written;
    };
    const central = [];
    for (const entry of entries) {
      const start = offset, initial = zipHeaders(entry.name, entry.size, 0, entry.crc, start);
      offset += await write(initial.local); offset += await write(initial.nameBytes);
      const bodyStart = offset;
      const deflater = zlib.createDeflateRaw();
      const feeding = (async () => {
        try {
          const hash = crypto.createHash("sha256");
          let size = 0;
          for await (const bytes of checkpointChunks(entry, isCurrent)) {
            hash.update(bytes); size += bytes.length;
            await new Promise((resolve, reject) => deflater.write(bytes, error => error ? reject(error) : resolve()));
          }
          if (size !== entry.size || hash.digest("hex") !== entry.sha256) throw refuse("file_changed", "Native history changed between checkpoint reads.");
          deflater.end();
        } catch (error) { deflater.destroy(error); throw error; }
      })();
      feeding.catch(() => {});
      try { for await (const bytes of deflater) offset += await write(bytes); await feeding; }
      finally { deflater.destroy(); await feeding.catch(() => {}); }
      const final = zipHeaders(entry.name, entry.size, offset - bodyStart, entry.crc, start);
      await write(final.local, start); central.push(final.central, final.nameBytes);
    }
    const directory = Buffer.concat(central), directoryOffset = offset;
    offset += await write(directory); offset += await write(zipEnd(entries.length, directory.length, directoryOffset));
    await output.sync(); await output.close(); output = null;
    const packed = await checkpointEntryInfo({ file: archive }, isCurrent);
    return { archive, size: offset, sha256: packed.sha256, manifest, dispose };
  } catch (error) { await output?.close().catch(() => {}); dispose(); throw error; }
}

/** The line the first message in the cloud chat carries, so the agent knows where the Mac's folder went. */
/** The Mac browser's tabs worth reopening in the cloud: public http(s) pages, without a fragment, each once. A page on this machine or network means nothing there, and an address that carries a credential stays here. */
function carriedTabUrls(urls) {
  const kept = new Set();
  for (const raw of urls) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || UNREACHABLE_HOST.test(url.hostname)) continue;
    if ([...url.searchParams.keys()].some((name) => SECRET_PARAM.test(name))) continue;
    url.hash = "";
    if (url.href.length <= MAX_TAB_URL) kept.add(url.href);
  }
  return [...kept].slice(0, MAX_TABS);
}

function liftNote(lifted) {
  const folder = lifted.folder ? `"${path.basename(lifted.folder)}"` : "my folder";
  const where = lifted.folderName
    ? ` That folder is now copied to /workspace/${lifted.folderName}${lifted.workspaces?.length > 1 ? "." : "; work there, and I'll apply your changes back to my Mac."}`
    : " That folder was not copied here.";
  const transcript = lifted.contextUpdated ? ` The latest local conversation is at /workspace/${TRANSCRIPT_FOLDER}/${TRANSCRIPT_FILE}; read it first before continuing.` : lifted.mode === "transcript" ? ` Our conversation so far is at /workspace/${TRANSCRIPT_FOLDER}/${TRANSCRIPT_FILE}; read it first.` : "";
  const tabs = lifted.tabsReopened ? " The pages I had open in my Mac's browser are open in your browser." : "";
  const projects = lifted.workspaces?.length > 1
    ? ` The working folders from this conversation were copied too: ${lifted.workspaces.map(({ folder: source, name }) => `${source} → /workspace/${name}`).join("; ")}. Use the corresponding project for each path in the transcript. Each copy has .agentsky-import/README.md describing its source and repository state.` : "";
  return `(Continued from my Mac, where you worked in ${folder}.${where}${projects}${transcript}${tabs})`;
}

/**
 * Lifts a chat that ran on this Mac into a cloud thread of its own. The same
 * agent continues natively (its session files travel as a checkpoint and the
 * cloud agent resumes that exact conversation); the other agent starts from
 * the transcript, copied into its workspace. The folder goes as a copy when
 * the person asks. The local chat is kept, read-only, and links to the cloud
 * one. `syncedCopy(entry)` answers the session id of the chat's synced copy on
 * the web, if it has one: the cloud session continues that copy too, so it is
 * one chat and cannot be continued a second time. `browserTabs(chatId)` answers the addresses open in the Mac app's
 * browser for that chat; they are reopened in the cloud session's browser where the workspace has two-way browser sync,
 * and a refusal or failure there never stops the chat from moving.
 */
class CloudLift {
  constructor({ api = null, browserTabs = () => [], repos, chats, dataDir, syncedCopy = () => null, selectedInput = () => null, env = process.env, home = os.homedir(), tmpdir = os.tmpdir(), now = () => Date.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.api = api;
    this.browserTabs = browserTabs;
    this.syncedCopy = syncedCopy;
    this.selectedInput = selectedInput;
    this.repos = repos;
    this.chats = chats;
    this.dataDir = dataDir;
    this.env = env;
    this.home = home;
    this.tmpdir = tmpdir;
    this.now = now;
    this.wait = wait;
  }

  /** The platform's answer to whether this person can continue chats in the cloud; null when it is off or unreachable. */
  async available(context = {}) {
    let timer;
    try {
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 3000); });
      const body = await Promise.race([this.api.request("GET", "/threads/continue", undefined, context), late]);
      return body?.available === true ? { maxArchiveBytes: Number(body.maxArchiveBytes) || 0,
        ...(body.nativeFileReference === true && Number.isSafeInteger(body.maxNativeFileBytes) && body.maxNativeFileBytes > 0
          ? { nativeFileReference: true, maxNativeFileBytes: Math.min(body.maxNativeFileBytes, MAX_FILE_CHECKPOINT_BYTES) } : {}),
        ...(body.transcriptFileReference === true && Number.isSafeInteger(body.maxTranscriptFileBytes) && body.maxTranscriptFileBytes > 0
          ? { transcriptFileReference: true, maxTranscriptFileBytes: Math.min(body.maxTranscriptFileBytes, MAX_FILE_CHECKPOINT_BYTES) } : {}) } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  entry(chatId) {
    const entry = this.chats.listChats(this.dataDir()).find((candidate) => candidate.chatId === chatId);
    if (!entry) throw refuse("not_found", "That chat is no longer on this Mac.");
    return entry;
  }

  workspaces(entry, found, options) {
    if (!entry.folder) return [];
    const { sessionWorkspaces } = require("./import-files");
    const records = sessionTranscript(found).toString("utf8").split("\n").flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
    const primary = fs.realpathSync(entry.folder);
    const { isProtectedRoot } = require("./local-tools/protected-paths");
    const denied = () => { throw refuse("required_action", "A working folder from this chat is outside its current Mac authorization. Authorize it in Settings › This Mac before continuing in the cloud."); };
    const allowed = (folder) => !isProtectedRoot(folder) && (!options?.pathAllowed || options.pathAllowed(folder));
    const discovered = sessionWorkspaces(records, primary, this.home, allowed, denied);
    const folders = [...new Set([primary, ...discovered.map((item) => item.path).filter((folder) => primary !== folder && !primary.startsWith(`${folder}${path.sep}`))])];
    for (const folder of folders) {
      if (!allowed(folder)) denied();
    }
    const names = folders.map((folder) => path.basename(folder).replace(/[^A-Za-z0-9._ -]/g, "-").replace(/^[^A-Za-z0-9_]+/, "").replace(/\.\.+/g, ".").slice(0, 80).trim() || "project");
    return folders.map((folder, index) => ({
      folder,
      name: names.filter((name) => name === names[index]).length > 1 ? `${names[index].slice(0, 60)}-${crypto.createHash("sha256").update(folder).digest("hex").slice(0, 10)}` : names[index],
      portableContext: { harness: entry.agent, home: this.home, title: entry.title ?? null, records },
    }));
  }

  /** Exactly what would leave this Mac for each way to continue, measured before anything is sent. */
  async preview(chatId, { maxArchiveBytes, nativeFileReference = false, maxNativeFileBytes = 0 }, measuredSelection = undefined, options = undefined) {
    const entry = this.entry(chatId);
    if (entry.lifted) throw refuse("already_lifted", "This chat already continues in the cloud.");
    const nativeSelection = { dataDir: this.dataDir(), isolated: entry.nativeState === true, env: this.env, home: this.home, rolloutPath: entry.nativeRolloutPath, rolloutPaths: entry.nativeRolloutPaths, allowed: options?.isCurrent };
    const found = await sessionFilesAsync(entry.agent, entry.cliSessionId, nativeSelection);
    let packed;
    try {
      const selection = measuredSelection === undefined ? await this.selection(entry, found) : measuredSelection;
      packed = await buildCheckpointFile({ agent: entry.agent, nativeId: entry.cliSessionId, createdAt: this.now(), selection: nativeSelection, tmpdir: this.tmpdir, isCurrent: options?.isCurrent });
      const transcriptBytes = found.segments?.reduce((total, segment) => total + segment.endByte, 0) ?? fs.statSync(path.join(found.root, found.transcript)).size;
      const input = this.selectedInput(entry, options);
      let folder = null;
      if (entry.folder) {
        try {
          const workspaces = input ? [{ folder: entry.folder }] : this.workspaces(entry, found, options);
          folder = { path: entry.folder, name: null, files: 0, bytes: 0, workspaces: [] };
          for (const workspace of workspaces) {
            const packed = await this.repos.pack(workspace.folder, input ? { ...options, relativeFiles: input.files, expectedHashes: { [input.name]: input.sha } } : { ...options, portableContext: workspace.portableContext, name: workspace.name });
            try {
              folder.name ??= packed.name;
              folder.files += packed.files;
              folder.bytes += packed.size;
              folder.workspaces.push({ path: workspace.folder, name: packed.name, files: packed.files, bytes: packed.size });
            } finally { packed.dispose(); }
          }
        } catch (error) {
          folder = { path: entry.folder, error: error.message };
        }
      }
      return {
        agent: entry.agent,
        selection,
        label: harnessName(entry.agent),
        other: otherLocalHarness(entry.agent),
        otherLabel: harnessName(otherLocalHarness(entry.agent)),
        sessionFiles: found.files.map((relative) => ({ path: found.sourcePath?.(relative) ?? path.join(found.root, relative), bytes: found.byteLimits?.[relative] ?? fs.statSync(path.join(found.root, relative)).size })),
        transcript: { path: found.sourcePath?.(found.transcript) ?? path.join(found.root, found.transcript), bytes: transcriptBytes },
        archiveBytes: packed.size,
        fitsNatively: packed.size <= (nativeFileReference === true && Number.isSafeInteger(maxNativeFileBytes) && maxNativeFileBytes > 0
          ? Math.min(maxNativeFileBytes, MAX_FILE_CHECKPOINT_BYTES) : maxArchiveBytes || MAX_INLINE_CHECKPOINT_BYTES),
        folder,
      };
    } finally { packed?.dispose(); found.dispose(); }
  }

  async selection(entry, found) {
    if (!entry) throw refuse("not_found", "That chat is no longer on this Mac.");
    const owned = !found;
    found ??= await sessionFilesAsync(entry.agent, entry.cliSessionId, { dataDir: this.dataDir(), isolated: entry.nativeState === true, env: this.env, home: this.home, rolloutPath: entry.nativeRolloutPath, rolloutPaths: entry.nativeRolloutPaths });
    try {
      const reader = new TranscriptReader({ harness: entry.agent, sessionId: entry.cliSessionId, file: path.join(found.root, found.transcript), segments: found.segments?.map(segment => ({ ...segment, path: path.join(found.root, segment.path) })) });
      await reader.readAsync();
      const model = entry.model || reader.conversation.model;
      const effort = entry.effort || reader.conversation.effort;
      if (typeof model !== "string" || !model.trim() || model.startsWith("<")) throw refuse("transfer_model_unknown", "Choose a model for this local chat, then try again. Its current model could not be confirmed; nothing was moved or stopped.");
      return { model, effort: effort || null };
    } finally { if (owned) found.dispose(); }
  }

  /** Continues the chat in the cloud on `agentType` (its own agent natively, the other from its transcript); answers the new thread. */
  async lift(chatId, { agentType, copyFolder, cancelled = () => false, onCreated = () => {}, context = {}, selection = null, options = undefined, tabs = undefined, availability = null }) {
    const entry = this.entry(chatId);
    const transferOptions = { ...options, isCurrent: () => !cancelled() && (options?.isCurrent?.() ?? true) };
    if (entry.lifted) return entry.lifted;
    if (agentType !== entry.agent && agentType !== otherLocalHarness(entry.agent)) throw refuse("unsupported_agent", "Choose Claude Code or Codex to continue with.");
    const nativeSelection = { dataDir: this.dataDir(), isolated: entry.nativeState === true, env: this.env, home: this.home, rolloutPath: entry.nativeRolloutPath, rolloutPaths: entry.nativeRolloutPaths, allowed: transferOptions.isCurrent };
    const found = await sessionFilesAsync(entry.agent, entry.cliSessionId, nativeSelection);
    let packed;
    try {
      const transcriptPath = path.join(found.root, found.transcript);
      const native = agentType === entry.agent;
      const previous = entry.liftRequest;
      const fileBacked = native && (previous?.nativeFile === true || !previous && availability?.nativeFileReference === true);
      const transcriptFileBacked = !native && (previous?.transcriptFile === true || !previous && availability?.transcriptFileReference === true);
      const version = fileBacked || transcriptFileBacked ? await checkpointVersion(entry.agent, transcriptPath, transferOptions.isCurrent) : harnessVersion(entry.agent, transcriptPath);
      const { model, effort } = native ? selection ?? await this.selection(entry, found) : { model: null, effort: null };
      const selected = this.selectedInput(entry, options);
      const input = previous?.input ?? selected;
      if (selected && previous && !previous.input) throw refuse("transfer_input_missing", "This older meeting transfer has no recorded input baseline. Review its existing cloud chat.");
      if (input && !copyFolder) throw refuse("transfer_input_required", "The selected meeting document must accompany its follow-up.");
      const actorId = context.actorId;
      if (typeof actorId !== "string" || !actorId) throw refuse("transfer_owner_required", "Confirm your signed-in account before continuing this cloud transfer.");
      const workspace = context.workspace ?? null;
      if (previous && (previous.actorId !== actorId || previous.workspace !== workspace)) {
        throw refuse("transfer_owner_changed", "Switch back to the account and workspace this move started in to finish it.");
      }
      const title = (entry.title || this.firstWords(chatId))?.slice(0, 120);
      const source = { harness: entry.agent, nativeSessionId: entry.cliSessionId, harnessVersion: version };
      let transcriptBytes;
      const transcript = () => transcriptBytes ??= sessionTranscript(found);
      const mirrorSessionId = previous?.mirrorSessionId ?? this.syncedCopy(entry) ?? null;
      const returnSessionId = native && typeof entry.landed?.sessionId === "string" && NATIVE_ID.test(entry.landed.sessionId) ? entry.landed.sessionId : null;
      const payloadAt = async (requestedAt) => {
        if (fileBacked) {
          packed?.dispose();
          packed = await buildCheckpointFile({ agent: entry.agent, nativeId: entry.cliSessionId, version, createdAt: Date.parse(requestedAt), selection: nativeSelection, tmpdir: this.tmpdir, isCurrent: transferOptions.isCurrent });
          const limit = availability?.nativeFileReference === true && Number.isSafeInteger(availability.maxNativeFileBytes) && availability.maxNativeFileBytes > 0
            ? Math.min(availability.maxNativeFileBytes, MAX_FILE_CHECKPOINT_BYTES) : MAX_FILE_CHECKPOINT_BYTES;
          if (packed.size > limit) throw refuse("transfer_checkpoint_too_large", "This conversation exceeds the cloud's native checkpoint limit. Nothing was moved.");
          return { native: { sha256: packed.sha256, size: packed.size } };
        }
        if (native) {
          const { archive } = buildCheckpoint({ agent: entry.agent, nativeId: entry.cliSessionId, version, createdAt: Date.parse(requestedAt), ...found });
          if (archive.length > MAX_INLINE_CHECKPOINT_BYTES) throw refuse("transfer_checkpoint_too_large", "This cloud version cannot receive this conversation yet. Nothing was moved.");
          return { native: { archive: archive.toString("base64") } };
        }
        if (transcriptFileBacked) {
          packed?.dispose();
          packed = await buildTranscriptFile({ agent: entry.agent, nativeId: entry.cliSessionId, selection: nativeSelection, tmpdir: this.tmpdir, isCurrent: transferOptions.isCurrent });
          const limit = availability?.transcriptFileReference === true && Number.isSafeInteger(availability.maxTranscriptFileBytes) && availability.maxTranscriptFileBytes > 0 ? Math.min(availability.maxTranscriptFileBytes, MAX_FILE_CHECKPOINT_BYTES) : MAX_FILE_CHECKPOINT_BYTES;
          if (packed.size > limit) throw refuse("transfer_checkpoint_too_large", "The complete transcript exceeds the cloud's file limit. Nothing was moved.");
          return { transcript: { path: `/workspace/${TRANSCRIPT_FOLDER}/${TRANSCRIPT_FILE}`, sha256: packed.sha256, bytes: packed.size, source: packed.source, redactions: packed.redactions } };
        }
        return { transcript: { path: `/workspace/${TRANSCRIPT_FOLDER}/${TRANSCRIPT_FILE}`, sha256: crypto.createHash("sha256").update(transcript()).digest("hex"), bytes: transcript().length } };
      };
      const candidateAt = previous?.requestedAt ?? new Date(Math.floor(this.now() / 1000) * 1000).toISOString();
      const candidate = { agentType, ...(title ? { title } : {}), source, ...await payloadAt(candidateAt),
        ...(model ? { llm: model } : {}), ...(effort ? { reasoningEffort: effort } : {}),
        ...(mirrorSessionId ? { mirrorSessionId } : {}),
        ...(returnSessionId ? { returnSessionId } : {}) };
      const fingerprint = (body) => crypto.createHash("sha256").update(JSON.stringify({ body, copyFolder: Boolean(copyFolder), folder: copyFolder ? entry.folder ?? null : null, ...(input ? { input } : {}) })).digest("hex");
      const same = previous?.snapshot === fingerprint(candidate);
      const reuseMirror = previous && !same && Boolean(previous.mirrorSessionId);
      let recovered = null;
      if (reuseMirror) {
        try {
          recovered = await this.recoverRequest(previous, context, cancelled);
        } catch (error) {
          if (error.unadmittedRequestId !== previous.requestId) throw error;
          if (cancelled()) return null;
          return this.lift(chatId, { agentType, copyFolder, cancelled, onCreated, context, selection, options, tabs, availability });
        }
        if (!recovered) return null;
        this.chats.updateChat(this.dataDir(), chatId, { liftRequest: { ...previous, target: recovered } });
        if (previous.agentType !== agentType || (previous.model ?? null) !== model || (previous.effort ?? null) !== effort) {
          // No turn was sent by this rejected attempt. An independent interrupt
          // could arrive after an explicit retry has resumed this same child.
          throw Object.assign(refuse("transfer_selection_changed", "This chat already continues in the cloud. Open it there to change the agent or model."), { existingContinuation: recovered });
        }
      } else if (previous && !same) {
        try {
          await this.retireRequest(previous, context, cancelled);
        } catch (error) {
          if (error.unadmittedRequestId !== previous.requestId) throw error;
          if (cancelled()) return null;
          return this.lift(chatId, { agentType, copyFolder, cancelled, onCreated, context, selection, options, tabs, availability });
        }
        if (cancelled()) return null;
      }
      const requestedAt = same || reuseMirror ? previous.requestedAt : new Date(Math.floor(this.now() / 1000) * 1000).toISOString();
      const payload = same || requestedAt === candidateAt ? candidate : { ...candidate, ...await payloadAt(requestedAt) };
      const request = same || reuseMirror ? previous : { requestId: crypto.randomUUID(), requestedAt, agentType, native, model, effort, mirrorSessionId, actorId, workspace, snapshot: fingerprint(payload), ...(fileBacked ? { nativeFile: true } : {}), ...(transcriptFileBacked ? { transcriptFile: true } : {}), ...(input ? { input } : {}) };
      const contextUpdated = reuseMirror || request.contextUpdated === true;
      if (contextUpdated) request.contextUpdated = true;
      let wirePayload = payload;
      if ((fileBacked || transcriptFileBacked) && !recovered) {
        const assert = () => { if (!transferOptions.isCurrent()) throw refuse("required_action", "Mac authorization changed before the checkpoint was sent."); context.signal?.throwIfAborted(); };
        const fileId = request.checkpoint?.fileId ?? await uploadPersonalFile(this.api, packed, `${entry.agent}-session`, fileBacked ? "application/zip" : "application/x-ndjson", {
          assert,
          options: workspace => { assert(); return { ...context, workspace }; },
          fetch: async (url, init) => { assert(); const answer = await this.api.send(url, { ...init, signal: context.signal }); assert(); return answer; },
        });
        assert();
        request.checkpoint = { sha256: packed.sha256, size: packed.size, fileId };
        wirePayload = fileBacked ? { ...payload, native: { file_id: fileId } } : { ...payload, transcript: { ...payload.transcript, file_id: fileId } };
      }
      const body = { requestId: request.requestId, requestedAt: request.requestedAt, ...wirePayload };
      if (!same && !reuseMirror) {
        const file = this.requestFile(request.requestId);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
        this.chats.updateChat(this.dataDir(), chatId, { liftRequest: request });
        if (previous) fs.rmSync(this.requestFile(previous.requestId), { force: true });
      }
      const stopped = () => {
        if (!cancelled()) return false;
        if (!this.chats.listChats(this.dataDir()).some((chat) => chat.liftRequest?.requestId === request.requestId)) fs.rmSync(this.requestFile(request.requestId), { force: true });
        return true;
      };
      let created = recovered ? { playgroundId: recovered.threadId, sessionId: recovered.sessionId, mode: previous.native ? "native" : "transcript" } : null;
      for (let attempt = 0; !created; attempt += 1) {
        if (stopped()) return null;
        try {
          created = await this.api.request("POST", "/threads/continue", body, context);
        } catch (error) {
          this.discardUnadmittedRequest(request, error);
          if (stopped()) return null;
          if (error.code !== "continue_pending" || attempt >= PENDING_ATTEMPTS) throw error;
          await this.wait(2000);
        }
      }
      request.target = { threadId: created.playgroundId, sessionId: created.sessionId };
      const current = this.chats.listChats(this.dataDir()).find((chat) => chat.chatId === chatId);
      if (current?.liftRequest?.requestId !== request.requestId) {
        await this.api.request("POST", `/threads/${encodeURIComponent(created.playgroundId)}/interrupt`, {}, { ...context, signal: AbortSignal.timeout(3000) });
        fs.rmSync(this.requestFile(request.requestId), { force: true });
        return null;
      }
      this.chats.updateChat(this.dataDir(), chatId, { liftRequest: request });
      onCreated(request.target);
      if (stopped()) return null;
      const tabsReopened = await this.reopenTabs(created.sessionId, tabs ?? this.browserTabs(chatId), context);
      if (stopped()) return null;
      if ((!native || contextUpdated) && !transcriptFileBacked) await this.importFile(created.sessionId, transcript(), context, transferOptions);
      if (stopped()) return null;
      let folderName = null;
      const workspaces = [];
      if (copyFolder && entry.folder) {
        const selected = input ? [{ folder: entry.folder }] : this.workspaces(entry, found, transferOptions);
        for (const workspace of selected) {
          if (stopped()) return null;
          const key = crypto.createHash("sha256").update(workspace.folder).digest("hex");
          const resume = {
            read: () => request.workspaceUploads?.[key],
            save: (upload) => {
              const current = this.entry(chatId);
              if (current.liftRequest?.requestId !== request.requestId) throw refuse("required_action", "This continuation changed while the folder was uploading.");
              request.workspaceUploads = { ...request.workspaceUploads, [key]: upload };
              this.chats.updateChat(this.dataDir(), chatId, { liftRequest: request });
            },
          };
          const imported = await this.repos.importFolder({ folder: workspace.folder, sessionId: created.sessionId, context }, input ? { ...transferOptions, relativeFiles: input.files, expectedHashes: { [input.name]: input.sha } } : { ...transferOptions, portableContext: workspace.portableContext, name: workspace.name, resume });
          folderName ??= imported.name;
          workspaces.push({ folder: workspace.folder, name: imported.name });
        }
      }
      if (stopped()) return null;
      const lifted = {
        threadId: created.playgroundId, sessionId: created.sessionId, mode: created.mode, agentType,
        at: new Date(this.now()).toISOString(), folder: entry.folder ?? null, folderName, notePending: true,
        ...(workspaces.length > 1 ? { workspaces } : {}),
        ...(input ? { input } : {}),
        ...(tabsReopened ? { tabsReopened: true } : {}),
        ...(contextUpdated ? { reusedContinuation: true, continuationReason: "local_context_updated", contextUpdated: true } : {}),
      };
      this.chats.updateChat(this.dataDir(), chatId, { lifted, liftRequest: null });
      fs.rmSync(this.requestFile(request.requestId), { force: true });
      return lifted;
    } finally { packed?.dispose(); found.dispose(); }
  }

  async reopenTabs(sessionId, tabs, context) {
    const urls = carriedTabUrls(tabs);
    if (!urls.length || !this.api) return false;
    try {
      await this.api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/browser-tabs`, { urls }, { workspace: context.workspace, bearerToken: context.bearerToken, signal: AbortSignal.timeout(10_000) });
      return true;
    } catch {
      return false;
    }
  }

  requestFile(requestId) {
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(requestId ?? "")) throw refuse("invalid_request_id", "The last move to the cloud didn't finish, so this chat can't move yet. Keep working here.");
    return path.join(this.dataDir(), "local-chats", "lifts", `${requestId}.json`);
  }

  discardUnadmittedRequest(request, error) {
    if (!request || request.target || error.status !== 400 || error.code !== "invalid_request") return false;
    const current = this.chats.listChats(this.dataDir()).find((chat) => chat.liftRequest?.requestId === request.requestId);
    if (!current || current.liftRequest.target) return false;
    this.chats.updateChat(this.dataDir(), current.chatId, { liftRequest: null });
    fs.rmSync(this.requestFile(request.requestId), { force: true });
    return true;
  }

  async cleanupRequest(chatId) {
    const request = this.chats.listChats(this.dataDir()).find((chat) => chat.chatId === chatId)?.liftRequest;
    if (request) fs.rmSync(this.requestFile(request.requestId), { force: true });
  }

  async interruptTarget(target, context) {
    await this.api.request("POST", `/threads/${encodeURIComponent(target.threadId)}/interrupt`, {}, { ...context, signal: AbortSignal.timeout(3000) });
  }

  async recoverRequest(request, context, cancelled) {
    if (request.target) return request.target;
    const file = this.requestFile(request.requestId);
    if (!fs.existsSync(file)) throw refuse("transfer_recovery_required", "The last move to the cloud didn't finish, so this chat can't move yet. Keep working here.");
    const body = JSON.parse(fs.readFileSync(file, "utf8"));
    for (let attempt = 0; ; attempt += 1) {
      if (cancelled()) return null;
      try {
        const created = await this.api.request("POST", "/threads/continue", body, context);
        return { threadId: created.playgroundId, sessionId: created.sessionId };
      } catch (error) {
        if (this.discardUnadmittedRequest(request, error)) error.unadmittedRequestId = request.requestId;
        if (error.code !== "continue_pending" || attempt >= PENDING_ATTEMPTS) throw error;
        await this.wait(2000);
      }
    }
  }

  async retireRequest(request, context, cancelled) {
    const target = await this.recoverRequest(request, context, cancelled);
    if (target) await this.interruptTarget(target, context);
  }

  firstWords(chatId) {
    if (typeof this.chats.readHistory !== "function" || typeof this.chats.deriveTitle !== "function") return null;
    const derived = this.chats.deriveTitle(this.chats.readHistory(this.dataDir(), chatId));
    return derived === "Local chat" ? null : derived;
  }

  async importFile(sessionId, file, context, options) {
    const scratch = fs.mkdtempSync(path.join(this.tmpdir, "agentsky-lift-"));
    const folder = path.join(scratch, TRANSCRIPT_FOLDER);
    try {
      fs.mkdirSync(folder);
      if (Buffer.isBuffer(file)) fs.writeFileSync(path.join(folder, TRANSCRIPT_FILE), file);
      else fs.copyFileSync(file, path.join(folder, TRANSCRIPT_FILE));
      await this.repos.importFolder({ folder, sessionId, context }, options ? { isCurrent: options.isCurrent } : undefined);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }

  /** The local chat lifted into `threadId`, when its note has not yet gone with a message. */
  pendingNote(threadId) {
    const entry = this.chats.listChats(this.dataDir()).find((candidate) => candidate.lifted?.threadId === threadId && candidate.lifted.notePending);
    return entry ? { chatId: entry.chatId, note: liftNote(entry.lifted) } : null;
  }

  /** Records that the note went with the cloud chat's first message. */
  noteSent(chatId) {
    const entry = this.entry(chatId);
    if (entry.lifted) this.chats.updateChat(this.dataDir(), chatId, { lifted: { ...entry.lifted, notePending: false } });
  }
}

module.exports = { CloudLift, sessionFiles, codexSessionFiles, codexSessionFilesAsync, regularFiles, selectedSessionFolder, firstLine, harnessVersion, buildCheckpoint, buildCheckpointFile, buildTranscriptFile, MAX_FILE_CHECKPOINT_BYTES, carriedTabUrls, liftNote, zip, crc32 };

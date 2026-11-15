"use strict";

/**
 * Local transcript store for chats that run on this Mac.
 *
 * Writes each event as a JSONL line to userData/local-chats/<chatId>.jsonl.
 * The sidebar reads the index to list "On this Mac" chats.
 */

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { promptBody } = require("./import-redact");

const DIR_NAME = "local-chats";
const PAGE_BYTES = 1024 * 1024;
const PAGE_CHUNK = 256 * 1024;
const LF = 0x0a;

function chatsDir(dataDir) {
  return path.join(dataDir, DIR_NAME);
}

function chatFile(dataDir, chatId) {
  return path.join(chatsDir(dataDir), `${chatId}.jsonl`);
}

function indexFile(dataDir) {
  return path.join(chatsDir(dataDir), "index.json");
}

function ensureDir(dataDir) {
  fs.mkdirSync(chatsDir(dataDir), { recursive: true });
}

// ── Chat index ────────────────────────────────────────────────────────────────

function readIndex(dataDir, { strict = false } = {}) {
  try {
    const entries = JSON.parse(fs.readFileSync(indexFile(dataDir), "utf8"));
    if (strict && (!Array.isArray(entries) || entries.some(entry => !entry || typeof entry !== "object" || Array.isArray(entry)))) throw new Error("Invalid local chat index");
    return entries;
  } catch (error) {
    if (strict && error.code !== "ENOENT") throw new Error("Your chats on this Mac could not be searched. Quit and reopen AgentSky.");
    return [];
  }
}

function readIndexForMutation(dataDir) {
  try { return readIndex(dataDir, { strict: true }); }
  catch { throw new Error("Your chats on this Mac could not be read. Quit and reopen AgentSky."); }
}

function writeIndex(dataDir, entries) {
  ensureDir(dataDir);
  const file = indexFile(dataDir);
  const temporary = `${file}.${randomUUID()}.tmp`;
  const descriptor = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(descriptor, JSON.stringify(entries));
      fs.fchmodSync(descriptor, 0o600);
    } finally { fs.closeSync(descriptor); }
    fs.renameSync(temporary, file);
  } finally {
    try { fs.unlinkSync(temporary); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

/**
 * List all "On this Mac" chats, newest first.
 * @returns {{ chatId, agent, folder, title, updatedAt, cliSessionId }[]}
 */
function listChats(dataDir, options) {
  return readIndex(dataDir, options)
    .map((entry) => (entry.title?.startsWith("<app_context>") ? { ...entry, title: "Meeting follow-up" } : entry))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

/**
 * Create a new local chat entry and return its chatId.
 * Pass `chatId` to use a pre-generated id (idempotent: does nothing if it already exists).
 * `workspace` is the workspace selected when the chat starts ("" for the person's own); the chat syncs there.
 */
function createChat(dataDir, { agent, folder, workspace, ownerUserId, ownerCredentialId, chatId: providedId } = {}) {
  const chatId = providedId ?? randomUUID();
  const entries = readIndexForMutation(dataDir);
  if (entries.find((e) => e.chatId === chatId)) return chatId;
  const entry = { chatId, agent, folder, title: null, updatedAt: Date.now(), cliSessionId: null, ...(typeof ownerUserId === "string" && ownerUserId ? { ownerUserId } : {}), ...(!ownerUserId && typeof ownerCredentialId === "string" && ownerCredentialId ? { ownerCredentialId } : {}), ...(typeof workspace === "string" ? { workspace } : {}) };
  entries.push(entry);
  writeIndex(dataDir, entries);
  return chatId;
}

/** Upgrade only newly credential-bound chats after the same saved credential is verified. */
function bindCredentialOwner(dataDir, credentialId, userId) {
  if (!credentialId || !userId) return;
  const entries = readIndexForMutation(dataDir);
  let changed = false;
  for (const entry of entries) {
    if (entry.ownerUserId || entry.ownerCredentialId !== credentialId) continue;
    entry.ownerUserId = userId;
    delete entry.ownerCredentialId;
    changed = true;
  }
  if (changed) writeIndex(dataDir, entries);
}

/**
 * Update the index entry for a chat (e.g. after receiving a cliSessionId or title).
 */
function updateChat(dataDir, chatId, patch) {
  const entries = readIndexForMutation(dataDir);
  const idx = entries.findIndex((e) => e.chatId === chatId);
  if (idx === -1) return;
  entries[idx] = { ...entries[idx], ...patch, updatedAt: Date.now() };
  writeIndex(dataDir, entries);
}

/**
 * Read the full event history for a local chat.
 * @returns {{ event, at }[]}
 */
function readHistory(dataDir, chatId) {
  const file = chatFile(dataDir, chatId);
  try {
    const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
    const records = [];
    for (const line of lines) {
      try { records.push(JSON.parse(line)); } catch { /* skip corrupt or partial line */ }
    }
    return records;
  } catch {
    return [];
  }
}

async function readBack(file, end, maxBytes) {
  const chunks = [];
  let start = end;
  while (start > 0) {
    const length = Math.min(PAGE_CHUNK, start);
    const chunk = Buffer.allocUnsafe(length);
    await file.read(chunk, 0, length, start - length);
    start -= length;
    chunks.unshift(chunk);
    const newline = chunk.indexOf(LF);
    if (end - start >= maxBytes && newline >= 0 && start + newline < end - 1) break;
  }
  return { bytes: Buffer.concat(chunks), start };
}

async function parseLines(bytes, from, base) {
  const records = [];
  let cursor = from;
  let sinceYield = 0;
  while (cursor < bytes.length) {
    const found = bytes.indexOf(LF, cursor);
    const stop = found < 0 ? bytes.length : found;
    try {
      const record = JSON.parse(bytes.toString("utf8", cursor, stop));
      if (record?.event) records.push({ ...record, offset: base + cursor });
    } catch { /* skip corrupt or partial line */ }
    sinceYield += stop - cursor;
    cursor = stop + 1;
    if (sinceYield >= PAGE_CHUNK) {
      sinceYield = 0;
      await new Promise(setImmediate);
    }
  }
  return records;
}

/**
 * Reads a chat's history newest-first without blocking: the complete lines
 * ending at `before` (a byte offset; the end of the file when null) back to
 * about `maxBytes`, oldest first. Each record carries its byte `offset`.
 * `earlier` is the offset to read before next, null at the start of the file.
 * @returns {Promise<{ records: { event, at, offset }[], earlier: number | null }>}
 */
async function readPage(dataDir, chatId, { before = null, maxBytes = PAGE_BYTES } = {}) {
  let file;
  try {
    file = await fs.promises.open(chatFile(dataDir, chatId), "r");
  } catch {
    return { records: [], earlier: null };
  }
  try {
    const { size } = await file.stat();
    const { bytes, start } = await readBack(file, before === null ? size : Math.min(before, size), maxBytes);
    const from = start === 0 ? 0 : bytes.indexOf(LF) + 1;
    return { records: await parseLines(bytes, from, start), earlier: start + from > 0 ? start + from : null };
  } finally {
    await file.close();
  }
}

/**
 * Append one event to a chat's JSONL file. Returns the time it was recorded.
 */
function appendEvent(dataDir, chatId, event) {
  ensureDir(dataDir);
  const record = { event, at: new Date().toISOString() };
  fs.appendFileSync(chatFile(dataDir, chatId), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  const entry = event.type === "user.message" ? readIndexForMutation(dataDir).find((chat) => chat.chatId === chatId) : null;
  updateChat(dataDir, chatId, entry && !entry.title ? { title: deriveTitle([record]) } : {});
  return record.at;
}

/**
 * Derive a chat title from the first user-visible text in its event history.
 * Cuts at a word boundary around 60 characters and adds an ellipsis; never
 * includes markdown fences or newlines.
 */
function deriveTitle(history) {
  const textOf = (event) => event.text ?? (event.parts ?? event.content ?? []).find((b) => b?.type === "text" && b.text)?.text;
  for (const kind of ["user.message", "agent.message"]) {
    for (const { event } of history) {
      const raw = event?.type === kind ? textOf(event) : null;
      if (!raw) continue;
      const text = promptBody(raw)
        .replace(/<app_context>[\s\S]*?(<\/app_context>|$)/g, "")
        .replace(/```[\s\S]*?```/g, "")
        .replace(/`[^`\n]*`/g, "")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/(\*\*|__)(.*?)\1/g, "$2")
        .replace(/(\*|_)(.*?)\1/g, "$2")
        .replace(/\s+/g, " ")
        .trim();
      if (!text) continue;
      if (text.length <= 60) return text;
      const head = text.slice(0, 60);
      const space = head.lastIndexOf(" ");
      return `${(space > 20 ? head.slice(0, space) : head).trimEnd()}…`;
    }
  }
  return "Local chat";
}

/**
 * Delete a local chat's transcript file and index entry.
 */
function deleteChat(dataDir, chatId) {
  const entries = readIndexForMutation(dataDir);
  const file = chatFile(dataDir, chatId);
  try { fs.unlinkSync(file); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  writeIndex(dataDir, entries.filter((e) => e.chatId !== chatId));
}

/**
 * Rename a local chat in the index.
 */
function renameChat(dataDir, chatId, title) {
  updateChat(dataDir, chatId, { title: title.trim() || null });
}

/** Search only registered App transcripts allowed by the current local read scope, in bounded resumable pages. */
async function searchChats(dataDir, { q, cursor = null, limit = 20 } = {}, scope = {}) {
  const { createHash } = require("node:crypto");
  const { redactPlainText } = require("./import-redact");
  const query = String(q ?? "").trim();
  if (query.length > 512) throw new Error("Search is at most 512 characters.");
  const needle = /^".+"$/.test(query) ? query.slice(1, -1) : query;
  if (needle.length < 3 && !(needle.length === 2 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(needle))) return { results: [], nextCursor: null, partial: false, reasons: [] };
  if (typeof scope.allowed !== "function" || typeof scope.isCurrent !== "function") throw new Error("Local chat read scope is required.");
  const fingerprint = createHash("sha256").update(JSON.stringify([query, scope.identity])).digest("hex");
  let position = { chat: 0, offset: 0, skip: false };
  if (cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (decoded.fingerprint !== fingerprint || !Number.isSafeInteger(decoded.chat) || decoded.chat < 0 || !Number.isSafeInteger(decoded.offset) || decoded.offset < 0 || typeof decoded.skip !== "boolean") throw Error();
      position = decoded;
    } catch { throw new Error("This local search cursor no longer matches the current account, workspace or query."); }
  }
  // Newest first, as the rail lists them: a page reads at most 50 chats and 512 KB, so oldest-first never reached
  // today's chats in a long history.
  const recency = entry => Number(entry.updatedAt ?? entry.createdAt) || 0;
  const eligible = () => listChats(dataDir, { strict: true }).filter(entry => /^[a-zA-Z0-9_-]{1,200}$/.test(entry.chatId) && scope.allowed(entry))
    .map((entry, index) => ({ entry, index })).sort((a, b) => recency(b.entry) - recency(a.entry) || a.index - b.index).map(({ entry }) => entry);
  const digest = entries => createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  const chats = eligible();
  if (!chats.length) return { results: [], nextCursor: null, partial: false, reasons: [] };
  const snapshot = digest(chats);
  if (cursor && position.snapshot !== snapshot) throw new Error("Local chats changed. Search again for current results.");
  // Only a chat that could not be read makes the results incomplete: an oversized line is a tool result (a screenshot),
  // never a message, and a half-written last line is a chat still running.
  const reasons = new Set(), results = [];
  const maximum = Math.min(50, Math.max(1, Number.isInteger(limit) ? limit : 20));
  let budget = 8 * 1024 * 1024, events = 0, visited = 0;
  const current = () => { scope.signal?.throwIfAborted(); if (!scope.isCurrent()) throw new Error("Local search access changed. Search again."); };
  current();
  const realRoot = await fs.promises.realpath(dataDir);
  const realChats = await fs.promises.realpath(chatsDir(dataDir)).catch(() => null);
  if (realChats !== path.join(realRoot, DIR_NAME)) throw new Error("The App transcript directory is unavailable.");
  while (position.chat < chats.length && budget > 0 && events < 5000 && visited < 50 && results.length < maximum) {
    const entry = chats[position.chat]; visited++;
    let file;
    try {
      file = await fs.promises.open(chatFile(dataDir, entry.chatId), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const stat = await file.stat();
      if (!stat.isFile()) throw new Error("Not a transcript file");
      const expected = path.join(realRoot, DIR_NAME, `${entry.chatId}.jsonl`);
      const actual = await fs.promises.realpath(chatFile(dataDir, entry.chatId));
      const named = await fs.promises.lstat(expected);
      if (actual !== expected || !named.isFile() || named.dev !== stat.dev || named.ino !== stat.ino || await fs.promises.realpath(chatsDir(dataDir)) !== realChats) throw new Error("The App transcript identity changed.");
      let pending = Buffer.alloc(0), consumed = position.offset, offset = position.offset, skip = position.skip, matched = false;
      while (offset < stat.size && budget > 0 && events < 5000 && !matched) {
        current();
        const bytes = Buffer.alloc(Math.min(64 * 1024, budget));
        const read = await file.read(bytes, 0, bytes.length, offset);
        if (!read.bytesRead) break;
        offset += read.bytesRead; budget -= read.bytesRead;
        pending = Buffer.concat([pending, bytes.subarray(0, read.bytesRead)]);
        let newline;
        while ((newline = pending.indexOf(10)) >= 0 && events < 5000) {
          const line = pending.subarray(0, newline); pending = pending.subarray(newline + 1); consumed += newline + 1; events++;
          if (skip || line.length > 128 * 1024) { skip = false; reasons.add("oversized_event"); continue; }
          let record;
          try { record = JSON.parse(line.toString("utf8")); } catch { reasons.add("unreadable_event"); continue; }
          const event = record?.event;
          if (!["user.message", "agent.message"].includes(event?.type)) continue;
          const parts = event.content ?? event.parts;
          const raw = typeof event.text === "string" ? event.text : Array.isArray(parts) ? parts.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text).join("\n") : "";
          const text = redactPlainText(raw).text, at = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase());
          if (at < 0) continue;
          results.push({ id: entry.chatId, chatId: entry.chatId, kind: "local", title: entry.title || "Local chat", messageId: typeof event.id === "string" ? event.id : null, snippet: text.slice(Math.max(0, at - 48), at + needle.length + 160), updatedAt: entry.updatedAt });
          matched = true; break;
        }
        if (!matched && pending.length > 128 * 1024) { consumed += pending.length; pending = Buffer.alloc(0); skip = true; reasons.add("oversized_event"); }
      }
      if (offset >= stat.size && pending.length && !matched) reasons.add("unreadable_event");
      if (matched || consumed >= stat.size || offset >= stat.size && events < 5000) position = { chat: position.chat + 1, offset: 0, skip: false };
      else position = { chat: position.chat, offset: consumed, skip };
    } catch (error) {
      current(); reasons.add("unreadable_chat"); position = { chat: position.chat + 1, offset: 0, skip: false };
    } finally { await file?.close(); }
    current();
  }
  current();
  const verified = eligible();
  if (digest(verified) !== snapshot) throw new Error("Local chats changed. Search again for current results.");
  const projected = results.map(hit => ({ ...hit, ...(scope.project?.(verified.find(entry => entry.chatId === hit.chatId)) || {}) }));
  return { results: projected, nextCursor: position.chat < chats.length ? Buffer.from(JSON.stringify({ ...position, fingerprint, snapshot })).toString("base64url") : null, partial: reasons.has("unreadable_chat"), reasons: [...reasons] };
}

/** Bind the same search owner to a physical window or an existing revocable host folder grant. */
function createSearchReader({ dataDir, identity, visible = () => true, syncedThread = () => null }) {
  const requests = new Map();
  const read = async (input = {}, permit = null) => {
    const original = identity();
    const captured = { ...original, ...(permit ? { workspace: permit.authorization?.workspace || "" } : {}) };
    if (permit && (typeof permit.isCurrent !== "function" || typeof permit.pathAllowed !== "function" || !permit.authorization || permit.authorization.ownerId !== captured.ownerUserId || (permit.authorization.workspace || "") !== captured.workspace)) throw new Error("Current workspace and folder authorization is required for local search.");
    const isCurrent = () => JSON.stringify(identity()) === JSON.stringify(original) && (!permit || permit.isCurrent());
    const allowed = entry => visible(entry) && ((entry.ownerUserId ? entry.ownerUserId === captured.ownerUserId && (entry.workspace || "") === captured.workspace : entry.ownerCredentialId ? entry.ownerCredentialId === captured.ownerCredentialId && (entry.workspace || "") === captured.workspace : true)) && (!permit || (entry.workspace || "") === captured.workspace && typeof entry.folder === "string" && permit.pathAllowed(entry.folder));
    const requestId = typeof input.requestId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(input.requestId) ? input.requestId : null;
    const controller = new AbortController();
    if (requestId) { requests.get(requestId)?.abort(); requests.set(requestId, controller); }
    try {
      const page = await searchChats(dataDir(), input, { identity: [captured, permit?.authorization ?? null], isCurrent, allowed, signal: controller.signal, project: entry => ({ syncedThreadId: syncedThread(entry) }) });
      return page;
    } finally { if (requestId && requests.get(requestId) === controller) requests.delete(requestId); }
  };
  read.cancel = requestId => { requests.get(requestId)?.abort(); };
  return read;
}

module.exports = { bindCredentialOwner, createSearchReader, searchChats, listChats, createChat, updateChat, deleteChat, renameChat, readHistory, readPage, appendEvent, deriveTitle };

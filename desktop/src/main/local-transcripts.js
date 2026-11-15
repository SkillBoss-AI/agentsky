"use strict";

/**
 * Reads the conversations Claude Code and Codex record on this Mac — the
 * person's own terminal runs and the app's local chats alike, since both run
 * the same CLI — and turns them into the platform's messages (`@agent/spec`'s
 * `{id, role, created_at, parts}`), so a mirror of one reads like any other
 * chat. A reader is fed a file's new bytes as it grows; it never rereads what
 * it already took, and a message it has already shown keeps its id while a
 * turn adds to it.
 *
 * Pure apart from the file reads in `discover` and `TranscriptReader.read`.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promptTitleLine } = require("./import-redact");
const { recordedEnvironment } = require("./local-environment");

const TEXT_MAX = 64 * 1024;
const TOOL_MAX = 16 * 1024;
const MESSAGE_MAX = 384 * 1024;
const MESSAGE_ROOM = MESSAGE_MAX / 8;
const PAGE_PARTS = 1_500;
const RESULT_KEEP = 512;
const LINE_MAX = 8 * 1024 * 1024;
const READ_CHUNK = 1024 * 1024;
/** Bump when parsing changes the messages a transcript yields, so LocalSync reads unchanged files again. */
const TRANSCRIPT_FORMAT = 2;
const SCAN_SLICE_MS = 16;

/** What Codex writes in the person's place before their words, never typed by them. */
const CODEX_PREAMBLES = ["<environment_context>", "<user_instructions>", "<permissions instructions>", "# AGENTS.md instructions", "<INSTRUCTIONS>", "<external_codex_apps_open_page>"];
const SYSTEM_BLOCKS = /<(system-reminder|local-command-stdout|local-command-stderr|command-message|command-args|task-notification)>[\s\S]*?<\/\1>/g;

function roots(env = process.env, home = os.homedir()) {
  const codex = env.CODEX_HOME || path.join(home, ".codex");
  return {
    claude: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects"),
    codex: [path.join(codex, "sessions"), path.join(codex, "archived_sessions")],
  };
}

function cut(text, max) {
  const value = String(text ?? "").replace(/\u0000/g, "");
  return value.length > max ? `${value.slice(0, max)}\n…[cut on this Mac: ${value.length - max} more characters]` : value;
}

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function isoOf(value, fallback) {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : fallback;
}

function argsOf(value) {
  if (asRecord(value)) {
    const json = JSON.stringify(value);
    return json.length > TOOL_MAX ? { input: cut(json, TOOL_MAX) } : value;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (asRecord(parsed)) return argsOf(parsed);
    } catch {}
    return { input: cut(value, TOOL_MAX) };
  }
  return value === undefined || value === null ? {} : { input: cut(JSON.stringify(value), TOOL_MAX) };
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part?.text === "string" ? part.text : "")).filter(Boolean).join("\n");
  const record = asRecord(content);
  if (typeof record?.content === "string") return record.content;
  if (typeof record?.output === "string") return record.output;
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

function imageBlocks(content) {
  const blocks = Array.isArray(content) ? content : Array.isArray(asRecord(content)?.content) ? content.content : [];
  return blocks.filter((block) => block?.type === "image" || block?.type === "input_image");
}

/** The line a tool result carries for pictures that stay in the transcript on this Mac. */
function screenshotNote(count) {
  return count === 1 ? "[1 screenshot, kept on the Mac that took it]" : `[${count} screenshots, kept on the Mac that took them]`;
}

function withScreenshotNote(text, content) {
  const count = imageBlocks(content).length;
  if (count === 0) return text;
  return text ? `${text}\n${screenshotNote(count)}` : screenshotNote(count);
}

/** The person's own words in a recorded prompt, without the blocks the harness adds around them. */
function spokenText(text) {
  return String(text ?? "").replace(SYSTEM_BLOCKS, "").trim();
}

function titleOf(text) {
  const line = promptTitleLine(String(text ?? "")) ?? "";
  return !line || line.startsWith("<") ? null : line.slice(0, 120);
}

const partSizes = new WeakMap();
const messageSizes = new WeakMap();

function partBytes(part) {
  const known = partSizes.get(part);
  if (!known) {
    const size = Buffer.byteLength(JSON.stringify(part));
    partSizes.set(part, { size, index: part.index });
    return size;
  }
  if (known.index !== part.index) {
    known.size += String(part.index).length - String(known.index).length;
    known.index = part.index;
  }
  return known.size;
}

function messageBytes(message) {
  return message.parts.reduce((sum, part) => sum + partBytes(part) + 1, 1);
}

/**
 * One conversation as it is read: lines go in, messages come out. A person's
 * prompt is a message; everything the agent does until the next prompt
 * (thinking, text, tool calls and their results) is one agent message, re-sent
 * whole as it grows. With `pagesLongTurns`, a turn too large for one message
 * continues in further messages, so every part is kept; without it, the turn
 * stays one message and loses its earliest parts. The platform orders messages
 * by when they first arrived, so a conversation already synced the old way
 * keeps that way: a late continuation would land after the turns that followed.
 */
class Conversation {
  constructor(harness, { pagesLongTurns = false } = {}) {
    this.harness = harness;
    this.pagesLongTurns = pagesLongTurns;
    this.turnId = null;
    this.turnPages = 0;
    this.messages = new Map();
    this.order = [];
    this.dirty = new Set();
    this.agent = null;
    this.toolNames = new Map();
    this.title = null;
    this.recordedTitle = null;
    this.cwd = null;
    this.environment = null;
    this.model = null;
    this.effort = null;
    this.userTurns = 0;
    this.toolCalls = 0;
    this.startedAt = null;
    this.updatedAt = null;
    this.working = false;
    this.recordedState = "unknown";
  }

  recordState(state) {
    this.recordedState = state;
    this.working = state === "working";
  }

  stamp(at) {
    if (!at) return;
    this.startedAt ??= at;
    this.updatedAt = at;
  }

  put(message) {
    if (!this.messages.has(message.id)) this.order.push(message.id);
    this.messages.set(message.id, message);
    this.dirty.add(message.id);
  }

  user(id, text, at) {
    const words = spokenText(text);
    if (!words) return;
    this.agent = null;
    this.userTurns += 1;
    this.title ??= titleOf(words);
    this.recordState("working");
    this.put({ id, role: "user", created_at: at, parts: [{ type: "text", index: 0, text: cut(words, TEXT_MAX) }] });
  }

  startAgent(id, at) {
    this.agent = { id, role: "agent", created_at: at, parts: [] };
    this.put(this.agent);
  }

  turnOverflows(part) {
    const message = this.agent;
    if (message.parts.length === 0) return false;
    if (message.parts.length >= PAGE_PARTS) return true;
    return (messageSizes.get(message) ?? messageBytes(message)) + Buffer.byteLength(JSON.stringify(part)) + 1 > MESSAGE_MAX - MESSAGE_ROOM;
  }

  agentPart(id, at, part) {
    if (!this.agent) {
      this.turnId = id;
      this.turnPages = 1;
      this.startAgent(id, at);
    } else if (this.pagesLongTurns && this.turnOverflows(part)) {
      this.turnPages += 1;
      this.startAgent(`${this.turnId}~${this.turnPages}`, at);
    }
    const message = this.agent;
    const last = message.parts[message.parts.length - 1];
    let total = messageSizes.get(message) ?? messageBytes(message);
    if ((part.type === "text" || part.type === "reasoning") && last?.type === part.type) {
      const before = partBytes(last);
      last.text = cut(`${last.text}\n\n${part.text}`, TEXT_MAX);
      partSizes.delete(last);
      total += partBytes(last) - before;
    } else {
      const added = { ...part, index: message.parts.length };
      message.parts.push(added);
      total += partBytes(added) + 1;
    }
    messageSizes.set(message, total > MESSAGE_MAX ? this.fit(message) : total);
    this.dirty.add(message.id);
  }

  /**
   * Keeps one message under the platform's size for it by shortening its
   * largest tool results first, then dropping its earliest parts after the
   * first. It leaves room below the limit so a long turn is not re-fitted on
   * every new part. Returns the message's size in bytes.
   */
  fit(message) {
    let total = messageBytes(message);
    if (total <= MESSAGE_MAX) return total;
    const target = MESSAGE_MAX - MESSAGE_ROOM;
    const results = message.parts.filter((part) => part.type === "tool_result" && String(part.result?.text ?? "").length > RESULT_KEEP + 64).sort((a, b) => partBytes(b) - partBytes(a));
    for (const part of results) {
      const before = partBytes(part);
      part.result = { text: cut(resultText(part.result?.text ?? part.result), RESULT_KEEP) };
      partSizes.delete(part);
      total += partBytes(part) - before;
      if (total <= target) return total;
    }
    while (total > target && message.parts.length > 1) {
      let excess = total - target;
      let drop = 0;
      while (excess > 0 && drop < message.parts.length - 1) excess -= partBytes(message.parts[1 + drop++]) + 1;
      message.parts.splice(1, drop);
      message.parts.forEach((part, index) => { part.index = index; });
      total = messageBytes(message);
    }
    return total;
  }

  toolCall(id, at, callId, name, args) {
    this.toolCalls += 1;
    this.toolNames.set(callId, name);
    this.agentPart(id, at, { type: "tool_call", call_id: String(callId), tool_name: String(name), args: argsOf(args) });
  }

  toolResult(id, at, callId, content, failed) {
    const name = this.toolNames.get(callId) ?? "tool";
    this.agentPart(id, at, { type: "tool_result", call_id: String(callId), tool_name: name, status: failed ? "error" : "ok", result: { text: withScreenshotNote(cut(resultText(content), TOOL_MAX), content) } });
  }

  /** The messages changed since the last call, in conversation order. */
  takeChanged() {
    const changed = this.order.filter((id) => this.dirty.has(id)).map((id) => this.messages.get(id));
    this.dirty.clear();
    return changed;
  }

  all() {
    return this.order.map((id) => this.messages.get(id));
  }
}

/** One line of a Claude Code transcript (`~/.claude/projects/<folder>/<id>.jsonl`). */
function feedClaude(conversation, record, lineNo, includeSidechain = false) {
  const at = isoOf(record.timestamp, conversation.updatedAt ?? new Date(0).toISOString());
  if ((!includeSidechain && (record.isSidechain === true || record.parent_tool_use_id != null)) || record.isMeta === true) return;
  if (record.type === "result") {
    if (record.is_error === true || (typeof record.subtype === "string" && record.subtype.startsWith("error_"))) conversation.recordState("failed");
    else if (record.subtype === "success" && record.is_error === false) conversation.recordState("completed");
    return;
  }
  if (record.type === "custom-title" && typeof record.customTitle === "string") conversation.recordedTitle = record.customTitle.slice(0, 120);
  else if (record.type === "summary" && typeof record.summary === "string") conversation.recordedTitle ??= record.summary.slice(0, 120);
  if (record.type !== "user" && record.type !== "assistant") return;
  conversation.environment ??= recordedEnvironment("claude_code", includeSidechain ? { ...record, isSidechain: false } : record);
  conversation.cwd ??= typeof record.cwd === "string" ? record.cwd : null;
  conversation.stamp(at);
  const message = asRecord(record.message);
  if (!message) return;
  if (!(record.type === "assistant" && message.model?.startsWith?.("<")) && typeof record.effort === "string" && record.effort) conversation.effort = record.effort;
  const id = String(record.uuid ?? `line-${lineNo}`);
  if (record.type === "user") {
    if (record.origin?.kind === "task-notification" || record.promptSource === "system" || typeof record.wakeupSource === "string") return;
    if (typeof message.content === "string") return conversation.user(id, message.content, at);
    if (!Array.isArray(message.content)) return;
    const words = message.content.filter((part) => part?.type === "text").map((part) => part.text).join("\n");
    for (const part of message.content) {
      if (part?.type === "tool_result") conversation.toolResult(id, at, part.tool_use_id, part.content, part.is_error === true);
    }
    if (words.trim()) conversation.user(id, words, at);
    return;
  }
  if (typeof message.model === "string" && !message.model.startsWith("<")) conversation.model = message.model;
  for (const part of Array.isArray(message.content) ? message.content : []) {
    if (part?.type === "text" && part.text) conversation.agentPart(id, at, { type: "text", text: cut(part.text, TEXT_MAX) });
    else if (part?.type === "thinking" && part.thinking) conversation.agentPart(id, at, { type: "reasoning", text: cut(part.thinking, TEXT_MAX), redacted: false });
    else if (part?.type === "tool_use") conversation.toolCall(id, at, part.id ?? `${id}-tool`, part.name ?? "tool", part.input);
  }
  if (message.stop_reason === "end_turn" && !message.model?.startsWith?.("<") && record.isApiErrorMessage !== true) conversation.recordState("completed");
}

/** One line of a Codex rollout (`~/.codex/sessions/…/rollout-…-<id>.jsonl`). */
function feedCodex(conversation, record, lineNo, child = false) {
  const at = isoOf(record.timestamp, conversation.updatedAt ?? new Date(0).toISOString());
  const payload = asRecord(record.payload);
  if (!payload) return;
  conversation.stamp(at);
  const id = String(payload.id ?? `line-${lineNo}`);
  if (record.type === "session_meta" || record.type === "turn_context") {
    conversation.environment ??= recordedEnvironment("codex", record);
    conversation.cwd ??= typeof payload.cwd === "string" ? payload.cwd : null;
    if (typeof payload.model === "string") conversation.model = payload.model;
    const effort = payload.effort ?? payload.reasoning_effort;
    if (typeof effort === "string" && effort) conversation.effort = effort;
    return;
  }
  if (record.type === "event_msg") {
    if (payload.type === "task_started" || payload.type === "turn_started") conversation.recordState("working");
    if (payload.type === "task_complete" || payload.type === "turn_complete") conversation.recordState("completed");
    if (payload.type === "turn_aborted") conversation.recordState("cancelled");
    if (payload.type === "error") conversation.recordState("failed");
    if (payload.type === "thread_name_updated" && typeof payload.thread_name === "string") conversation.recordedTitle = payload.thread_name.slice(0, 120);
    return;
  }
  if (record.type !== "response_item") return;
  if (payload.type === "message") {
    const text = (Array.isArray(payload.content) ? payload.content : []).map((part) => (typeof part?.text === "string" ? part.text : "")).filter(Boolean).join("\n");
    if (payload.role === "user") {
      if (CODEX_PREAMBLES.some((prefix) => text.trimStart().startsWith(prefix))) return;
      conversation.user(`line-${lineNo}`, text, at);
    } else if (payload.role === "assistant" && text) {
      conversation.agentPart(`line-${lineNo}`, at, { type: "text", text: cut(text, TEXT_MAX) });
    }
  } else if (payload.type === "agent_message" && child) {
    const text = (Array.isArray(payload.content) ? payload.content : []).map((part) => (typeof part?.text === "string" ? part.text : "")).filter(Boolean).join("\n");
    if (text) conversation.user(`line-${lineNo}`, text, at);
  } else if (payload.type === "reasoning") {
    const text = (Array.isArray(payload.summary) ? payload.summary : []).map((part) => part?.text ?? "").filter(Boolean).join("\n\n");
    if (text) conversation.agentPart(`line-${lineNo}`, at, { type: "reasoning", text: cut(text, TEXT_MAX), redacted: false });
  } else if (payload.type === "function_call" || payload.type === "custom_tool_call" || payload.type === "local_shell_call") {
    conversation.toolCall(`line-${lineNo}`, at, payload.call_id ?? id, payload.name ?? payload.type, payload.arguments ?? payload.input ?? payload.action);
  } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
    const output = asRecord(payload.output);
    conversation.toolResult(`line-${lineNo}`, at, payload.call_id ?? id, output?.content ?? payload.output, output?.success === false);
  }
}

/**
 * Reads one transcript file from where it last stopped. `read()` takes the
 * bytes added since, feeds every complete line to the conversation and keeps
 * a partial last line for the next read. A file that got shorter (rewritten)
 * is read again from the start.
 */
class TranscriptReader {
  constructor({ harness, sessionId, file, sourceKind, pagesLongTurns = false, segments = null }) {
    this.harness = harness;
    this.pagesLongTurns = pagesLongTurns;
    this.sessionId = sessionId;
    this.file = file;
    this.sourceKind = sourceKind;
    this.segments = segments;
    this.childHistoryStart = null;
    this.oversizePrefix = null;
    this.diagnostics = { oversizedRecords: 0 };
    this.offset = 0;
    this.tail = "";
    this.lineNo = 0;
    this.decoder = new TextDecoder("utf-8");
    this.conversation = new Conversation(harness, { pagesLongTurns });
  }

  feedLine(line) {
    this.lineNo += 1;
    if (Buffer.byteLength(line) > LINE_MAX) return this.oversized(line.slice(0, 64 * 1024));
    if (!line.trim()) return;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      this.conversation.recordState("unknown");
      return;
    }
    if (!asRecord(record)) return;
    if (this.harness === "codex" && this.sourceKind === "subagent") {
      if (record.type === "session_meta") {
        if (record.payload?.id !== this.sessionId) return;
        const start = record.payload?.subagent_history_start_ordinal;
        if (Number.isSafeInteger(start) && start >= 0) this.childHistoryStart = start;
      } else if (this.childHistoryStart !== null && Number.isSafeInteger(record.ordinal) && record.ordinal < this.childHistoryStart) {
        // Codex's recorded ordinal boundary excludes inherited parent history from the child's projection.
        return;
      }
    }
    if (this.harness === "codex") feedCodex(this.conversation, record, this.lineNo, this.sourceKind === "subagent");
    else feedClaude(this.conversation, record, this.lineNo, this.sourceKind === "subagent");
  }

  feed(text) {
    if (this.oversizePrefix !== null) {
      const end = text.indexOf("\n");
      if (end < 0) return;
      this.lineNo += 1;
      this.oversized(this.oversizePrefix);
      this.oversizePrefix = null;
      text = text.slice(end + 1);
    }
    const lines = (this.tail + text).split("\n");
    this.tail = lines.pop() ?? "";
    for (const line of lines) this.feedLine(line);
    if (Buffer.byteLength(this.tail) > LINE_MAX) {
      this.oversizePrefix = this.tail.slice(0, 64 * 1024);
      this.tail = "";
    }
  }

  oversized(prefix) {
    this.diagnostics.oversizedRecords += 1;
    this.conversation.recordState("unknown");
    const note = "[Trace incomplete: a native record exceeded the 8 MiB read limit. Its original bytes remain in the local transcript.]";
    const at = this.conversation.updatedAt ?? new Date(0).toISOString();
    // A truncated JSON prefix cannot establish structural ownership of a call_id.
    // Keep the observed call untouched rather than associating arbitrary nested metadata with it.
    this.conversation.agentPart(`line-${this.lineNo}`, at, { type: "text", text: note });
  }

  *readChunks() {
    let segments = this.segments;
    if (this.harness === "codex" && this.pagedHistory === undefined) {
      try {
        const header = JSON.parse(require("./continue-in-cloud").firstLine(this.headerFile ?? this.file));
        this.pagedHistory = header?.type === "session_meta" && header.payload?.history_mode === "paginated";
        if (this.sourceKind === "subagent" && Number.isSafeInteger(header.payload?.subagent_history_start_ordinal)) this.childHistoryStart = header.payload.subagent_history_start_ordinal;
      } catch { this.pagedHistory = false; }
    }
    if (!segments && this.pagedHistory) {
      let directory = path.dirname(this.file);
      while (directory !== path.dirname(directory) && !["sessions", "archived_sessions"].includes(path.basename(directory))) directory = path.dirname(directory);
      if (["sessions", "archived_sessions"].includes(path.basename(directory))) {
        const root = path.dirname(directory);
        const found = require("./continue-in-cloud").codexSessionFiles(root, this.sessionId, { rolloutPath: this.file, includeChildren: false });
        segments = found.segments.map(segment => ({ ...segment, path: path.join(root, segment.path) }));
      }
    }
    if (segments) {
      const size = segments.reduce((total, segment) => total + segment.endByte, 0);
      const signature = JSON.stringify(segments.map((segment, index) => [segment.sourcePath ?? segment.path, index < segments.length - 1 ? segment.endByte : null]));
      if (size < this.offset || (this.segmentSignature && this.segmentSignature !== signature)) {
        const fresh = new TranscriptReader(this);
        Object.assign(this, { offset: 0, tail: "", lineNo: 0, childHistoryStart: this.childHistoryStart, oversizePrefix: null, diagnostics: fresh.diagnostics, decoder: fresh.decoder, conversation: fresh.conversation });
      }
      this.segmentSignature = signature;
      for (const bytes of readTranscriptSegments(segments, this.offset)) {
        this.offset += bytes.length;
        yield this.decoder.decode(bytes, { stream: true });
      }
      return;
    }
    let size;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      return false;
    }
    if (size < this.offset) {
      const fresh = new TranscriptReader(this);
      Object.assign(this, { offset: 0, tail: "", lineNo: 0, childHistoryStart: this.childHistoryStart, oversizePrefix: null, diagnostics: fresh.diagnostics, decoder: fresh.decoder, conversation: fresh.conversation });
    }
    if (size === this.offset) return false;
    const fd = fs.openSync(this.file, "r");
    try {
      const decoder = this.decoder;
      const buffer = Buffer.alloc(Math.min(READ_CHUNK, size - this.offset));
      while (this.offset < size) {
        const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - this.offset), this.offset);
        if (read <= 0) break;
        this.offset += read;
        yield decoder.decode(buffer.subarray(0, read), { stream: true });
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  read() {
    let changed = false;
    for (const text of this.readChunks()) {
      this.feed(text);
      changed = true;
    }
    return changed;
  }

  async readAsync(allowed = () => true) {
    if (!allowed()) return false;
    let found, chunks;
    const previous = this.segments;
    try {
      if (this.harness === "codex" && !previous) {
        let directory = path.dirname(this.file);
        while (directory !== path.dirname(directory) && !["sessions", "archived_sessions"].includes(path.basename(directory))) directory = path.dirname(directory);
        if (["sessions", "archived_sessions"].includes(path.basename(directory))) {
          found = await require("./local-codex-history").codexHistory(path.dirname(directory), this.sessionId, { rolloutPath: this.file, includeChildren: false, allowed });
          this.headerFile = path.join(found.root, found.transcript);
          this.segments = found.segments.map(segment => ({ ...segment, path: path.join(found.root, segment.path), sourcePath: found.sourcePath(segment.path) }));
        }
      }
      chunks = this.readChunks();
      let changed = false;
      while (allowed()) {
        const next = chunks.next();
        if (next.done) break;
        this.feed(next.value);
        changed = true;
        await new Promise(setImmediate);
      }
      return changed;
    } finally {
      chunks?.return();
      this.segments = previous;
      delete this.headerFile;
      found?.dispose();
    }
  }

  get title() {
    return this.conversation.recordedTitle ?? this.conversation.title;
  }
}

/** Read only the raw byte prefixes selected by the native history's lineage. */
function* readTranscriptSegments(segments, offset = 0) {
  for (const segment of segments) {
    const fd = fs.openSync(segment.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      if (!Number.isSafeInteger(segment.endByte) || segment.endByte < 0 || segment.endByte > fs.fstatSync(fd).size) throw new Error("The native transcript changed while it was being read.");
      if (offset >= segment.endByte) { offset -= segment.endByte; continue; }
      const buffer = Buffer.alloc(READ_CHUNK);
      for (let position = offset; position < segment.endByte;) {
        const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, segment.endByte - position), position);
        if (!count) throw new Error("The native transcript changed while it was being read.");
        position += count;
        yield Buffer.from(buffer.subarray(0, count));
      }
      offset = 0;
    } finally { fs.closeSync(fd); }
  }
}

function imageOf(block) {
  if (block.type === "image" && block.source?.type === "base64" && typeof block.source.data === "string") return { mediaType: String(block.source.media_type ?? "image/png"), data: block.source.data };
  const inline = block.type === "input_image" ? /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(String(block.image_url ?? "")) : null;
  return inline ? { mediaType: inline[1], data: inline[2] } : null;
}

function toolResultImages(record, callId) {
  const payload = asRecord(record.payload);
  if (payload?.call_id === callId) return imageBlocks(payload.output).map(imageOf).filter(Boolean);
  const blocks = Array.isArray(record.message?.content) ? record.message.content : [];
  return blocks.filter((block) => block?.type === "tool_result" && block.tool_use_id === callId).flatMap((block) => imageBlocks(block.content).map(imageOf).filter(Boolean));
}

/**
 * The pictures one tool call returned, read back from the transcript that
 * recorded them: `[{ mediaType, data }]`, base64, empty when the call has none.
 * The file is searched a slice at a time for the one line holding the call, so
 * a large transcript never holds up the process.
 */
async function readToolImages(file, callId) {
  const needle = Buffer.from(JSON.stringify(String(callId)));
  let found;
  try {
    let segments;
    if (/^rollout-.*\.jsonl(?:\.zst)?$/.test(path.basename(file))) {
      let directory = path.dirname(file);
      while (directory !== path.dirname(directory) && !["sessions", "archived_sessions"].includes(path.basename(directory))) directory = path.dirname(directory);
      if (["sessions", "archived_sessions"].includes(path.basename(directory))) {
        const { codexHeader, codexHistory } = require("./local-codex-history");
        const header = await codexHeader(file);
        found = await codexHistory(path.dirname(directory), header.payload.id, { rolloutPath: file, includeChildren: false });
        segments = found.segments.map(segment => ({ ...segment, path: path.join(found.root, segment.path) }));
      }
    }
    segments ??= [{ path: file, endByte: fs.statSync(file).size }];
    let carried = Buffer.alloc(0);
    for (const chunk of readTranscriptSegments(segments)) {
      const bytes = Buffer.concat([carried, chunk]);
      const end = bytes.lastIndexOf(0x0a);
      for (let hit = bytes.indexOf(needle); hit >= 0 && hit < end; hit = bytes.indexOf(needle, hit + 1)) {
        const start = bytes.lastIndexOf(0x0a, hit) + 1;
        const stop = bytes.indexOf(0x0a, hit);
        try {
          const images = toolResultImages(JSON.parse(bytes.toString("utf8", start, stop)), String(callId));
          if (images.length) return images;
        } catch {}
        hit = stop;
      }
      carried = end < 0 ? bytes : bytes.subarray(end + 1);
      if (carried.length > LINE_MAX) carried = Buffer.alloc(0);
      await new Promise(setImmediate);
    }
    if (carried.length && carried.includes(needle)) {
      try { return toolResultImages(JSON.parse(carried.toString("utf8")), String(callId)); } catch {}
    }
    return [];
  } finally { found?.dispose(); }
}

function listDir(dir) {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return [];
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function statOf(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

/** The id a Codex rollout names in its first line, read once per file and remembered in `ids`. */
function codexIdOf(file, ids) {
  if (ids.has(file)) return ids.get(file);
  let id = null;
  try {
    const meta = JSON.parse(require("./continue-in-cloud").firstLine(file));
    if (meta?.type === "session_meta" && typeof meta.payload?.id === "string") id = meta.payload.id;
  } catch {}
  if (!id) {
    const match = /rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(path.basename(file));
    id = match ? match[1] : null;
  }
  ids.set(file, id);
  return id;
}

/** Only the file's first header owns lineage; fork history can contain other session headers. */
function codexLineage(file) {
  try {
    const record = JSON.parse(require("./continue-in-cloud").firstLine(file));
    return record?.type === "session_meta" ? codexParent(record.payload) : {};
  } catch { return {}; }
}

function codexParent(payload) {
  const parent = payload?.parent_thread_id ?? payload?.source?.subagent?.thread_spawn?.parent_thread_id;
  if (typeof parent !== "string" || !parent || parent === payload?.id) return {};
  return { sourceKind: "subagent", parentCliSessionId: parent, parentEngine: "codex", relation: "child-agent" };
}

function* scanRoots({ env, home, since = 0, codexIds = new Map(), includeChildren = false } = {}) {
  const found = [];
  const { claude, codex } = roots(env, home);
  for (const project of listDir(claude)) {
    if (!project.isDirectory()) continue;
    const dir = path.join(claude, project.name);
    for (const entry of listDir(dir)) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const file = path.join(dir, entry.name);
      const stat = statOf(file);
      yield;
      if (!stat || stat.mtimeMs < since) continue;
      const sessionId = entry.name.slice(0, -".jsonl".length);
      found.push({ key: `claude_code:${sessionId}`, harness: "claude_code", sessionId, file, size: stat.size, mtimeMs: stat.mtimeMs });
    }
    if (includeChildren) for (const parent of listDir(dir)) {
      if (!parent.isDirectory()) continue;
      const children = path.join(dir, parent.name, "subagents");
      try {
        if (!fs.lstatSync(children).isDirectory() || fs.realpathSync(children) !== path.join(fs.realpathSync(dir), parent.name, "subagents")) continue;
      } catch { continue; }
      for (const child of listDir(children)) {
        if (!child.isFile() || !child.name.endsWith(".jsonl")) continue;
        const file = path.join(children, child.name);
        const stat = statOf(file);
        yield;
        if (!stat || stat.mtimeMs < since) continue;
        const sessionId = `${parent.name}/${child.name.slice(0, -6)}`;
        found.push({ key: `claude_code:${sessionId}`, harness: "claude_code", sessionId, file, size: stat.size, mtimeMs: stat.mtimeMs,
          sourceKind: "subagent", parentCliSessionId: parent.name, parentEngine: "claude_code", relation: "child-agent" });
      }
    }
  }
  const byId = new Map();
  const walk = function* (dir, depth) {
    for (const entry of listDir(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 4) yield* walk(full, depth + 1);
      else if (entry.isFile() && entry.name.startsWith("rollout-") && /\.jsonl(?:\.zst)?$/.test(entry.name)) {
        const stat = statOf(full);
        yield;
        if (!stat || stat.mtimeMs < since) continue;
        const header = full.endsWith(".zst") ? yield { compressedHeader: full } : null;
        const sessionId = full.endsWith(".zst") ? (header?.type === "session_meta" ? header.payload?.id : null) : codexIdOf(full, codexIds);
        if (!sessionId) continue;
        const known = byId.get(sessionId);
        if (!known || stat.mtimeMs > known.mtimeMs) byId.set(sessionId, { key: `codex:${sessionId}`, harness: "codex", sessionId, file: full, size: stat.size, mtimeMs: stat.mtimeMs,
          ...(includeChildren ? header ? codexParent(header.payload) : codexLineage(full) : {}) });
      }
    }
  };
  for (const root of codex) yield* walk(root, 0);
  return [...found, ...byId.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function* scan({ dataDir, ...options } = {}) {
  const found = new Map((yield* scanRoots(options)).map(entry => [entry.key, entry]));
  if (dataDir) {
    const env = require("./local-native-state").nativeEnvironment(dataDir, options.env);
    for (const entry of yield* scanRoots({ ...options, env })) found.set(entry.key, { ...entry, profileOwned: true });
  }
  return [...found.values()];
}

/**
 * Every recorded conversation on this Mac changed since `since` (ms), as
 * `{key, harness, sessionId, file, size, mtimeMs}`. `codexIds` caches the id
 * each rollout names. A Claude Code subagent's transcript is part of its
 * parent's work and is not listed on its own.
 */
function discover(options) {
  const steps = scan(options);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** `discover`, yielding to the event loop while it walks the folders. */
async function discoverAsync(options) {
  const steps = scan(options);
  let last = Date.now();
  let step = steps.next();
  while (!step.done) {
    if (Date.now() - last >= SCAN_SLICE_MS) {
      await new Promise(setImmediate);
      last = Date.now();
    }
    let header;
    if (step.value?.compressedHeader) {
      try { header = await require("./local-codex-history").codexHeader(step.value.compressedHeader); } catch {}
    }
    step = steps.next(header);
  }
  return step.value;
}

/** The folders a watcher follows for new and growing transcripts. */
function watchRoots(env, home, dataDir) {
  const { claude, codex } = roots(env, home);
  const owned = dataDir ? roots(require("./local-native-state").nativeEnvironment(dataDir, env), home) : null;
  return [claude, ...codex, ...(owned ? [owned.claude, ...owned.codex] : [])];
}

module.exports = { readTranscriptSegments, readToolImages, screenshotNote, TranscriptReader, Conversation, discover, discoverAsync, watchRoots, spokenText, titleOf, MESSAGE_MAX, TRANSCRIPT_FORMAT };

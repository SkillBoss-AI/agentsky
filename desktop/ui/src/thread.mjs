import { redactValue } from "./redact.mjs";
import { parsePartialJson } from "./web-partial-json.mjs";
import { linkedResults, stripItems, turnArtifactStrips } from "./web-chat-artifacts.mjs";
import { TRANSCRIPT_WORDS, agentStatusEndsTurn, applyQuestionOutcome, eventAgentId, eventRunId, foldRunStreams, foldToolInput, questionOutcomeOf, runCallKey, runIsOpen, sameRun, sessionErrorEffect, statusLevelWords, stopReasonNote } from "./web-transcript-core.mjs";
import { toolOutcome } from "./tool-outcome.mjs";
import { goalAchievements, planChecklist, platformNotice } from "./rich-text.mjs";
import { isScheduleTool } from "./tool-receipts.mjs";
import { secretAnswered, secretRequestOf } from "./secret-request-model.mjs";
import { reachToolSentence } from "./web-reach-wording.mjs";
import { latestTurnPlan, pinnedPlan } from "./web-pinned-plan.mjs";
import { t } from "./i18n.mjs";
import { TURN_FAILURE_COPY } from "./web-app-copy.mjs";

const STATUSES = new Set(["provisioning", "idle", "running", "terminated"]);
const GAP_MS = 15 * 60 * 1000;
const ASSET_PREFIX = "blob://assets/";
const FILE_NAME = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;
const GENERIC_LABEL = /^(?:download(?: (?:file|it|here))?|file|attachment|link|here|open|view)$/i;
const REPLY_MARKER = "\n\n<!-- ask_user_response_v1 ";
const QUESTION_CONTROLS = ["requiredUserId", "blocksGoal", "dueAt", "expiresAt", "cancelledAt"];

/** A request names the original row as well as its call: agents may reuse call ids. */
export function questionRowForRequest(rows, target) {
  return rows.find((row) => row.kind === "question" && row.item?.questionMessageId === target?.messageId && row.question.requestId === target?.callId) ?? null;
}

const hasOwnCard = (item) => item?.kind === "error";

/** The shared words, as the Mac's working line shows them: it adds the trailing "…" itself. */
const bare = (words) => t(String(words ?? "")).replace(/…$/, "");
const stopNote = (stopReason) => {
  const note = stopReasonNote(stopReason);
  return note ? t(note.words, note.params) : null;
};

const FAMILIES = {
  read: ["read", "read_file", "readfile", "read_many_files"],
  write: ["write", "write_file", "writefile", "create_file", "save_file"],
  edit: ["edit", "multiedit", "str_replace", "replace", "apply_patch", "patch"],
  glob: ["glob"],
  grep: ["grep", "search_file_content"],
  search: ["search", "search_files", "searchfiles", "file_search"],
  web_search: ["websearch", "web_search", "google_web_search"],
  web_fetch: ["webfetch", "web_fetch", "fetch"],
  terminal: ["bash", "terminal", "exec_command", "shell", "execute_command", "process", "run_shell_command", "command", "execute"],
  delegate: ["agent", "delegate", "delegate_task", "task", "spawn_agent"],
  skill: ["skill", "skill_view"],
  todo: ["todo", "todo_write", "todowrite", "todo_update", "todoupdate", "update_plan"],
};
const FAMILY_OF = new Map(Object.entries(FAMILIES).flatMap(([family, names]) => names.map((name) => [name, family])));
const FIXED_SENTENCES = { todo: t("Updated the plan"), delegate: t("Ran an agent"), askuserquestion: t("Asked you a question"), ask_user: t("Asked you a question"), exitplanmode: t("Presented a plan"), toolsearch: t("Loaded tools"), bashoutput: t("Read command output"), killshell: t("Stopped the command") };

export function emptyThread() {
  return { items: [], status: "idle", activity: "", loaded: false, connection: "open", runs: [], streams: [] };
}

/** The words a person wrote, without the context blocks the app sends along with them. */
export function withoutAppContext(text) {
  return String(text ?? "").replace(/\s*<(app_context|agentsky-input-scope)>[\s\S]*?(<\/\1>|$)/g, "").trim();
}

const HARNESS_NOTICES = /^\s*(?:<task-notification>[\s\S]*?<\/task-notification>\s*)+$/;
const isAppContext = (text) => (text.startsWith("<app_context>\n") && text.endsWith("\n</app_context>")) || HARNESS_NOTICES.test(text);
const isAnnotationRecord = (text) => text.startsWith("<!-- agentsky-annotations ");
const RECORD_SHAPE = /^<!-- agentsky-annotations (\{.*\}) -->$/s;
const strings = (value) => Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** The page comments a sent batch presents itself with, as the web reads them from its record block; null when the block is not one. */
export function readAnnotationRecord(text) {
  const match = RECORD_SHAPE.exec(String(text ?? "").trim());
  if (!match) return null;
  let body;
  try {
    body = JSON.parse(match[1]);
  } catch {
    return null;
  }
  if (!Array.isArray(body?.comments)) return null;
  const comments = [];
  for (const entry of body.comments) {
    if (!Number.isInteger(entry?.number) || typeof entry.text !== "string" || !strings(entry.targets) || (entry.images !== undefined && !strings(entry.images))) return null;
    comments.push({ number: entry.number, text: entry.text, targets: entry.targets, ...(entry.images ? { images: entry.images } : {}) });
  }
  return { comments, message: typeof body.request === "string" ? body.request : "" };
}

const LOCAL_PROJECT_NOTE = /\n*\(Project: my folder "[^"\n]*", copied from my Mac to \/workspace\/[^)\n]*\)\s*$/;

/** A person's message as they wrote it: the envelope a card answer travels in and the note a folder copied from this Mac adds are not shown. */
export function displayText(text) {
  const value = String(text ?? "").replace(LOCAL_PROJECT_NOTE, "");
  const marker = value.lastIndexOf(REPLY_MARKER);
  return value.startsWith('In response to "') && marker > 0 && value.endsWith(" -->") ? value.slice(0, marker) : value;
}

// Keep only the file answer's structural identity when hiding its wire envelope.
function fileReplyOf(text) {
  const marker = typeof text === "string" ? text.lastIndexOf(REPLY_MARKER) : -1;
  if (marker < 0 || !text.endsWith(" -->")) return null;
  try {
    const reply = JSON.parse(decodeURIComponent(text.slice(marker + REPLY_MARKER.length, -4)));
    const ids = reply?.answer?.fileIds;
    return reply.question?.input?.type === "files" && Array.isArray(ids) && ids.length && ids.every(id => typeof id === "string")
      ? { requestId: reply.question.requestId, question: reply.question.question, fileIds: ids } : null;
  } catch { return null; }
}

function sourceOf(part) {
  if (typeof part.uri === "string" && part.uri) {
    if (part.uri.startsWith(ASSET_PREFIX)) return { fileId: `file_${part.uri.slice(ASSET_PREFIX.length)}` };
    const relayed = /^\/api\/files\/(file_[A-Za-z0-9]+)\/content/.exec(part.uri);
    if (relayed) return { fileId: relayed[1] };
    return /^https:\/\//.test(part.uri) ? { url: part.uri } : null;
  }
  return typeof part.data === "string" && part.data ? { data: part.data } : null;
}

function mediaOfPart(part) {
  if (part?.type !== "image" && part?.type !== "file" && part?.type !== "video") return null;
  const source = sourceOf(part);
  if (!source) return null;
  const mediaType = String(part.media_type ?? "");
  const type = mediaType.startsWith("image/") && !mediaType.endsWith("/*") ? "image" : mediaType.startsWith("video/") ? "video" : mediaType.startsWith("audio/") ? "audio" : part.type;
  const name = part.name || part.alt || (type === "image" ? "Image" : type === "video" ? "Video" : "File");
  return { type, name, mediaType, sizeBytes: part.size_bytes ?? null, source: { ...source, name, mediaType } };
}

function mediaOfBlock(block) {
  if ((block?.type !== "image" && block?.type !== "document") || !block.source) return null;
  const { source } = block;
  const name = block.title || (block.type === "image" ? "Image" : "File");
  const mediaType = source.media_type ?? (block.type === "image" ? "image/*" : "application/octet-stream");
  const from = source.type === "file" && source.file_id ? { fileId: source.file_id }
    : source.type === "url" && /^https:\/\//.test(source.url ?? "") ? { url: source.url }
    : source.type === "base64" && source.data ? { data: source.data }
    : null;
  return from ? { type: block.type === "image" ? "image" : "file", name, mediaType, sizeBytes: null, source: { ...from, name, mediaType } } : null;
}

/** A sent batch as words, the way the web copies and previews it: each comment on its targets, then the person's request. */
export function annotationText(record) {
  const comments = record.comments.map((comment) => [`Comment ${comment.number}${comment.targets.length ? ` on ${comment.targets.join(", ")}` : ""}`, comment.text].filter(Boolean).join("\n"));
  return [...comments, record.message].filter(Boolean).join("\n\n");
}

function withAnnotations(content, texts) {
  const record = texts.slice(1).map(readAnnotationRecord).find(Boolean);
  return record ? { ...content, text: record.message, annotations: record.comments, summary: annotationText(record) } : content;
}

function userContent(event) {
  if (Array.isArray(event.content)) {
    const words = event.content.find((block) => block?.type === "text" && block.text && !isAppContext(block.text) && !isAnnotationRecord(block.text));
    const texts = event.content.filter((block) => block?.type === "text" && block.text).map((block) => block.text);
    return withAnnotations({ text: displayText(words?.text ?? ""), ...(fileReplyOf(words?.text) ? { fileReply: fileReplyOf(words.text) } : {}), media: event.content.map(mediaOfBlock).filter(Boolean) }, texts);
  }
  const parts = Array.isArray(event.parts) ? event.parts : [];
  const words = parts.find((part) => part?.type === "text" && part.text && !isAppContext(part.text) && !isAnnotationRecord(part.text));
  const texts = parts.filter((part) => part?.type === "text" && part.text).map((part) => part.text);
  return withAnnotations({ text: displayText(words?.text ?? event.text ?? ""), ...(fileReplyOf(words?.text ?? event.text) ? { fileReply: fileReplyOf(words?.text ?? event.text) } : {}), media: parts.map(mediaOfPart).filter(Boolean) }, texts);
}

const itemPositions = new WeakMap();

function positionsOf(items) {
  let known = itemPositions.get(items);
  if (!known) {
    known = new Map();
    items.forEach((item, index) => { if (!known.has(item.key)) known.set(item.key, index); });
    itemPositions.set(items, known);
  }
  return known;
}

function positionOf(items, key) {
  return positionsOf(items).get(key) ?? -1;
}

function upsert(items, item) {
  const known = positionsOf(items);
  const at = known.get(item.key);
  const next = items.slice();
  if (at === undefined) {
    known.set(item.key, next.length);
    next.push(item);
  } else next[at] = { ...items[at], ...item };
  itemPositions.delete(items);
  itemPositions.set(next, known);
  return next;
}

function toolItem(part, done, messageId) {
  const ended = done ? toolOutcome(part) : null;
  return {
    key: !done && part?.tool_name === "ask_user" && messageId ? `tool:${part.call_id}:${messageId}` : `tool:${part?.call_id}`,
    kind: "tool",
    callId: part?.call_id ?? "",
    ...(!done && part?.tool_name === "ask_user" && messageId ? { questionMessageId: messageId } : {}),
    ...(part?.tool_name ? { name: part.tool_name } : done ? {} : { name: "tool" }),
    ...(done ? { outcome: ended.outcome, ...(ended.line ? { failure: ended.line } : {}), result: redactValue(part?.result ?? null) } : { args: redactValue(part?.args ?? null) }),
  };
}

function streamOf(part) {
  return typeof part?.stream_id === "string" && Number.isSafeInteger(part.stream_index) && part.stream_index >= 0
    ? { streamId: part.stream_id, streamIndex: part.stream_index } : {};
}

function textStreamOf(parts) {
  const streams = parts.filter((part) => part?.type === "text").map(streamOf);
  if (streams.length === 0 || streams.length !== parts.length) return {};
  const [first] = streams;
  return first.streamId && streams.every((stream) => stream.streamId === first.streamId)
    ? { streamId: first.streamId, streamIndex: Math.min(...streams.map((stream) => stream.streamIndex)), streamEnd: Math.max(...streams.map((stream) => stream.streamIndex)) } : {};
}

const STEP_CHARS = 100;
const STEP_LIMIT = 6;

function firstSentence(line) {
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (!/[.!?。！？]/.test(char)) continue;
    const next = line[index + 1];
    if (/[.!?]/.test(char) && next && !/\s/.test(next)) continue;
    return line.slice(0, index + 1);
  }
  return line;
}

function plainLine(line) {
  return line
    .replace(/^[-*+]\s+|^\d+[.)]\s+|^>\s+/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function capStep(step) {
  if (step.length <= STEP_CHARS) return step;
  const head = step.slice(0, STEP_CHARS);
  const space = head.lastIndexOf(" ");
  return `${(space > STEP_CHARS / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/**
 * Thinking as the web shows it: one capped leading sentence per meaningful
 * line, Markdown removed, repeats removed, and a long trace sampled down to
 * six steps across the whole turn. The raw monologue is never shown.
 */
export function thoughtSteps(text) {
  const steps = [];
  const seen = new Set();
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("```") || /^#{1,6}\s/.test(line)) continue;
    const plain = plainLine(line);
    if (plain.length < 4) continue;
    const step = capStep(firstSentence(plain));
    const key = step.toLocaleLowerCase().replace(/[.!?。！？…]+$/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    steps.push(step);
  }
  if (steps.length <= STEP_LIMIT) return steps;
  return Array.from({ length: STEP_LIMIT }, (_, index) => steps[Math.round(index * (steps.length - 1) / (STEP_LIMIT - 1))]);
}

function recordedAtOf(event) {
  return typeof event.recordedAt === "string" && Number.isFinite(Date.parse(event.recordedAt)) ? { recordedAt: event.recordedAt } : {};
}

function replyText(parts) {
  let text = "";
  let broken = false;
  for (const part of parts) {
    if (part?.type !== "text") {
      if (text) broken = true;
      continue;
    }
    const piece = part.text ?? "";
    if (!piece) continue;
    text = broken && text.trim() && piece.trim() ? `${text.trimEnd()}\n\n${piece.trimStart()}` : text + piece;
    broken = false;
  }
  return text;
}

/** The words for a failure that ended a turn: the web's for its code, else the runtime's own sentence. */
function failureWords(code, message) {
  return typeof code === "string" && Object.hasOwn(TURN_FAILURE_COPY, code) ? t(TURN_FAILURE_COPY[code]) : errorMessage(message);
}

/**
 * The sentence inside an error a runtime reported as JSON (`{"type":"error","error":{"message":…}}`), so the person reads
 * the reason, not the envelope. Anything else is kept as it is.
 */
export function errorMessage(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text.startsWith("{")) return raw;
  try {
    const parsed = JSON.parse(text);
    const inner = parsed?.error && typeof parsed.error === "object" ? parsed.error.message : parsed?.error;
    const message = typeof inner === "string" && inner.trim() ? inner : parsed?.message;
    return typeof message === "string" && message.trim() ? message.trim() : raw;
  } catch {
    return raw;
  }
}

function agentItems(event) {
  const id = event.messageId ?? event.id;
  const parts = Array.isArray(event.parts) ? event.parts : [];
  const text = parts.some((part) => part?.type === "text") ? replyText(parts) : event.text ?? "";
  const media = parts.map(mediaOfPart).filter(Boolean);
  const message = text || media.length ? { key: `agent:${id}`, kind: "agent", messageId: String(id ?? ""), text, media, ...textStreamOf(parts), ...recordedAtOf(event) } : null;
  const items = [];
  let placed = false;
  parts.forEach((part, index) => {
    if (part?.type === "reasoning") {
      if (!part.redacted && part.text) items.push({ key: `reasoning:${id}#${index}`, kind: "reasoning", text: part.text, ...streamOf(part) });
    } else if (part?.type === "tool_call") items.push(toolItem(part, false, `${id}#${part.index ?? index}`));
    else if (part?.type === "tool_result") items.push(toolItem(part, true));
    else if (part?.type === "error") items.push({ key: `error:${id}#${index}`, kind: "error", text: failureWords(part.code, part.message) || t("The agent hit an error."), code: part.code ?? null });
    else if (message && !placed && (part?.type === "text" || mediaOfPart(part))) {
      items.push(message);
      placed = true;
    }
  });
  if (message && !placed) items.push(message);
  return items;
}

function goalItem(event) {
  const kind = event.type.slice("goal.".length);
  return {
    key: `goal:${event.id}`,
    kind: "goal",
    event: kind,
    goalId: event.goal_id ?? null,
    ...(kind === "defined" ? { text: event.objective ?? "" } : {}),
    ...(kind === "status" ? { status: event.status ?? null, stopReason: event.stop_reason ?? null } : {}),
  };
}

function isOnlyContext(event) {
  const blocks = Array.isArray(event.content) ? event.content : Array.isArray(event.parts) ? event.parts : [];
  return blocks.length > 0 && blocks.every((block) => block?.type === "text" && block.text && isAppContext(block.text));
}

/** Rows of a named run say so, and its calls are keyed by run: call ids repeat across runs. */
function itemsFor(event) {
  const found = ownItemsFor(event);
  const runId = found && found.length ? eventRunId(event) : null;
  if (!runId) return found;
  const agentId = eventAgentId(event);
  const run = { runId, ...(agentId ? { agentId } : {}) };
  return found.map((item) => (item.kind === "tool" ? { ...item, ...run, key: `tool:${runCallKey(item.key.slice("tool:".length), runId)}` } : { ...item, ...run }));
}

function ownItemsFor(event) {
  if (/^goal\.(defined|iteration|evaluation|status)$/.test(event.type ?? "")) return [goalItem(event)];
  switch (event.type) {
    case "user.message":
      if (isOnlyContext(event)) return [];
      return [{ key: `user:${event.id}`, kind: "user", ...userContent(event), ...(typeof event.actor?.name === "string" && event.actor.name ? { actor: event.actor.name } : {}), ...(event.run && typeof event.run === "object" ? { run: event.run } : {}), ...recordedAtOf(event) }];
    case "agent.message":
      return agentItems(event);
    case "agent.reasoning":
      return event.part?.redacted || !event.part?.text ? [] : [{ key: `reasoning:${event.id}`, kind: "reasoning", text: event.part.text, ...streamOf(event.part) }];
    case "agent.tool_use":
      return [toolItem(event.part, false, event.id)];
    case "agent.tool_result":
      return [toolItem(event.part, true)];
    case "session.error":
      return [{ key: `error:${event.id}`, kind: "error", text: failureWords(event.error?.code ?? event.error?.type, event.error?.message) || t(TRANSCRIPT_WORDS.agentError), code: event.error?.code ?? event.error?.type ?? null }];
    default:
      return null;
  }
}

const samePending = (existing, item) => existing.pending && existing.text === item.text;
const stamp = (at) => (typeof at === "string" && Number.isFinite(Date.parse(at)) ? Date.parse(at) : null);

function runStarted(runs = [], at) {
  const start = stamp(at);
  if (start === null || runs.some((run) => run.end === null)) return runs;
  return [...runs, { start, end: null }];
}

function runEnded(runs = [], at) {
  const end = stamp(at);
  const open = runs.findIndex((run) => run.end === null);
  if (open === -1 || end === null) return runs;
  return runs.map((run, index) => (index === open ? { ...run, end: Math.max(run.start, end) } : run));
}

/** How long the agent has worked, as the web counts it: the running stretches between a run starting and the session going idle, up to `now` for one still open; null before any. */
export function activeDuration(thread, now = Date.now()) {
  const runs = thread?.runs ?? [];
  if (runs.length === 0) return null;
  return runs.reduce((sum, run) => sum + Math.max(0, (run.end ?? Math.max(run.start, now)) - run.start), 0);
}

/**
 * Folds the next chunk of a call's input into the call while the agent is still
 * writing it, as the web does: `draft` is the input text so far and `args` what
 * it says up to here. A chunk that does not continue the text exactly is dropped;
 * the complete input arrives with the call.
 */
function applyToolInput(thread, event) {
  const part = event.part;
  const chunk = part?.args_partial;
  if (typeof part?.call_id !== "string" || !part.call_id || typeof chunk !== "string" || !chunk || !Number.isSafeInteger(event.offset)) return thread;
  const key = `tool:${part.call_id}`;
  const existing = thread.items[positionOf(thread.items, key)];
  const draft = foldToolInput(existing ? { text: existing.draft, finished: existing.outcome !== undefined } : null, chunk, event.offset);
  if (draft === null) return thread;
  const value = parsePartialJson(draft);
  const args = value !== null && typeof value === "object" && !Array.isArray(value) ? redactValue(value) : existing?.args ?? null;
  const item = { key, kind: "tool", callId: part.call_id, name: part.tool_name || existing?.name || "tool", args, draft };
  return { ...thread, items: upsert(thread.items, existing || !event.at ? item : { ...item, at: event.at }) };
}

/** The complete input has arrived, or the turn ended without it: the call is no longer being written. */
function settleDraft(items, key = null) {
  if (key !== null && items[positionOf(items, key)]?.draft === undefined) return items;
  if (!items.some((item) => item.draft !== undefined && (key === null || item.key === key))) return items;
  return items.map((item) => {
    if (item.draft === undefined || (key !== null && item.key !== key)) return item;
    const { draft: _written, ...settled } = item;
    return settled;
  });
}

/** The turns a tool row's call belongs to: a call id used again after a person's turn is a new call. */
function turnKeyed(items, item) {
  const at = positionOf(items, item.key);
  if (at < 0) return item;
  for (let index = at + 1; index < items.length; index += 1) {
    const later = items[index];
    if (later.kind === "user" && sameRun(later.runId, item.runId)) return { ...item, key: `${item.key}@${later.key}` };
  }
  return item;
}

/** A call still open when its turn ends is settled without an outcome; `runId` limits it to that run. */
function settleTools(items, runId = null) {
  const open = (item) => item.kind === "tool" && item.outcome === undefined && (!runId || item.runId === runId);
  if (!items.some(open)) return items;
  return items.map((item) => {
    if (!open(item)) return item;
    const { draft: _written, ...settled } = item;
    return { ...settled, outcome: null };
  });
}

const otherRunOpen = (thread, runId) => Boolean(runId) && (thread.streams ?? []).some((run) => run.runId !== runId && runIsOpen(run));

/** Folds one live or historical session event into a thread. */
export function applyEvent(thread, event) {
  const next = applyThreadEvent(thread, event);
  const streams = foldRunStreams(thread.streams ?? [], event);
  return streams === (next.streams ?? []) ? next : { ...next, streams };
}

/** Agent events while the Session reads idle open a turn the platform has not said is running (inferred), so it can be stopped. */
const WORK = /^agent\./;

/** What the Mac records of its own side of computer use (who allowed an app, how the reach ended): written as finished tool rows, often just after the turn went idle, so they never start one. */
function macRecord(event) {
  return String(event.part?.call_id ?? "").startsWith("computer-use:") && event.part?.done === true;
}

function inferRunning(thread, items, event) {
  if (thread.status === "idle" && WORK.test(event.type ?? "") && !macRecord(event)) return { ...thread, items, status: "running", inferred: true, runs: runStarted(thread.runs, event.at) };
  return items === thread.items ? thread : { ...thread, items };
}

function applyThreadEvent(thread, event) {
  const runId = eventRunId(event);
  if (event.type === "session.error") {
    const effect = sessionErrorEffect(event.error);
    if (effect.kind === "question-reply") return thread;
    if (effect.kind === "retrying") return { ...thread, activity: bare(effect.words) };
  }
  if (event.type === "agent.tool_use_delta") {
    const drafted = applyToolInput(thread, event);
    return drafted === thread ? thread : inferRunning(thread, drafted.items, event);
  }
  const outcome = questionOutcomeOf(event);
  if (outcome) {
    if (!outcome.callId) return thread;
    let changed = false;
    const items = thread.items.map((item) => {
      if (item.kind !== "tool" || item.name !== "ask_user" || item.callId !== outcome.callId || (outcome.messageId && item.questionMessageId !== outcome.messageId)) return item;
      changed = true;
      return { ...item, args: applyQuestionOutcome(item.args ?? {}, outcome) };
    });
    return changed ? { ...thread, items } : thread;
  }
  const found = itemsFor(event);
  if (found) {
    let items = thread.items;
    for (let item of found) {
      if (item.kind === "tool" && item.outcome !== undefined) {
        // A result carries only call_id. Reused question calls
        // cannot safely be marked answered by a result without message identity.
        const call = items.findLast((existing) => existing.kind === "tool" && existing.callId === item.callId && sameRun(existing.runId, item.runId));
        if (call?.questionMessageId && items.some((existing) => existing.kind === "tool" && existing.callId === item.callId && existing.key !== call.key)) continue;
        if (call) item = { ...item, key: call.key };
      }
      if (item.kind === "tool" && item.outcome === undefined && !item.questionMessageId) {
        const previous = positionOf(items, item.key);
        if (previous >= 0 && items.slice(previous + 1).some((existing) => existing.questionMessageId && existing.callId === item.callId)) {
          items = items.filter((existing) => existing.key !== item.key);
        }
        if (event.type === "agent.tool_use") item = turnKeyed(items, item);
      }
      if (item.questionMessageId) items = items.filter((existing) => !(existing.key === `tool:${item.callId}` && existing.draft !== undefined));
      if (item.kind === "user") items = items.filter((existing) => !samePending(existing, item));
      const known = positionOf(items, item.key) >= 0;
      const ended = known && event.at && item.kind === "tool" && item.outcome !== undefined ? { endedAt: event.at } : {};
      items = upsert(items, event.at && !known ? { ...item, at: event.at } : { ...item, ...ended });
      if (event.type === "agent.tool_use") items = settleDraft(items, item.key);
    }
    if (event.type === "session.error") {
      // A run's failure ends that run; with no other run open it ends the turn.
      if (otherRunOpen(thread, runId)) return { ...thread, items: settleTools(items, runId) };
      return { ...thread, items: settleTools(settleDraft(items)), status: thread.status === "terminated" ? "terminated" : "idle", inferred: false, activity: "", runs: runEnded(thread.runs, event.at) };
    }
    return inferRunning(thread, items, event);
  }
  if (event.type === "agent.status") {
    const level = event.part?.level;
    const settled = level === "idle" || level === "done";
    if (settled && agentStatusEndsTurn(level, Boolean(thread.inferred))) return { ...thread, items: settleTools(thread.items), activity: "", status: "idle", inferred: false, runs: runEnded(thread.runs, event.at) };
    if (settled) return { ...thread, activity: "" };
    return inferRunning({ ...thread, activity: bare(statusLevelWords(level, event.part?.text) ?? TRANSCRIPT_WORDS.working) }, thread.items, event);
  }
  if (event.type === "session.status_running") return { ...thread, status: "running", inferred: false, runs: runStarted(thread.runs, event.at) };
  if (event.type === "session.status_idle") {
    // One run going quiet while another still works leaves the Session running.
    if (otherRunOpen(thread, runId)) return { ...thread, items: settleTools(thread.items, runId) };
    const note = hasOwnCard(thread.items.at(-1)) ? null : stopNote(event.stop_reason);
    const items = note ? upsert(thread.items, { key: `stop:${event.id}`, kind: "note", text: note, ...(runId ? { runId } : {}) }) : thread.items;
    return { ...thread, items: settleTools(settleDraft(items)), status: "idle", inferred: false, activity: "", runs: runEnded(thread.runs, event.at) };
  }
  if (event.type === "agentsky.remote_receipt" && typeof event.text === "string") return { ...thread, items: upsert(thread.items, { key: `receipt:${event.id}`, kind: "note", text: event.text, ...(event.at ? { at: event.at } : {}) }) };
  if (event.type === "user.interrupt") return { ...thread, activity: bare(TRANSCRIPT_WORDS.stopping), items: upsert(thread.items, { key: `stop:${event.id}`, kind: "note", text: t(TRANSCRIPT_WORDS.stopped), ...(runId ? { runId } : {}), ...(event.at ? { at: event.at } : {}) }) };
  if (event.type === "session.status_terminated" || event.type === "session.deleted") return { ...thread, items: settleTools(settleDraft(thread.items)), status: "terminated", activity: "", runs: runEnded(thread.runs, event.at) };
  return thread;
}

const historyItems = new WeakMap();

function recordedItems(event) {
  if (!historyItems.has(event)) historyItems.set(event, itemsFor(event));
  return historyItems.get(event);
}

const stampedItems = new WeakMap();
const joinedItems = new WeakMap();

function stamped(item, field, value) {
  let known = stampedItems.get(item);
  if (!known) stampedItems.set(item, known = new Map());
  const tag = `${field}:${value}`;
  if (!known.has(tag)) known.set(tag, { ...item, [field]: value });
  return known.get(tag);
}

function joinedItem(first, second) {
  let known = joinedItems.get(first);
  if (!known) joinedItems.set(first, known = new WeakMap());
  if (!known.has(second)) known.set(second, { ...first, ...second });
  return known.get(second);
}

/** Rebuilds a thread from its recorded history, keeping anything that arrived live and is not recorded yet. */
function foldHistory(start, events) {
  const items = [];
  const positions = new Map();
  const toolKeys = new Map();
  const callKeys = new Map();
  // Where the newest person turn of each run stands, so a call id used again after it is a new row.
  const lastUser = new Map();
  let lastAnyUser = -1;
  const boundary = (runId) => (runId ? Math.max(lastUser.get(runId) ?? -1, lastUser.get("") ?? -1) : lastAnyUser);
  const put = (item) => {
    const at = positions.get(item.key);
    if (at === undefined) {
      positions.set(item.key, items.length);
      items.push(item);
    } else items[at] = joinedItem(items[at], item);
  };
  let state = { ...start, items: [] };
  for (const event of events) {
    const found = event.type === "session.error" && event.error?.retry_status === "retrying" ? null : recordedItems(event);
    if (!found) {
      const next = applyEvent(event.type === "session.status_idle" && hasOwnCard(items.at(-1)) ? { ...state, items: [items.at(-1)] } : state, event);
      next.items.forEach(put);
      state = { ...next, items: [] };
      continue;
    }
    for (let item of found) {
      if (item.kind === "tool") {
        // Call ids repeat across runs: a result pairs with its own run's call.
        const call = runCallKey(item.callId, item.runId);
        const keys = callKeys.get(call) ?? new Set();
        if (item.outcome !== undefined) {
          const key = toolKeys.get(call);
          if (items[positions.get(key)]?.questionMessageId && keys.size > 1) continue;
          if (key && key !== item.key) item = stamped(item, "key", key);
        } else {
          if (event.type === "agent.tool_use" && positions.has(item.key) && positions.get(item.key) < boundary(item.runId)) item = stamped(item, "key", `${item.key}@${items[boundary(item.runId)].key}`);
          const previous = positions.get(item.key);
          if (!item.questionMessageId && previous !== undefined && items[positions.get(toolKeys.get(call))]?.questionMessageId) {
            items.splice(previous, 1);
            positions.delete(item.key);
            for (let index = previous; index < items.length; index++) positions.set(items[index].key, index);
          }
        }
        keys.add(item.key);
        callKeys.set(call, keys);
        toolKeys.set(call, item.key);
      }
      const known = positions.has(item.key);
      const ends = known && event.at && item.kind === "tool" && item.outcome !== undefined;
      put(event.at && !known ? stamped(item, "at", event.at) : ends ? stamped(item, "endedAt", event.at) : item);
      if (item.kind === "user") {
        const at = positions.get(item.key);
        lastAnyUser = at;
        lastUser.set(item.runId ?? "", at);
      }
    }
    state = { ...state, streams: foldRunStreams(state.streams ?? [], event) };
    if (state.status === "idle" && WORK.test(event.type ?? "")) state = { ...state, status: "running", inferred: true, runs: runStarted(state.runs, event.at) };
  }
  return { ...state, items };
}

export function mergeHistory(thread, events, session) {
  let base = foldHistory({ ...emptyThread(), status: STATUSES.has(session?.status) ? session.status : "idle" }, events);
  base = { ...base, streams: events.reduce(foldRunStreams, []) };
  if (base.inferred) base = { ...base, status: STATUSES.has(session?.status) ? session.status : "idle", inferred: false };
  const recorded = new Set(base.items.map((item) => item.key));
  const said = new Set(base.items.filter((item) => item.kind === "user").map((item) => item.text));
  const live = thread.items.filter((item) => !recorded.has(item.key) && !(item.pending && said.has(item.text)));
  return {
    ...base,
    imported: session ? typeof session.metadata?.importTraceId === "string" && session.metadata.importTraceId.length > 0 : thread.imported === true,
    items: [...base.items, ...live],
    status: thread.loaded || live.length > 0 ? thread.status : base.status,
    activity: thread.activity,
    connection: thread.connection,
    loaded: true,
  };
}

/**
 * Rebuilds a thread from the newest stretch of its history: `earlier` is where
 * older history continues, null when `events` reach the start. History the
 * thread already read further back is kept when it meets the new stretch, so
 * reading the end again does not drop what the person scrolled back to.
 */
export function mergeTail(thread, events, session, earlier) {
  const held = thread.history ?? [];
  const oldest = events[0]?.rowId;
  const meets = typeof oldest === "number" && held.some((event) => event.rowId >= oldest);
  const before = meets ? held.filter((event) => event.rowId < oldest) : [];
  const history = [...before, ...events];
  return { ...mergeHistory(thread, history, session), history, earlier: before.length ? thread.earlier ?? null : earlier ?? null };
}

/** Joins the stretch of history just older than the one the thread holds. */
export function mergeEarlier(thread, events, earlier) {
  const history = [...events, ...(thread.history ?? [])];
  return { ...mergeHistory(thread, history, null), history, earlier: earlier ?? null };
}

/** When the running turn started: the newest message the person sent, or null when the thread holds none. */
export function turnSince(items) {
  for (let index = items.length - 1; index >= 0; index -= 1) if (items[index]?.kind === "user") return items[index].at ?? items[index].recordedAt ?? null;
  return null;
}

/** Shows the person's own message at once; the recorded copy replaces it when it arrives. */
export function addUserMessage(thread, text) {
  return { ...thread, items: [...thread.items, { key: `user:pending-${thread.items.length}`, kind: "user", text: displayText(text), media: [], pending: true, at: new Date().toISOString() }], status: "running", activity: t("Thinking") };
}

const knownFamilies = new WeakMap();

function familyOf(name, args) {
  const patched = ["command", "cmd", "script", "patch", "text"].some((key) => typeof args?.[key] === "string" && args[key].includes("*** Begin Patch"));
  if (patched) return "edit";
  const normal = String(name ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  return FAMILY_OF.get(normal) ?? normal;
}

/** The family a tool belongs to (read, write, edit, terminal, …), whatever its engine calls it. */
export function toolFamily(name, args) {
  if (!args || typeof args !== "object") return familyOf(name, args);
  const known = knownFamilies.get(args);
  if (known?.name === name) return known.family;
  const family = familyOf(name, args);
  knownFamilies.set(args, { name, family });
  return family;
}

const firstText = (args, keys) => keys.map((key) => args?.[key]).find((value) => typeof value === "string" && value.trim()) ?? "";
const baseName = (path) => String(path).split("/").filter(Boolean).pop() ?? "";
const clamp = (text, limit = 80) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);

/** One plain sentence for what a tool call did, as the web transcript words it. */
export function toolSentence({ name, args }) {
  const family = toolFamily(name, args);
  if (FIXED_SENTENCES[family]) return FIXED_SENTENCES[family];
  const reach = reachToolSentence(name, args);
  if (reach) return t(reach.text, reach.values);
  if (/^browser[_-]/.test(String(name ?? "").toLowerCase())) return t("Used the browser");
  const file = baseName(firstText(args, ["path", "file_path", "filePath", "file"]));
  const pattern = firstText(args, ["pattern", "query", "q", "glob"]);
  if (family === "edit") return t("Edited {file}", { file: file || t("a file") });
  if (family === "write") return t("Wrote {file}", { file: file || t("a file") });
  if (family === "read") return t("Read {file}", { file: file || t("a file") });
  if (family === "terminal") {
    const command = firstText(args, ["command", "cmd", "script"]).split("\n")[0].replace(/<<-?\s*['"]?\w+['"]?.*$/, "").replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+/, "").trim();
    const waited = /^(?:date \+%s\s*[;&]+\s*)?sleep\s+(\d+)(?:\s*[;&]+\s*date \+%s)?\s*$/.exec(command);
    if (waited) return t("Waited {seconds} s", { seconds: waited[1] });
    return command ? t("Ran {what}", { what: clamp(command) }) : t("Ran a command");
  }
  if (family === "glob") return pattern ? t("Found files matching {pattern}", { pattern: clamp(pattern) }) : t("Found files");
  if (family === "grep") return pattern ? t("Searched code for {pattern}", { pattern: clamp(pattern) }) : t("Searched code");
  if (family === "search") return pattern ? t("Searched for {pattern}", { pattern: clamp(pattern) }) : t("Searched");
  if (family === "web_search") return firstText(args, ["query", "q"]) ? t("Searched the web for \"{query}\"", { query: clamp(firstText(args, ["query", "q"])) }) : t("Searched the web");
  if (family === "web_fetch") return firstText(args, ["url"]) ? t("Fetched {url}", { url: clamp(firstText(args, ["url"]).replace(/^https?:\/\//, "")) }) : t("Fetched a URL");
  if (family === "skill") return firstText(args, ["skill", "name"]) ? t("Ran {what}", { what: clamp(firstText(args, ["skill", "name"])) }) : t("Ran a skill");
  const words = String(name ?? "").replace(/^mcp__[^_]+(?:_[^_]+)*__/, "").replace(/[_-]+/g, " ").trim();
  return /^[A-Za-z][A-Za-z0-9 ._-]{0,39}$/.test(words) && words !== "tool" ? t("Ran {what}", { what: words }) : t("Ran a tool");
}

/**
 * Each changed file's path as the card shows it: what follows the folders all
 * the files share, and at most its last three parts, so a worktree's long
 * absolute prefix does not push the file names off the card. A lone file keeps
 * its parent folder. The full path stays in the tooltip.
 */
export function shortPaths(paths) {
  const split = paths.map((path) => String(path).split("/"));
  const folders = split.map((parts) => parts.slice(0, -1));
  let shared = 0;
  while (folders.every((parts) => shared < parts.length && parts[shared] === folders[0][shared])) shared += 1;
  if (paths.length === 1) shared = Math.max(0, folders[0].length - 1);
  return split.map((parts) => {
    const rest = parts.slice(shared).filter((part, index) => part || index > 0);
    return rest.length > 3 ? `…/${rest.slice(-3).join("/")}` : rest.join("/") || parts.join("/");
  });
}

/** A tool's result as text to read: its one text field when it has one, else the whole value. */
export function resultText(result) {
  if (result === null || result === undefined) return "";
  if (typeof result === "string") return result;
  if (result.type === "commandExecution") return typeof result.aggregatedOutput === "string" ? result.aggregatedOutput : "";
  const keys = Object.keys(result);
  const single = keys.length === 1 && ["message", "output", "text", "stdout", "content", "result", "error"].includes(keys[0]) ? result[keys[0]] : null;
  return typeof single === "string" ? single : JSON.stringify(result, null, 2);
}

const lineCount = (text) => (typeof text === "string" && text ? text.split("\n").length : 0);

const REPEATS_FOLDED = 3;

/**
 * A run of work's steps with each loop folded: a tool call, or a pair of them, that repeats back to back at least three
 * times in the same words (polling a page, `sleep 15` then a check) becomes one `repeat` entry carrying its calls. A
 * failed or unfinished call never folds, so it stays in sight.
 */
export function foldRepeats(steps) {
  const line = (item) => (item?.kind === "tool" && item.outcome !== undefined && item.outcome !== "error" && item.outcome !== "cancelled" ? toolSentence(item) : null);
  const out = [];
  let index = 0;
  while (index < steps.length) {
    let folded = null;
    for (const period of [1, 2]) {
      const head = steps.slice(index, index + period).map(line);
      if (head.length < period || head.some((words) => words === null) || (period === 2 && head[0] === head[1])) continue;
      let count = 1;
      while (steps.slice(index + count * period, index + (count + 1) * period).map(line).join("\u0000") === head.join("\u0000")) count += 1;
      if (count >= REPEATS_FOLDED) { folded = { period, count, lines: head }; break; }
    }
    if (!folded) {
      out.push(steps[index]);
      index += 1;
      continue;
    }
    const items = steps.slice(index, index + folded.period * folded.count);
    out.push({ kind: "repeat", key: `repeat:${items[0].key}`, items, line: folded.lines.join(" · "), count: folded.count });
    index += items.length;
  }
  return out;
}

/** The files a run of tool calls changed, one entry per path in first-seen order, with the lines added and removed. */
export function changedFiles(tools) {
  const files = new Map();
  for (const tool of tools) {
    if (tool.outcome !== "ok") continue;
    const family = toolFamily(tool.name, tool.args);
    const path = firstText(tool.args, ["file_path", "path", "filename"]);
    if ((family !== "edit" && family !== "write") || !path) continue;
    const edits = Array.isArray(tool.args?.edits) ? tool.args.edits : [tool.args];
    const added = family === "write" ? lineCount(firstText(tool.args, ["content", "text", "contents"])) : edits.reduce((sum, edit) => sum + lineCount(edit?.new_string), 0);
    const removed = family === "write" ? 0 : edits.reduce((sum, edit) => sum + lineCount(edit?.old_string), 0);
    const entry = files.get(path) ?? { path, added: 0, removed: 0, callId: tool.callId };
    files.set(path, { ...entry, added: entry.added + added, removed: entry.removed + removed, callId: tool.callId });
  }
  return [...files.values()];
}

/** The question a tool call asks, or null when the call is not a well-formed question. */
export function questionOf(item) {
  const args = item?.args;
  if (item?.kind !== "tool" || item.name !== "ask_user" || typeof args?.question !== "string" || !args.question.trim() || typeof args.requestId !== "string") return null;
  const options = (Array.isArray(args.options) ? args.options : []).filter((option) => typeof option?.id === "string" && typeof option?.label === "string");
  const allowFreeText = args.allowFreeText !== false;
  if (!options.length && !allowFreeText && args.input?.type !== "files") return null;
  return {
    requestId: args.requestId,
    rawQuestion: JSON.parse(JSON.stringify(args)),
    question: args.question.trim(),
    options,
    allowFreeText,
    input: args.input?.type === "files" ? { type: "files", multiple: args.input.multiple === true } : undefined,
    allowMultiple: args.allowMultiple === true,
    kind: typeof args.kind === "string" ? args.kind : null,
    subject: typeof args.subject === "string" && args.subject ? args.subject : null,
    controlled: args.input?.type === "files" || QUESTION_CONTROLS.some((key) => Boolean(args[key])),
    requiredUserId: typeof args.requiredUserId === "string" && args.requiredUserId ? args.requiredUserId : null,
    cancelled: Boolean(args.cancelledAt),
    expiresAt: typeof args.expiresAt === "string" ? args.expiresAt : null,
    expired: typeof args.expiresAt === "string" && Date.parse(args.expiresAt) <= Date.now(),
  };
}

const replyPrefix = (question) => `In response to "${question.question}" [${question.requestId}]:\n`;

/** The message that answers a question: `{optionId}`, `{optionIds}` or `{text}`, in the words the platform reads back. */
export function questionReply(question, answer) {
  const label = (id) => question.options.find((option) => option.id === id)?.label ?? id;
  const said = "text" in answer ? answer.text.trim()
    : "optionIds" in answer || question.allowMultiple ? JSON.stringify((answer.optionIds ?? [answer.optionId]).map(label))
    : label(answer.optionId);
  return `${replyPrefix(question)}${said}`;
}

function answerTo(question, item, later) {
  if (item.result?.error === "Question cancelled") return { cancelled: true };
  const given = item.result?.answer;
  if (question.input?.type === "files") {
    const reply = later.find(entry => entry.kind === "user" && entry.fileReply?.requestId === question.requestId && entry.fileReply.question === question.question);
    const ids = Array.isArray(given?.fileIds) && given.fileIds.length ? given.fileIds : reply?.fileReply.fileIds;
    if (ids) {
      const names = ids.map(id => reply?.media?.find(media => media.source?.fileId === id)?.name)
        .filter(name => name && name !== "File" && name !== "Image");
      return { answer: names.length === ids.length ? names.join(", ") : "Files attached", fileAnswer: true, pending: reply?.pending === true };
    }
  }
  const labels = (ids) => ids.map((id) => question.options.find((option) => option.id === id)?.label ?? id).join(", ");
  if (Array.isArray(given)) return { answer: labels(given) };
  if (typeof given === "string" && given) return { answer: given };
  const reply = later.find((entry) => entry.kind === "user" && entry.text.startsWith(replyPrefix(question)));
  if (!reply) return {};
  const said = reply.text.slice(replyPrefix(question).length);
  try {
    const picked = JSON.parse(said);
    if (Array.isArray(picked) && picked.every((entry) => typeof entry === "string")) return { answer: picked.join(", "), pending: reply.pending === true };
  } catch {}
  return { answer: said, pending: reply.pending === true };
}

function endOf(item) {
  return item.streamEnd ?? item.streamIndex;
}

function streamOwner(folded, item) {
  for (let index = folded.length - 1; index >= 0; index -= 1) {
    const prior = folded[index];
    if (prior.kind === "user") return -1;
    if (prior.kind === item.kind && prior.streamId === item.streamId) return index;
  }
  return -1;
}

function joined(prior, item, after) {
  const [head, tail] = after ? [prior, item] : [item, prior];
  return {
    ...prior,
    text: head.text + tail.text,
    streamIndex: head.streamIndex,
    streamEnd: endOf(tail),
    messageId: after ? item.messageId ?? prior.messageId : prior.messageId,
    ...(prior.kind === "agent" ? { media: [...(head.media ?? []), ...(tail.media ?? [])] } : {}),
  };
}

/**
 * One item per streamed block: an engine that sends its reply, or its thinking,
 * as indexed fragments of one stream shows it as one message, as the web does,
 * even when a tool call or thinking of another stream arrived between two
 * fragments. A repeated fragment is dropped; the joined message answers to the
 * latest fragment's message id and keeps the first fragment's key.
 */
export function coalesceStreams(items) {
  const folded = [];
  for (const item of items) {
    const owner = item.streamId ? streamOwner(folded, item) : -1;
    const prior = owner === -1 ? null : folded[owner];
    if (prior && item.streamIndex >= prior.streamIndex && endOf(item) <= endOf(prior)) continue;
    if (prior && item.streamIndex === endOf(prior) + 1) folded[owner] = joined(prior, item, true);
    else if (prior && endOf(item) + 1 === prior.streamIndex) folded[owner] = joined(prior, item, false);
    else folded.push(item);
  }
  return folded;
}

/** Finds downloadable platform files mentioned in an assembled reply. */
export function referencedFiles(text, existing = []) {
  const seen = new Set(existing.map((entry) => entry.source?.fileId));
  const files = [];
  for (const match of String(text).matchAll(/blob:\/\/assets\/([A-Za-z0-9]+)(?![A-Za-z0-9_-])/g)) {
    const fileId = `file_${match[1]}`;
    if (seen.has(fileId)) continue;
    seen.add(fileId);
    const preceding = String(text).slice(Math.max(0, match.index - 160), match.index);
    const before = preceding.slice(preceding.lastIndexOf(ASSET_PREFIX) + 1);
    const label = /\[([^\]\n]+)\]\($/.exec(before)?.[1]?.trim();
    const nearby = before.replace(/\[[^\]\n]*\]\($/, "").match(/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.[A-Za-z][A-Za-z0-9]{0,7}\b/g)?.pop();
    const name = (label && FILE_NAME.test(label) ? label : null) || (label && !GENERIC_LABEL.test(label) ? label : null) || nearby || "File";
    files.push({ type: "file", name, source: { fileId, name } });
  }
  return files;
}

/** How long a run of work took, in the web's words: "Worked for 45s", "Worked for 2m 5s". */
export function workedFor(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return t("Worked for {time}", { time: total < 60 ? t("{seconds}s", { seconds: total }) : t("{minutes}m {seconds}s", { minutes: Math.floor(total / 60), seconds: total % 60 }) });
}

const RECEIPT_SLACK_MS = 2_000;

/**
 * The thinking of each turn labelled with how long that turn ran, from the
 * session's usage receipts (`[{ at, durationMs }]`, oldest first), as the web
 * labels it: each receipt belongs to the newest agent message recorded by its
 * time, a turn's receipts add up, and the sum lands on the last thinking
 * before that message in the same turn. A turn with a receipt of unknown
 * length, or none, keeps its thinking unlabelled.
 */
export function withTurnDurations(items, receipts) {
  if (!receipts?.length) return items;
  items = coalesceStreams(items);
  const answers = items.flatMap((item, index) => (item.kind === "agent" && item.at ? [{ index, at: new Date(item.at).getTime() }] : []));
  if (!answers.length) return items;
  const turnMs = new Map();
  const newestFirst = [...answers].reverse();
  receipts.forEach((receipt, position) => {
    const at = new Date(receipt.at).getTime();
    const owner = newestFirst.find((answer) => answer.at <= at + RECEIPT_SLACK_MS) ?? answers[Math.min(position, answers.length - 1)];
    const known = turnMs.has(owner.index) ? turnMs.get(owner.index) : 0;
    turnMs.set(owner.index, known === null || receipt.durationMs === null ? null : known + receipt.durationMs);
  });
  const next = [...items];
  for (const [index, ms] of turnMs) {
    if (ms === null) continue;
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const candidate = next[cursor];
      if (candidate.kind === "user" || turnMs.has(cursor)) break;
      if (candidate.kind === "reasoning") {
        next[cursor] = { ...candidate, durationSeconds: ms / 1000 };
        break;
      }
    }
  }
  return next;
}

const timeOf = (item) => stamp(item?.at ?? item?.recordedAt);

function replyTook(turn, settled) {
  const sent = timeOf(turn.start);
  const replied = turn.items.filter((item) => item.kind === "agent" && timeOf(item) !== null).pop();
  return settled && sent !== null && replied ? Math.max(0, timeOf(replied) - sent) : null;
}

/**
 * The transcript as rows to draw: a time above each gap of fifteen minutes,
 * consecutive tool calls and thinking as one run of work with the agent's words between runs left in the conversation, a question, a credential request and a
 * schedule receipt each as a card of its own, and at the end of the turn that produced them one strip of the artifacts it saved
 * and the Library results (`<appBase>/library/results/<id>`) its replies and tool results linked.
 */
export function layout(items, { artifacts = [], running = false, imported = false, runLabel = null, appBase = null } = {}) {
  items = coalesceStreams(items);
  // Several runs in one Session read as separate streams: a heading where the run changes, and no work row holds two runs.
  let headedRun = null;
  const turns = [{ start: null, items: [] }];
  for (const item of items) {
    if (item.kind === "user") turns.push({ start: item, items: [item] });
    else turns[turns.length - 1].items.push(item);
  }
  const produced = turnArtifactStrips(turns.map((turn) => turn.start?.at ?? null), artifacts);
  const rows = imported ? [{ kind: "import-origin", key: "import-origin" }] : [];
  let last = null;
  let position = 0;
  const achieved = goalAchievements(items);
  const lastAgent = items.filter((item) => item.kind === "agent" && item.text).pop()?.key ?? null;
  const definedGoals = new Set();
  turns.forEach((turn, index) => {
    const said = new Set();
    const lastWork = turn.items.findLastIndex((item) => item.kind === "tool" || item.kind === "reasoning");
    const settled = index < turns.length - 1 || !running;
    // While a turn runs, words followed by more steps are still on the way, not its answer.
    const answerAt = turn.items.findLastIndex((item) => item.kind === "agent" && item.text);
    const answer = answerAt >= 0 && (settled || answerAt > lastWork) ? turn.items[answerAt].key : null;
    const tookMs = replyTook(turn, settled);
    const between = new Set(turn.items.slice(0, Math.max(0, lastWork)).filter((item) => item.kind === "agent").map((item) => item.key));
    let work = null;
    let firstWork = null;
    let answered = false;
    for (const item of turn.items) {
      position += 1;
      if (runLabel && item.runId && item.runId !== headedRun) {
        headedRun = item.runId;
        const text = runLabel(item.runId);
        if (text) {
          rows.push({ kind: "run-heading", key: `run-heading:${item.key}`, runId: item.runId, text });
          work = null;
        }
      }
      if (item.kind === "goal") {
        const goalKey = item.goalId ?? item.key;
        if (item.event === "defined" && item.text && !definedGoals.has(goalKey)) {
          definedGoals.add(goalKey);
          rows.push({ kind: "goal-objective", key: item.key, text: item.text });
        } else if (item.event === "status" && item.status === "stopped" && item.stopReason !== "cleared") {
          rows.push({ kind: "goal-stop", key: item.key, stopReason: item.stopReason });
        }
        continue;
      }
      const notice = item.kind === "user" ? platformNotice(item.text) : null;
      if (notice) {
        rows.push({ kind: "platform-notice", key: item.key, text: notice });
        continue;
      }
      if (item.kind === "error" && said.has(item.text)) continue;
      if (item.kind === "error" || item.kind === "agent") said.add(item.text);
      const narration = item.kind === "agent" && between.has(item.key) && item.key !== answer && Boolean(item.text) && !item.media?.length && !achieved.get(item.key);
      // A turn's steps and the words between them fold into one line above the answer: while it runs that line says what
      // is being done now, and once it is done, how long it worked.
      if (narration && (!work || work.items[0]?.runId === item.runId)) {
        if (!work) {
          work = { kind: "work", key: `work:${item.key}`, items: [], startedAt: turn.start?.at ?? null };
          firstWork ??= work;
          rows.push(work);
        }
        work.items.push(item);
        continue;
      }
      // Steps after the answer (how the Mac's computer use ended, a last check, a turn paused mid-way) join the turn's
      // one line of steps, so a finished turn stays its question, that line and its answer.
      if (settled && answered && firstWork && (item.kind === "tool" || item.kind === "reasoning") && firstWork.items[0]?.runId === item.runId && !questionOf(item) && !secretRequestOf(item) && !isScheduleTool(item.name, item.args)) {
        firstWork.items.push(item);
        continue;
      }
      if (work && work.items[0]?.runId === item.runId && (item.kind === "tool" || item.kind === "reasoning") && !questionOf(item) && !secretRequestOf(item) && !(item.kind === "tool" && isScheduleTool(item.name, item.args))) {
        work.items.push(item);
        continue;
      }
      if (item.kind === "note" && item.text === "Stopped" && rows.at(-1)?.kind === "work") {
        rows.at(-1).stopped = true;
        continue;
      }
      const at = item.at ? new Date(item.at).getTime() : null;
      if (at !== null && (last === null || at - last > GAP_MS)) rows.push({ kind: "time", key: `time:${item.key}`, at: item.at });
      if (at !== null) last = at;
      const question = questionOf(item);
      const secret = question ? null : secretRequestOf(item);
      const previous = rows[rows.length - 1];
      if (question) {
        rows.push({ kind: "question", key: `question:${item.key}`, item, question, ...answerTo(question, item, items.slice(position)) });
        work = null;
      } else if (secret) {
        rows.push({ kind: "secret", key: `secret:${item.key}`, item, request: secret, answered: secretAnswered(secret, items.slice(position)) });
        work = null;
      } else if (item.kind === "tool" && isScheduleTool(item.name, item.args)) rows.push({ kind: "schedule", key: `schedule:${item.key}`, item });
      else if ((item.kind === "tool" || item.kind === "reasoning") && previous?.kind === "work" && previous.items[0]?.runId === item.runId) previous.items.push(item);
      else if (item.kind === "tool" || item.kind === "reasoning") {
        work = { kind: "work", key: `work:${item.key}`, items: [item], startedAt: turn.start?.at ?? null };
        firstWork ??= work;
        rows.push(work);
      }
      else if (item.kind === "agent") {
        work = null;
        rows.push({ ...item, media: [...(item.media ?? []), ...referencedFiles(item.text, item.media)], last: item.key === lastAgent, achieved: achieved.get(item.key) ?? null, ...(narration ? { narration: true } : {}) });
        if (item.key === answer) answered = true;
      }
      else rows.push(item.kind === "user" && item.run && tookMs !== null ? { ...item, tookMs } : item);
    }
    if (settled && firstWork) {
      const ends = turn.items.map((item) => timeOf({ at: item.endedAt ?? item.at })).filter((at) => at !== null);
      firstWork.settled = true;
      firstWork.endedAt = ends.length ? new Date(Math.max(...ends)).toISOString() : null;
    }
    const linked = index > 0 ? linkedResults(turn.items.flatMap((item) => (item.kind === "agent" ? [item.text] : item.kind === "tool" ? [item.result] : [])), appBase) : [];
    const strip = stripItems(produced[index], linked);
    if (strip.length) rows.push({ kind: "artifacts", key: `artifacts:${turn.start?.key ?? index}`, items: strip });
  });
  return rows;
}

/** The plan to pin above the composer: the latest turn's newest plan, open while the turn runs, else folded to its count. */
export function threadPinnedPlan(items, running) {
  const marks = items.map((item) => {
    if (item.kind === "user") return "user";
    if (item.kind !== "tool" || toolFamily(item.name, item.args) !== "todo") return null;
    const steps = planChecklist(item.args);
    return steps ? { steps, failed: item.outcome === "error" } : null;
  });
  return pinnedPlan(latestTurnPlan(marks), { running });
}

/** Every video the agent delivered, oldest first, numbered as a Hypit director's cuts: its own title, else "Cut n". */
export function hypitCuts(items) {
  const cuts = [];
  for (const item of items) {
    if (item.kind !== "agent") continue;
    for (const media of item.media ?? []) {
      if (media.type !== "video" || !media.source) continue;
      const index = cuts.length + 1;
      const named = String(media.name ?? "").trim();
      cuts.push({ index, title: named && named !== "Video" ? named : t("Cut {index}", { index }), source: media.source });
    }
  }
  return cuts;
}

function newestLine(items) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind === "reasoning" || (item.kind === "goal" && item.event !== "defined")) continue;
    const text = item.kind === "tool" ? `${item.outcome === "error" ? "✗" : item.outcome === "cancelled" ? "⊘" : "✓"} ${item.name ?? "tool"}` : item.summary || item.text || (item.media?.length ? "Attachment" : "");
    if (text) return { text: text.replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim(), at: item.at ?? null };
  }
  return null;
}

const previews = new WeakMap();

/** The one line a conversation list shows for a thread: its latest words and when they were said. */
export function preview(thread) {
  const { items } = thread;
  if (previews.has(items)) return previews.get(items);
  let line = null;
  for (let end = items.length; end > 0 && !line;) {
    let start = end - 1;
    while (start > 0 && items[start].kind !== "user") start -= 1;
    line = newestLine(coalesceStreams(items.slice(start, end)));
    end = start;
  }
  previews.set(items, line);
  return line;
}

export function withConnection(thread, connection) {
  return { ...thread, connection };
}

/** Whether a row is an Ask still waiting on the person: a question or credential request with no answer, not closed. */
export function isOpenAsk(row) {
  if (row.kind === "question") return !row.answer && !row.cancelled && !row.question?.cancelled && !row.question?.expired;
  if (row.kind === "secret") return !row.answered;
  return false;
}

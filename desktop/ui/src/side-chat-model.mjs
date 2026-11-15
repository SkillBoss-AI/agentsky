import { redactValue, redactText } from "./redact.mjs";

/** Transcript budget. Older turns drop first; the latest work matters most. */
export const SIDE_CHAT_CONTEXT_CHARS = 48_000;
const TURN_CHARS = 4_000;
const TOOL_ARG_CHARS = 400;
const QUOTE_CHARS = 4_000;
const STORAGE_PREFIX = "side-chat:";

const clip = (text, limit) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);

function argsLine(args) {
  if (args === undefined || args === null) return "";
  const shown = typeof args === "string" ? args : JSON.stringify(redactValue(args));
  return redactText(shown ?? "").replace(/\s*\n\s*/g, " ");
}

/**
 * The conversation as the side model reads it, as the web builds it: user and
 * agent turns plus one line per tool call, credentials masked, newest kept
 * when the budget runs out.
 */
export function sideChatTranscript(items, budget = SIDE_CHAT_CONTEXT_CHARS) {
  const blocks = [];
  for (const item of items) {
    if (item.kind === "tool") {
      blocks.push(`[tool ${item.name}${item.outcome === "error" ? " (failed)" : ""}] ${clip(argsLine(item.args), TOOL_ARG_CHARS)}`);
      continue;
    }
    if (item.kind !== "user" && item.kind !== "agent") continue;
    const text = typeof item.text === "string" ? redactText(item.text).trim() : "";
    if (text) blocks.push(`${item.kind === "user" ? "User" : "Agent"}: ${clip(text, TURN_CHARS)}`);
  }
  const kept = [];
  let used = 0;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (used + block.length + 1 > budget) {
      kept.push("[earlier transcript omitted]");
      break;
    }
    kept.push(block);
    used += block.length + 1;
  }
  return kept.reverse().join("\n");
}

/** `/side`, `/side question…` → the question (possibly empty); anything else → null. */
export function parseSideCommand(text) {
  const match = /^\/side(?:\s+([\s\S]*))?$/i.exec(String(text ?? "").trim());
  return match ? (match[1] ?? "").trim() : null;
}

/** A selected passage as a side chat quote. */
export function quoteOf(text) {
  const trimmed = String(text ?? "").trim();
  return trimmed ? trimmed.slice(0, QUOTE_CHARS) : null;
}

/** One session's side conversation as `storage` kept it for this window's lifetime. */
export function readSideThread(storage, sessionId) {
  if (!sessionId) return [];
  try {
    const parsed = JSON.parse(storage?.getItem(`${STORAGE_PREFIX}${sessionId}`) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((entry) => (entry?.role === "user" || entry?.role === "assistant") && typeof entry.content === "string") : [];
  } catch {
    return [];
  }
}

/** Keeps a session's side conversation; an empty one is forgotten. */
export function writeSideThread(storage, sessionId, thread) {
  if (!sessionId) return;
  try {
    if (thread.length === 0) storage?.removeItem(`${STORAGE_PREFIX}${sessionId}`);
    else storage?.setItem(`${STORAGE_PREFIX}${sessionId}`, JSON.stringify(thread));
  } catch {}
}

/** The side conversation so far as the route takes it: roles and words only. */
export function sideHistory(thread) {
  return thread.map(({ role, content }) => ({ role, content }));
}

/** The notes tool the agent records notes with. */
export const NOTES_TOOL_NAME = "notes.record";

/**
 * The notes the agent recorded with `notes.record`, in order. A call without
 * note text is kept and marked `malformed`, never shown as a recorded note.
 */
export function recordedNotes(items) {
  return items.filter((item) => item.kind === "tool" && item.name === NOTES_TOOL_NAME).map((item) => {
    const args = item.args && typeof item.args === "object" ? item.args : {};
    const note = typeof args.note === "string" ? args.note.trim() : "";
    const key = String(item.key ?? "");
    return { id: typeof args.id === "string" ? args.id : key, key, note, at: item.at ?? "", pending: item.outcome === undefined, malformed: note === "" };
  });
}

/** Whether the conversation offers Notes: its agent declared the tool, or has called it. */
export function offersNotes(chat, items) {
  return (Array.isArray(chat?.capabilities) && chat.capabilities.includes(NOTES_TOOL_NAME)) || items.some((item) => item.kind === "tool" && item.name === NOTES_TOOL_NAME);
}

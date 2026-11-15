/** Where the marks of this Mac's own chats are kept, so a restart does not lose them. */
export const LOCAL_MARKS_KEY = "agentsky:local-chat-marks";

const KINDS = new Set(["done", "failed"]);

/** The stored marks: chat id to `done` (a reply not looked at) or `failed` (a run that stopped on an error). */
export function readLocalMarks(raw) {
  try {
    const parsed = JSON.parse(raw ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed).filter(([id, kind]) => id && KINDS.has(kind)));
  } catch {
    return new Map();
  }
}

/** The marks as they are stored. */
export function writeLocalMarks(marks) {
  return JSON.stringify(Object.fromEntries(marks));
}

/** The marks after one chat's run ended. A finished run does not cover the failure of the same run. */
export function markLocal(marks, chatId, kind) {
  if (!KINDS.has(kind) || marks.get(chatId) === kind || (kind === "done" && marks.get(chatId) === "failed")) return marks;
  return new Map(marks).set(chatId, kind);
}

/** The marks after a chat was looked at or ran again. */
export function clearLocal(marks, chatId) {
  if (!marks.has(chatId)) return marks;
  const next = new Map(marks);
  next.delete(chatId);
  return next;
}

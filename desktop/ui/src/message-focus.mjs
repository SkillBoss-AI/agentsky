// Search results open a chat; this remembers which message of it the person searched for, so the transcript can scroll
// to it once its rows are drawn. One request at a time, tied to one chat, and it expires: a hit that never appears
// (an older page of history not loaded) must not scroll an unrelated later visit.

const TTL_MS = 15_000;
let pending = null;

/** Remembers that the next draw of `chatId` should reveal `messageId`. Blank ids clear it. */
export function requestMessageFocus(chatId, messageId, now = Date.now()) {
  pending = chatId && messageId ? { chatId: String(chatId), messageId: String(messageId), at: now } : null;
}

/** The message to reveal in `chatId`, or null when none was asked for, it was for another chat or it expired. Does not consume. */
export function peekMessageFocus(chatId, now = Date.now()) {
  if (!pending) return null;
  if (now - pending.at > TTL_MS) { pending = null; return null; }
  return pending.chatId === String(chatId) ? pending.messageId : null;
}

/** The request was satisfied. */
export function clearMessageFocus() { pending = null; }

/** Rows carry `data-message-key` as `user:<id>` or `agent:<id>`; a hit's message id may be either. */
export function messageFocusSelector(messageId) {
  const id = String(messageId).replace(/["\\]/g, "\\$&");
  return `[data-message-key="user:${id}"],[data-message-key="agent:${id}"]`;
}

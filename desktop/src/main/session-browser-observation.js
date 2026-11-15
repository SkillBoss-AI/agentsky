"use strict";

/** Resolves the existing local-sync session identity to exactly one already-open BrowserReach. */
async function observeLocalSessionBrowser({ sessionId, workspace, current }, { sync, chats, reaches, linkedReaches = new Map() }) {
  const bound = [...linkedReaches.values()].filter(entry => entry.sessionId === sessionId && !entry.loginInvalidated);
  if (bound.length) {
    if (bound.length !== 1) return { open: false };
    const entry = bound[0];
    return entry.reach.observeFrame(async () => await current() && [...linkedReaches.values()].includes(entry) && entry.sessionId === sessionId && !entry.loginInvalidated);
  }
  const source = sync?.syncedAs(sessionId);
  if (!source || source.origin !== "app" || (source.workspace || null) !== (workspace || null) || !await current()) return { open: false };
  const chat = chats().find(entry => sync.keyForChat(entry) === source.key);
  if (!chat || chat.lifted) return { open: false };
  const belongs = reach => (reaches.has(reach) && reach.chatId === String(chat.chatId)) || [...linkedReaches.values()].some(entry => entry.reach === reach && entry.chatId === String(chat.chatId) && !entry.sessionId);
  const candidates = [...new Set([...reaches, ...[...linkedReaches.values()].map(entry => entry.reach)])].filter(reach => belongs(reach) && reach.state !== "ended");
  if (candidates.length !== 1) return { open: false };
  const reach = candidates[0];
  return reach.observeFrame(async () => {
    const fresh = sync.syncedAs(sessionId);
    return await current() && fresh?.key === source.key && (fresh.workspace || null) === (workspace || null)
      && chats().some(entry => entry.chatId === chat.chatId && !entry.lifted && sync.keyForChat(entry) === source.key)
      && belongs(reach);
  });
}

module.exports = { observeLocalSessionBrowser };

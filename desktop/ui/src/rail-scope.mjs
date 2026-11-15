const TEAM_SHOWN = 5;

/** The rows of the workspace's section: the first few, or all of them once See all was pressed. `more` says whether See all has anything to add. */
export function teamSectionRows(rows, expanded) {
  return { shown: expanded ? rows : rows.slice(0, TEAM_SHOWN), more: rows.length > TEAM_SHOWN };
}

/** Teammates' threads whose words match, one hit each, from a search of the chats the person may read; a private thread is never in `found`. */
export function teamMessageHits(found, teamRows) {
  const hits = new Map();
  for (const entry of found) {
    const raw = entry.ref?.sessionId;
    const row = raw && teamRows.find((candidate) => candidate.thread.id === raw || candidate.thread.id === `sess_${raw}`);
    if (row && !hits.has(row.thread.id)) hits.set(row.thread.id, { row, hit: { id: row.thread.id, label: row.thread.title, sessionId: row.thread.id, messageId: entry.ref.messageId, snippet: entry.snippet } });
  }
  return [...hits.values()];
}

/** Whether changing a chat's archived state removes it from the current list. All keeps either state visible. */
export function archiveHidesChat(filter, archived) {
  if (filter === "all") return false;
  return filter === "archived" ? !archived : archived;
}

const updated = (chat) => (typeof chat.updatedAt === "number" ? chat.updatedAt : Date.parse(chat.updatedAt ?? "") || 0);

/**
 * The account's chats the rail lists under a thread filter, as the web's menu offers them: `active` (the default) the
 * chats not archived, `archived` only the archived ones, `all` both, newest first, each keeping its `archived` flag so
 * its row is tagged.
 */
export function chatsAt(filter, chats, archived) {
  const active = (chats ?? []).filter((chat) => !chat.archived);
  if (filter === "archived") return archived ?? [];
  if (filter !== "all") return active;
  const listed = new Set(active.map((chat) => chat.id));
  return [...active, ...(archived ?? []).filter((chat) => !listed.has(chat.id))].sort((a, b) => updated(b) - updated(a));
}

/**
 * The chats on this Mac the rail lists: all but the follow-ups a finished meeting starts on its own (the shell names
 * them `meeting-…`), until one has something for the person; the rest open from the meeting's note. The selected one
 * stays, so its row shows while open.
 */
export function localChatsAt(localChats, selected, { archived = false } = {}) {
  return (localChats ?? []).filter((chat) => (archived || !chat.archivedAt) && (!String(chat.chatId).startsWith("meeting-") || chat.surfaced === true || chat.chatId === selected));
}

/** The chats on this Mac the person archived. */
export function localChatsArchived(localChats) {
  return (localChats ?? []).filter((chat) => Boolean(chat.archivedAt));
}

/**
 * The cloud chats that stand for a chat still on this Mac: the one it landed from, and the copy an unfinished move to the
 * cloud made. The rail lists such a chat once, as the chat on this Mac; once the move finishes, the cloud chat takes over.
 */
export function cloudCopiesOfMacChats(localChats) {
  return new Set((localChats ?? []).filter((chat) => !chat.lifted).flatMap((chat) => [chat.landed?.threadId, chat.liftRequest?.target?.threadId]).filter(Boolean));
}

/** Days a waiting chat stays under Needs you after it last changed; an older one waits in Chats instead. */
export const NEEDS_YOU_DAYS = 3;

/** Whether a chat that waits on the person changed recently enough to be listed under Needs you. */
export function recentEnoughForNeedsYou(updatedAt, now = Date.now()) {
  const at = typeof updatedAt === "number" ? updatedAt : Date.parse(updatedAt ?? "");
  return Number.isFinite(at) && at > 0 && now - at <= NEEDS_YOU_DAYS * 86_400_000;
}

/** Chats newest first by when they last changed: the one order the rail and the Chats page list chats in. Ties keep their order. */
export function newestFirst(rows, changedAt = (row) => row.updatedAt) {
  const at = (row) => { const value = changedAt(row); return typeof value === "number" ? value : Date.parse(value ?? "") || 0; };
  return rows.map((row, index) => ({ row, index, at: at(row) })).sort((a, b) => b.at - a.at || a.index - b.index).map(({ row }) => row);
}

/** Rows in their order, with the chats on this Mac that are waiting on the person first, so a newer chat never buries one. */
export function needsYouFirst(rows) {
  const waiting = (entry) => localWaits(entry.lc ?? entry);
  return [...rows.filter(waiting), ...rows.filter((entry) => !waiting(entry))];
}

/** The chats on this Mac the rail's "needs you" view lists. */
export function localChatsNeedingYou(localChats) {
  return (localChats ?? []).filter((chat) => localWaits(chat) && !chat.archivedAt);
}

/** Whether a chat on this Mac waits on the person: its reply asked something, or it asks to run a command (`waitingFor`). */
export function localWaits(chat) {
  return Boolean(chat.needsYou) || typeof chat.waitingFor === "string";
}

/**
 * Rows in the order they were last shown, while the pointer is over the list: a chat that runs moves to the top by its
 * newest change, and a row that moves under the pointer is clicked by mistake. Rows shown before keep their places,
 * rows that were not there come first in their own order, and rows that went are dropped. `held` is the keys as last
 * shown, or null to take `rows` as they are.
 */
export function heldOrder(rows, keyOf, held) {
  if (!held?.length) return rows;
  const at = new Map(held.map((key, index) => [key, index]));
  const fresh = rows.filter((row) => !at.has(keyOf(row)));
  const kept = rows.filter((row) => at.has(keyOf(row))).sort((a, b) => at.get(keyOf(a)) - at.get(keyOf(b)));
  return [...fresh, ...kept];
}

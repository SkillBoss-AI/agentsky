import { listedActionItems, onTodoList } from "./web-action-items.mjs";
import { askOf } from "./web-ask.mjs";
import { readableChatTitle, readableNeed } from "./web-notifications.mjs";

const here = (id) => ({ type: "mac", id, url: null });
const NOW = "1970-01-01T00:00:00.000Z";

function local(id, kind, title, state, primary_action, at, detail = null) {
  return { id: `mac_${id}`, kind, title, detail, source: here(id), state, primary_action, created_at: at, updated_at: at };
}

const REACH_WORDS = { folder: "a folder", browser: "a browser window", screen: "this Mac's screen", host: "this Mac's apps and files" };

/**
 * What is true of this Mac alone, as items of the same shape the server lists: a recording, AI using this computer, an
 * agent asking to reach it, a full disk, a note ready, an update. Nothing here leaves this Mac, and each lasts only as
 * long as the fact it says. A reach has no action: its question is already on screen.
 */
export function macActionItems({ meeting = null, reach = null, updateReady = false, pressures = [], notes = [] } = {}, at = NOW) {
  const lent = (reach?.screens?.length ?? 0) + (reach?.browsers?.length ?? 0);
  return [
    ...(meeting?.recording ? [local("recording", "recording", "Recording notes", "working", null, at)] : []),
    ...(lent > 0 ? [local("computer", "computer_use", "AI is using this Mac", "working", null, at)] : []),
    ...(reach?.asking ?? []).map((ask) => local(`reach:${ask.id}`, "reach", `An agent asks for ${REACH_WORDS[ask.kind] ?? "this Mac"}`, "needs_you", null, at, ask.reason || null)),
    ...pressures.filter((notice) => notice.kind === "disk" && notice.level === "critical").slice(0, 1).map((notice) => local(`disk:${notice.chatId}`, "disk", notice.title, "needs_you",
      notice.action ? { type: "open", label: notice.actionLabel ?? "Free up space", requires_person: true } : null, at, notice.body ?? null)),
    ...notes.map((note) => local(`note:${note.file}`, "note", "Your call notes are ready", "done", { type: "see", label: "Open", requires_person: false }, note.at)),
    ...(updateReady ? [local("update", "update", "An update is ready", "needs_you", { type: "open", label: "Restart to update", requires_person: true }, at)] : []),
  ];
}

/**
 * The server's Asks, already worded by `GET /v1/asks`, after this Mac's own, which are this Mac's alone and waiting now.
 * A document's own to-dos are listed under the list, so neither side's are here.
 */
export function withMacAsks(asks, mac, translate = (word) => word) {
  return [...asksOf(listedActionItems(mac), translate), ...(asks ?? []).filter((ask) => onTodoList(ask.kind))];
}

/**
 * What waits on the person, as Asks, from this Mac's own items: the same reading the server's `GET /v1/asks` uses.
 * Running and finished work is not an Ask. `translate` words the fixed parts and the items' titles.
 */
export function asksOf(items, translate = (word) => word) {
  const reading = { chat: (title) => readableChatTitle(title), need: (line) => readableNeed(line, translate)?.text ?? null, word: (text) => translate(text) };
  return (items ?? []).flatMap((item) => {
    if (item.kind === "todo") return [];
    const ask = askOf({ ...item, title: translate(item.title) }, reading);
    return ask ? [ask] : [];
  });
}

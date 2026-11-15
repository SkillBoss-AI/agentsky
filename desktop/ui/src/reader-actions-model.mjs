import { documentId } from "./dock-model.mjs";

const LINKS = "reader:document-chats";
const KEPT_LINKS = 200;
/** The places a document opens from that are pages, not conversations. */
const PAGE_CHATS = new Set(["library"]);

/** The key a document's linked chat is remembered under, the same for every version of it. */
export function documentChatKey(source) {
  return documentId(source) ?? (source?.skillFile ? `skill:${source.skillFile.skillId}:${source.skillFile.path}`
    : source?.memoryNote ? `memory:${source.memoryNote.storeId}:${source.memoryNote.noteId}`
    : source?.designSystemFile ? `design:${source.designSystemFile.id}:${source.designSystemFile.path}` : null);
}

function readLinks(storage) {
  try { return JSON.parse(storage.getItem(LINKS) ?? "{}") ?? {}; } catch { return {}; }
}

/** The chat started from a document earlier, in this workspace, or null. */
export function rememberedChat(storage, workspace, key) {
  return key ? readLinks(storage)[`${workspace}|${key}`] ?? null : null;
}

/** Remembers the chat started from a document, keeping the newest links. */
export function rememberChat(storage, workspace, key, chatId) {
  const { [`${workspace}|${key}`]: _old, ...others } = readLinks(storage);
  const kept = Object.entries({ ...others, [`${workspace}|${key}`]: chatId }).slice(-KEPT_LINKS);
  try { storage.setItem(LINKS, JSON.stringify(Object.fromEntries(kept))); } catch {}
}

/** The conversation a document was opened in, or null when it was opened from a page or a chat the reader cannot write to. */
export function openingChat(chat) {
  return chat?.id && !PAGE_CHATS.has(chat.id) && !chat.readOnly ? chat.id : null;
}

/** Each chat's state as a reader shows it: `running`, or `failed` while its last turn's error stands. */
export function chatActivity({ working = [], errors = {}, ignore = null }) {
  const activity = Object.fromEntries(Object.entries(errors).filter(([id, error]) => error && id !== ignore).map(([id]) => [id, "failed"]));
  for (const id of working) activity[id] = "running";
  return activity;
}

/**
 * The one contract every document has with its reader, whatever its source. A source's `actions(view, tools)` may give
 * `status` (grey words beside Saved), `menu` (rows for ⋯), `notice` (`{ label, tone, action: { label, run } }` for the slot
 * under the header) and `agent` (`{ chatId, state, open, start, resume }`, its own linked chat). `linked` is the chat the
 * reader found itself and `state` that chat's activity; `ask` opens the chat or starts one with the document attached.
 * `proposal` is the notice of work offered on this document, shown when nothing more pressing has the slot.
 */
export function readerActions(custom, { linked = null, state = null, proposal = null, ask, t }) {
  const own = custom?.agent ?? null;
  const chatId = own?.chatId ?? linked;
  const agentState = own?.state ?? state ?? "idle";
  const press = (chatId ? own?.open : own?.start) ?? (() => ask(chatId));
  const failed = agentState === "failed";
  return {
    status: custom?.status ?? null,
    menu: custom?.menu ?? [],
    agent: { label: t("Ask agent"), state: agentState, run: press },
    notice: custom?.notice ?? (failed ? { label: t("Agent stopped"), action: { label: t("Continue"), run: own?.resume ?? press } } : proposal),
  };
}

/**
 * The reader's notice for work offered on this document and waiting for Start: the Ask's need, and its one answer.
 * `act(ask)` gives that answer. Once started it is no longer an Ask, and the agent button's spinner says it runs.
 */
export function proposalNotice(ask, act, t) {
  if (!ask) return null;
  return { label: ask.need, action: { label: t(ask.answer.label), run: () => act(ask) } };
}

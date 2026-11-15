import { useEffect, useRef } from "htm/preact/standalone";
import { openDocument } from "./artifacts.mjs";
import { registerDocumentSource } from "./preview.mjs";
import { toolFamily } from "./thread.mjs";

const DOCUMENT_EXTENSIONS = /\.(?:md|markdown|mdx|txt)$/i;

// What each document the agent is writing says so far, by chat and path, and
// the panels showing one that redraw when it grows.
const drafts = new Map();
const watchers = new Map();

/** Whole-file writes of documents in a thread, as the web finds them. */
export function documentWrites(items) {
  const found = [];
  for (const item of items) {
    if (item.kind !== "tool" || !item.args) continue;
    const path = item.args.file_path ?? item.args.path;
    const content = item.args.content;
    if (typeof path !== "string" || !DOCUMENT_EXTENSIONS.test(path) || typeof content !== "string") continue;
    if (toolFamily(item.name, item.args) !== "write") continue;
    found.push({ callId: item.callId, path, title: path.split("/").pop() || path, content, streaming: item.draft !== undefined });
  }
  return found;
}

registerDocumentSource({
  match: (source) => typeof source.liveDraft === "string",
  open: async (source) => {
    const draft = drafts.get(source.liveDraft);
    return { kind: "markdown", title: draft?.title ?? source.name, text: draft?.content ?? "", owned: false };
  },
  subscribe: (source, refresh) => {
    const listeners = watchers.get(source.liveDraft) ?? new Set();
    listeners.add(refresh);
    watchers.set(source.liveDraft, listeners);
    return () => listeners.delete(refresh);
  },
});

/**
 * Puts a document the agent writes on the panel's strip, as it starts in a cloud chat or as the write lands in a chat
 * on this Mac, and keeps it current. It never opens the panel: a document being written has not been published, and
 * the panel opens only for a person, an explicit show or a finished result (RFC-0182 decision 1). Writing the same file
 * again updates its tab. What was already written when the chat opened stays as it was, and a document the person
 * closed stays closed.
 */
export function useLiveDocuments(chat, thread) {
  const seen = useRef(null);
  useEffect(() => {
    if (chat.readOnly) return;
    const writes = documentWrites(thread.items);
    if (seen.current?.chat !== chat.id) seen.current = { chat: chat.id, calls: new Set(writes.filter((write) => !write.streaming).map((write) => write.callId)) };
    for (const write of writes) {
      const id = `${chat.id}:${write.path}`;
      if (seen.current.calls.has(write.callId) && !drafts.has(id)) continue;
      if (drafts.get(id)?.content !== write.content) {
        drafts.set(id, write);
        watchers.get(id)?.forEach((refresh) => refresh());
      }
      if (seen.current.calls.has(write.callId)) continue;
      seen.current.calls.add(write.callId);
      openDocument({ liveDraft: id, name: write.title }, { label: write.title, chat, agent: true, background: true });
    }
  }, [chat.id, chat.readOnly, thread.items]);
}

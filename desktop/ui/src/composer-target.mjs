import { useEffect, useState } from "htm/preact/standalone";

const targets = new Map();
const readers = new Set();

/**
 * Points a chat's one composer at something other than the chat, as a host of the kit: a pull request's review puts
 * its verbs (Comment, Approve, Request changes) in place of Send. `target` is `{ label, verbs, placeholder, send }`,
 * where `send(text, verb)` answers false when the send was refused; null gives the composer back to the chat.
 */
export function setComposerTarget(chatId, target) {
  if (!chatId) return;
  if (target) targets.set(chatId, target);
  else targets.delete(chatId);
  for (const read of readers) read(chatId);
}

/** What a chat's composer is pointed at now (`setComposerTarget`), or null; it follows every change. */
export function useComposerTarget(chatId) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const read = (changed) => { if (changed === chatId) redraw((count) => count + 1); };
    readers.add(read);
    return () => { readers.delete(read); };
  }, [chatId]);
  return (chatId && targets.get(chatId)) ?? null;
}

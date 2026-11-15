import { useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";

let threadId = null;
let threadWorkspace = null;
const listeners = new Set();

function publish(next, workspace) {
  threadId = next;
  threadWorkspace = workspace;
  for (const listener of listeners) listener(next);
}

/** Name Sky's thread once it opens, so the rail keeps it out of the ordinary lists. */
export function knowSkyThread(id, workspace = null) {
  publish(id, workspace);
}

/** Sky's thread in `workspace` when it is already known, so the rail can open it without a round trip; null otherwise. */
export function knownSkyThread(workspace) {
  return threadId && threadWorkspace === workspace ? threadId : null;
}

/** The thread that shows the person's Sky in the current workspace, read once when they sign in and again when the
 *  workspace changes; null until it is known. */
export function useSkyThread(enabled = true, workspace = "") {
  const [shown, setShown] = useState(threadId);
  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setShown);
    let current = true;
    void bridge.sky.thread().then((id) => { if (current && id) publish(id, workspace); }, () => {});
    return () => { current = false; listeners.delete(setShown); };
  }, [enabled, workspace]);
  return shown;
}

/** Sky is one conversation: a Sky thread that holds more than one agent shows only its first, Sky's own session, so
 *  it never reads as a comparison with a Result, a send-to choice or a remove button. */
export function skyConversation(chat) {
  if (!chat || !isSkyThread(chat.id) || (chat.columns?.length ?? 0) <= 1) return chat;
  const [own] = chat.columns;
  return { ...chat, columns: [own], columnId: own.id, sessionId: own.sessionId ?? chat.sessionId, agentCount: 1, comparison: null };
}

/** Whether this chat is the person's Sky, once the thread is known. */
export function isSkyThread(chatId) {
  return Boolean(chatId) && threadId === chatId;
}

import { useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";

/**
 * The git branch a chat on this Mac works on, read by the shell from the chat's own saved folder; null outside a
 * repository, for a cloud chat, or while the panel is not shown. A Mac chat has no cloud Session overview to read, so
 * its Environment rows come from what this Mac knows.
 */
export function useLocalBranch(chat, active = true) {
  const [branch, setBranch] = useState(null);
  useEffect(() => {
    if (!chat?.local || !active) return undefined;
    let live = true;
    bridge.local.branch({ chatId: chat.id }).then((answer) => { if (live) setBranch(answer?.branch ?? null); }, () => { if (live) setBranch(null); });
    return () => { live = false; };
  }, [chat?.local, chat?.id, chat?.localMeta?.folder, active]);
  return chat?.local ? branch : null;
}

import { useEffect, useState } from "htm/preact/standalone";

/**
 * Ctrl+O, as the web's transcript has it (`use-verbose-transcript.ts` in
 * @agent/trace-ui-react): one toggle that opens every folded work run and
 * tool call in the conversation at once, and folds them again. One store and
 * one key listener, held while any transcript row is on screen, so every row
 * agrees on whether the transcript is expanded.
 */
let verbose = false;
const subscribers = new Set();
let detach = null;

/** Whether a keydown is the Ctrl+O toggle: Control alone, no Command, Option or Shift. */
export function isVerboseToggle(event) {
  return Boolean(event.ctrlKey) && !event.metaKey && !event.altKey && !event.shiftKey && String(event.key ?? "").toLowerCase() === "o";
}

function onKeyDown(event) {
  if (!isVerboseToggle(event)) return;
  event.preventDefault();
  verbose = !verbose;
  for (const notify of subscribers) notify(verbose);
}

/** Calls `notify` with each new state; returns the unsubscribe. The last one out resets to folded. */
export function subscribeVerbose(notify, target = globalThis.window) {
  subscribers.add(notify);
  if (subscribers.size === 1 && target) {
    target.addEventListener("keydown", onKeyDown);
    detach = () => target.removeEventListener("keydown", onKeyDown);
  }
  return () => {
    subscribers.delete(notify);
    if (subscribers.size > 0) return;
    detach?.();
    detach = null;
    verbose = false;
  };
}

/** True while Ctrl+O has expanded the transcript. */
export function useVerboseTranscript() {
  const [value, setValue] = useState(verbose);
  useEffect(() => subscribeVerbose(setValue), []);
  return value;
}

"use client";

import { useEffect, useState } from "react";

/**
 * Ctrl+O, the way Claude Code means it: one toggle that expands every
 * truncated output in the transcript at once, and collapses them again.
 *
 * The transcript prints "(ctrl+o to expand)" on each collapsed row. That text
 * was copied from the terminal before anything listened for the key, which
 * made it an instruction the product did not honour — worse than showing no
 * affordance at all, because the reader tries it and learns the interface
 * lies. This module is what makes it true.
 *
 * State and the key listener live here rather than in each row group. A
 * transcript renders many groups; if every one bound its own listener they
 * would each call `preventDefault` on the same keypress and each keep a
 * private idea of whether the transcript is expanded, so two halves of one
 * screen could disagree. One store, one listener, ref-counted by subscribers.
 */
let verbose = false;
const subscribers = new Set<(value: boolean) => void>();
let detach: (() => void) | null = null;

function onKeyDown(event: KeyboardEvent) {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() !== "o") return;
  // Chrome maps Ctrl+O to "open file"; the dialog would swallow the page.
  event.preventDefault();
  verbose = !verbose;
  for (const notify of subscribers) notify(verbose);
}

function subscribe(notify: (value: boolean) => void): () => void {
  subscribers.add(notify);
  if (subscribers.size === 1 && typeof window !== "undefined") {
    window.addEventListener("keydown", onKeyDown);
    detach = () => window.removeEventListener("keydown", onKeyDown);
  }
  return () => {
    subscribers.delete(notify);
    if (subscribers.size === 0) {
      detach?.();
      detach = null;
      // The next transcript starts collapsed, like a fresh terminal.
      verbose = false;
    }
  };
}

/**
 * Whether the transcript is currently showing full output.
 *
 * @returns `true` while Ctrl+O has expanded the transcript.
 */
export function useVerboseTranscript(): boolean {
  const [value, setValue] = useState(verbose);
  useEffect(() => subscribe(setValue), []);
  return value;
}

/** Test seam: reset the module store between cases. */
export function __resetVerboseTranscript(): void {
  verbose = false;
  subscribers.clear();
  detach?.();
  detach = null;
}

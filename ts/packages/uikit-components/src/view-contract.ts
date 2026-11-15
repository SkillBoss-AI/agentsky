/** The apps a view can be shown in (the same list as `PLUGIN_VIEW_HOSTS` in @agent/spec/plugin-view). */
export const VIEW_HOSTS = ["web", "mac"] as const;
export type ViewHost = (typeof VIEW_HOSTS)[number];

/** Whether `host` lists a view: one that names no hosts is listed in every app. */
export function shownOnHost(view: { hosts?: readonly string[] | null }, host: ViewHost): boolean {
  return !view.hosts || view.hosts.length === 0 || view.hosts.includes(host);
}

/** What closing a view would cost: edits it has not saved, and whether a save is under way. */
export type ViewCloseState = {
  dirty: boolean;
  saving?: boolean;
  /** Forgets the view's kept draft when the person chooses to close it anyway. */
  discard?: () => unknown;
};

/** The question both apps ask before a view with an unsaved draft closes. */
export const CLOSE_GUARD_COPY = {
  title: "Discard unsaved changes?",
  description: "Closing this document discards its unsaved draft. Saved versions remain available. Closing does not undo a save already sent.",
  confirm: "Discard draft and close",
  saving: "Saving…",
} as const;

/** Close at once, or ask first; while a save is under way the answer that discards waits for it. */
export type CloseVerdict = { close: true } | { close: false; saving: boolean };

/** Whether views holding these states may close without asking. */
export function closeVerdict(states: readonly (ViewCloseState | null | undefined)[]): CloseVerdict {
  const unsaved = states.filter((state): state is ViewCloseState => Boolean(state?.dirty));
  if (!unsaved.length) return { close: true };
  return { close: false, saving: unsaved.some((state) => Boolean(state.saving)) };
}

/**
 * One app's register of what its open views would lose by closing, keyed by view. A view `hold`s its state while it
 * is open and `release`s it when it goes away; a close asks `verdict` first, and `discard` forgets the drafts of the
 * views the person chose to close anyway.
 */
export type CloseGuard = {
  hold(key: string, state: ViewCloseState): void;
  release(key: string): void;
  verdict(keys: readonly string[]): CloseVerdict;
  discard(keys: readonly string[]): Promise<void>;
  subscribe(listener: () => void): () => void;
};

export function createCloseGuard(): CloseGuard {
  const states = new Map<string, ViewCloseState>();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  return {
    hold(key, state) {
      states.set(key, state);
      changed();
    },
    release(key) {
      if (states.delete(key)) changed();
    },
    verdict(keys) {
      return closeVerdict(keys.map((key) => states.get(key)));
    },
    async discard(keys) {
      for (const key of keys) {
        const state = states.get(key);
        states.delete(key);
        await state?.discard?.();
      }
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

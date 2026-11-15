"use strict";

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30000;

class SessionStreams {
  constructor({ api, onEvent, onConnection, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.api = api;
    this.onEvent = onEvent;
    this.onConnection = onConnection;
    this.wait = wait;
    this.watched = new Map();
  }

  watch(sessionId, context = {}) {
    const existing = this.watched.get(sessionId);
    if (existing && !existing.signal?.aborted) return existing.opened;
    if (existing) this.unwatch(sessionId);
    const controller = new AbortController();
    let markOpened;
    const opened = new Promise((resolve) => { markOpened = resolve; });
    const signal = context.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal;
    if (signal.aborted) markOpened(false);
    else signal.addEventListener("abort", () => markOpened(false), { once: true });
    this.watched.set(sessionId, { controller, opened, signal });
    void this.run(sessionId, signal, markOpened, context);
    return opened;
  }

  async run(sessionId, signal, markOpened, context) {
    let delay = FIRST_RETRY_MS;
    while (!signal.aborted) {
      const entry = this.watched.get(sessionId);
      const attempt = new AbortController();
      let woken;
      const wake = new Promise((resolve) => { woken = resolve; });
      if (entry?.signal === signal) entry.reopen = () => { attempt.abort(); woken(); };
      try {
        await this.api.stream(sessionId, {
          workspace: context.workspace, bearerToken: context.bearerToken, signal: AbortSignal.any([signal, attempt.signal]),
          onOpen: () => {
            delay = FIRST_RETRY_MS;
            markOpened(true);
            this.onConnection(sessionId, "open");
          },
          onEvent: (event) => { if (!signal.aborted) this.onEvent(sessionId, event); },
        });
      } catch (error) {
        if (signal.aborted) break;
        if (error?.status === 401 || error?.status === 403 || error?.status === 404) {
          markOpened(false);
          this.watched.delete(sessionId);
          this.onConnection(sessionId, "refused");
          return;
        }
      }
      if (signal.aborted) break;
      markOpened(false);
      this.onConnection(sessionId, "retrying");
      if (attempt.signal.aborted) {
        delay = FIRST_RETRY_MS;
        continue;
      }
      await Promise.race([this.wait(delay), wake]);
      delay = attempt.signal.aborted ? FIRST_RETRY_MS : Math.min(delay * 2, MAX_RETRY_MS);
    }
    if (this.watched.get(sessionId)?.signal === signal) this.watched.delete(sessionId);
  }

  /** Reopens every watched stream at once, skipping any retry wait: after the Mac sleeps, a connection can stay open without delivering anything. */
  reopenAll() {
    for (const entry of this.watched.values()) entry.reopen?.();
  }

  unwatch(sessionId) {
    this.watched.get(sessionId)?.controller.abort();
    this.watched.delete(sessionId);
  }

  stopAll() {
    for (const sessionId of [...this.watched.keys()]) this.unwatch(sessionId);
  }
}

module.exports = { SessionStreams };

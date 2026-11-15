// The one event pipeline for the session: a standing SSE subscription with
// reconnect, plus events-ledger catch-up after every (re)connect. The server
// stream is live-only (`Last-Event-ID` is ignored) — the ledger is the
// recovery contract: reopen stream, page GET …/events from the last cursor,
// dedupe everything by event id.
import { setTimeout as sleep } from "node:timers/promises";
import type { StreamEvent, SkyApi } from "./api.js";
import { log } from "./config.js";

const SEEN_CAP = 5000;
const WATCHDOG_MS = 90_000; // server pings every 25s; 3 misses = dead link

export class EventBus {
  private listeners = new Set<(event: StreamEvent) => void>();
  private seen = new Set<string>();
  private cursor: string | null = null;
  private stopped = false;
  private abort: AbortController | null = null;
  private connected = false;
  private connectWaiters: Array<() => void> = [];

  constructor(
    private readonly api: SkyApi,
    private readonly sessionId: string,
  ) {}

  onEvent(listener: (event: StreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Resolves once the SSE stream is open (posting before that risks missing
   *  frames with nothing to catch up from until the next reconnect). */
  waitConnected(): Promise<void> {
    if (this.connected) return Promise.resolve();
    return new Promise((resolve) => this.connectWaiters.push(resolve));
  }

  /** Advance the ledger cursor to the tail without dispatching history. */
  async primeCursor(): Promise<void> {
    let cursor: string | null = null;
    while (true) {
      const page = await this.api.listEvents(this.sessionId, cursor);
      cursor = page.cursor ?? cursor;
      for (const event of page.events) this.remember(event.id);
      if (!page.hasMore) break;
    }
    this.cursor = cursor;
  }

  /** Run the stream loop until stop(). Never throws; logs and retries. */
  async run(): Promise<void> {
    let backoffMs = 1000;
    while (!this.stopped) {
      this.abort = new AbortController();
      const { signal } = this.abort;
      let lastActivity = Date.now();
      const watchdog = setInterval(() => {
        if (Date.now() - lastActivity > WATCHDOG_MS) this.abort?.abort();
      }, 10_000);
      try {
        const body = await this.api.openStream(this.sessionId, signal);
        backoffMs = 1000;
        this.connected = true;
        for (const resolve of this.connectWaiters.splice(0)) resolve();
        const { parseSseStream } = await import("./sse.js");
        for await (const frame of parseSseStream(body, () => (lastActivity = Date.now()))) {
          if (!frame.data) continue;
          try {
            this.dispatch(JSON.parse(frame.data) as StreamEvent);
          } catch {
            // malformed frame — never fatal
          }
        }
      } catch (error) {
        if (!this.stopped && !signal.aborted) {
          log(`stream error: ${error instanceof Error ? error.message : String(error)}`);
        }
      } finally {
        this.connected = false;
        clearInterval(watchdog);
      }
      if (this.stopped) break;
      await this.catchUp().catch((error) =>
        log(`catch-up failed: ${error instanceof Error ? error.message : String(error)}`),
      );
      await sleep(backoffMs);
      backoffMs = Math.min(backoffMs * 2, 30_000);
    }
  }

  /** Page the ledger from the last cursor, dispatching anything unseen. */
  async catchUp(): Promise<void> {
    while (true) {
      const page = await this.api.listEvents(this.sessionId, this.cursor);
      this.cursor = page.cursor ?? this.cursor;
      for (const event of page.events) this.dispatch(event);
      if (!page.hasMore) break;
    }
  }

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
  }

  private dispatch(event: StreamEvent): void {
    if (typeof event.id === "string" && event.id) {
      if (this.seen.has(event.id)) return;
      this.remember(event.id);
    }
    for (const listener of this.listeners) listener(event);
  }

  private remember(id: string): void {
    this.seen.add(id);
    if (this.seen.size > SEEN_CAP) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
  }
}

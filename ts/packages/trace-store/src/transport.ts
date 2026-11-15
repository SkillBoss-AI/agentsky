// @agent/trace-store — transport adapters.
//
// TransportAdapter is the boundary between data sources and the reducer.
// Two implementations are provided:
//   - replayTransport: synchronous replay from a JSONL string (tests, demos)
//   - sseTransport: live SSE connection (production chat stream)
//
// The app layer in session-chat.tsx (useSessionChatStream) is an independent
// SSE consumer that predates this package; sseTransport provides the same
// behaviour under the TransportAdapter interface.

import type {SessionStreamEvent} from './types';

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

/**
 * A source of SessionStreamEvents.
 * Implement this to add new transport layers without touching the renderer.
 */
export interface TransportAdapter {
  /** Yield events until the source is exhausted or close() is called. */
  events(): AsyncIterable<SessionStreamEvent>;
  /** Tear down the connection (idempotent). */
  close(): void;
}

// ---------------------------------------------------------------------------
// SSE text parser (extracted from session-chat.tsx feedSseText)
// ---------------------------------------------------------------------------

/**
 * Parse an SSE byte-stream chunk into events and call onEvent for each.
 * Returns the residual buffer (partial frame not yet terminated by \\n\\n).
 *
 * The SSE `event:` field overrides the payload's `type`; the frame's `id:`
 * field back-fills messageId when the payload omits it.
 */
export function feedSseText(
  buffer: string,
  chunk: string,
  onEvent: (evt: SessionStreamEvent & {column?: string}) => void,
): string {
  let buf = buffer + chunk;
  const frames = buf.split('\n\n');
  buf = frames.pop() ?? '';
  for (const raw of frames) {
    const lines = raw.split('\n');
    let event: string | undefined;
    let data: string | undefined;
    let sseId: string | undefined;
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data = line.slice(5).trim();
      else if (line.startsWith('id:')) sseId = line.slice(3).trim();
    }
    if (!event || data === undefined) continue;
    try {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      onEvent({
        ...parsed,
        type: event,
        messageId: (parsed.messageId as string | undefined) ?? sseId,
      } as SessionStreamEvent & {column?: string});
    } catch {
      // malformed frame — skip
    }
  }
  return buf;
}

// ---------------------------------------------------------------------------
// replayTransport — synchronous JSONL replay
// ---------------------------------------------------------------------------

/**
 * Create a TransportAdapter that replays events from a JSONL string.
 * Each non-empty line must be a valid SessionStreamEvent JSON object.
 * Intended for tests and offline demos.
 */
export function replayTransport(jsonl: string): TransportAdapter {
  let closed = false;

  return {
    async *events(): AsyncIterable<SessionStreamEvent> {
      for (const line of jsonl.split('\n')) {
        if (closed) return;
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('//')) continue;
        try {
          yield JSON.parse(trimmed) as SessionStreamEvent;
        } catch {
          // malformed line — skip
        }
      }
    },
    close() {
      closed = true;
    },
  };
}

// ---------------------------------------------------------------------------
// sseTransport — live SSE connection
// ---------------------------------------------------------------------------

/**
 * Create a TransportAdapter that connects to an SSE endpoint.
 * `makeUrl` receives the current cursor (last seen rowId) and returns the
 * URL to fetch.  Return null to pause without closing.
 *
 * On disconnect the adapter reconnects with a flat 1.5 s delay, matching the
 * behaviour of useSessionChatStream in session-chat.tsx.
 *
 * In a browser, the page coming back (visible again, back online, or restored
 * from the back-forward cache) skips a pending reconnect delay. With
 * `stallMs`, a connection that receives no bytes for that long is treated as
 * dropped and reopened from the cursor; this catches a socket that went
 * silent while a phone slept without ever erroring. Set it only for an
 * endpoint that sends heartbeats more often than `stallMs`, and the page
 * coming back then also reopens a connection that has been silent that long.
 */
type PageEventTarget = {
  addEventListener(type: string, listener: (event: {persisted?: boolean}) => void): void;
  removeEventListener(type: string, listener: (event: {persisted?: boolean}) => void): void;
};
const page = globalThis as unknown as {
  document?: PageEventTarget & {visibilityState?: string};
  window?: PageEventTarget;
};

export function sseTransport(
  makeUrl: (cursor: number) => string | null,
  initialCursor = 0,
  options: {
    headers?: Record<string, string>;
    onResponse?: (status: number) => 'stop' | void;
    onFirstByte?: () => void;
    onDisconnected?: (receivedBytes: boolean) => void;
    stallMs?: number;
  } = {},
): TransportAdapter {
  let closed = false;
  let connection: AbortController | null = null;
  let lastByteAt = 0;
  let endWait: (() => void) | null = null;
  let resumeNow = false;

  const pause = (ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      endWait = null;
      resolve();
    }
    endWait = done;
  });

  const pageReturned = () => {
    if (closed || page.document?.visibilityState === 'hidden') return;
    if (endWait) {
      endWait();
      return;
    }
    if (options.stallMs !== undefined && connection && Date.now() - lastByteAt > options.stallMs) {
      resumeNow = true;
      connection.abort();
    }
  };
  const onPageShow = (event: {persisted?: boolean}) => {
    if (event.persisted) pageReturned();
  };

  return {
    async *events(): AsyncIterable<SessionStreamEvent> {
      let cursor = initialCursor;
      page.document?.addEventListener('visibilitychange', pageReturned);
      page.window?.addEventListener('online', pageReturned);
      page.window?.addEventListener('pageshow', onPageShow);

      try {
        while (!closed) {
          const url = makeUrl(cursor);
          if (url === null) {
            // Disabled state — yield nothing, but keep the iterator alive so
            // callers can call close() cleanly.
            await new Promise<void>((r) => setTimeout(r, 500));
            continue;
          }

          let receivedBytes = false;
          const current = new AbortController();
          connection = current;
          lastByteAt = Date.now();
          let stall: ReturnType<typeof setTimeout> | undefined;
          const armStall = () => {
            if (options.stallMs === undefined) return;
            clearTimeout(stall);
            stall = setTimeout(() => current.abort(), options.stallMs);
          };
          try {
            armStall();
            const res = await fetch(url, {
              signal: current.signal,
              headers: {accept: 'text/event-stream', ...options.headers},
            });
            if (options.onResponse?.(res.status) === 'stop') return;
            if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            for (;;) {
              const {done, value} = await reader.read();
              if (done || closed) break;
              lastByteAt = Date.now();
              armStall();
              if (!receivedBytes) {
                receivedBytes = true;
                options.onFirstByte?.();
              }
              const pending: SessionStreamEvent[] = [];
              buffer = feedSseText(
                buffer,
                decoder.decode(value, {stream: true}),
                (evt) => {
                  if ('rowId' in evt && typeof evt.rowId === 'number') {
                    cursor = Math.max(cursor, evt.rowId);
                  }
                  pending.push(evt);
                },
              );
              for (const evt of pending) yield evt;
            }
          } catch {
            if (closed) return;
          } finally {
            clearTimeout(stall);
            current.abort();
            if (connection === current) connection = null;
          }
          // Keep the host's historical cadence after both a clean EOF and a
          // failed connection; a tight EOF loop hammers an idle stream endpoint.
          if (!closed) {
            options.onDisconnected?.(receivedBytes);
            if (resumeNow) resumeNow = false;
            else await pause(1_500);
          }
        }
      } finally {
        page.document?.removeEventListener('visibilitychange', pageReturned);
        page.window?.removeEventListener('online', pageReturned);
        page.window?.removeEventListener('pageshow', onPageShow);
      }
    },

    close() {
      closed = true;
      connection?.abort();
      endWait?.();
    },
  };
}

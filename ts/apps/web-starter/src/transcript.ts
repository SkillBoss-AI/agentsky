// A Session's transcript: its event history, then its standing stream, folded with the shared transcript reducer
// (@agent/trace-store, the same fold the Web and Mac apps use). Events are deduplicated by their stable id, as the
// API asks of every reader that combines history and stream.
import { applyEvent, emptyState, type ReducerState, type SessionStreamEvent } from "@agent/trace-store";
import type { AgentSkyClient } from "@agentsky/sdk";
import type { SessionEvent } from "./api";

/** One API event in the reducer's vocabulary. A person's message carries `content` blocks; the fold reads `parts`. */
export function toStreamEvent(event: SessionEvent): SessionStreamEvent | null {
  const loose = event as SessionEvent & Record<string, unknown>;
  if (event.type === "system.message" || event.type === "context.input_observed") return null;
  if (event.type === "user.message") {
    const content = Array.isArray(loose.content) ? (loose.content as Array<Record<string, unknown>>) : [];
    const parts = content.flatMap((block) => {
      if (block.type === "text" && typeof block.text === "string") return [{ type: "text" as const, text: block.text }];
      const source = block.source as { file_id?: string } | undefined;
      const name = typeof block.title === "string" ? block.title : source?.file_id ?? "attachment";
      return [{ type: "text" as const, text: `[${String(block.type)}: ${name}]` }];
    });
    // The fold names a person turn's sender only with an id; an API actor without one is left out.
    const { actor, ...rest } = loose as typeof loose & { actor?: { id?: string; name?: string | null } };
    const sender = actor?.id ? { actor: { id: actor.id, name: actor.name ?? null } } : {};
    // Each part carries its position, as the fold's message parts do.
    return { ...rest, ...sender, type: "user.message", messageId: event.id, parts: parts.map((part, index) => ({ index, ...part })) } as SessionStreamEvent;
  }
  return { ...loose, messageId: (loose.messageId as string | undefined) ?? event.id } as SessionStreamEvent;
}

export class TranscriptFold {
  state: ReducerState = emptyState();
  private seen = new Set<string>();
  /** The newest history position held, so a reconnect reads only what it missed. */
  cursor: string | null = null;

  /** Folds one event unless it was folded before. Returns whether it changed anything. */
  add(event: SessionEvent): boolean {
    if (event.id && this.seen.has(event.id)) return false;
    if (event.id) this.seen.add(event.id);
    const stream = toStreamEvent(event);
    if (!stream) return false;
    this.state = applyEvent(this.state, stream);
    return true;
  }
}

/** Reads the whole event history from `cursor` on, oldest first, folding as it goes. */
export async function loadHistory(sky: AgentSkyClient, sessionId: string, fold: TranscriptFold, signal?: AbortSignal): Promise<void> {
  for (let page = 0; page < 50; page += 1) {
    const { data, error } = await sky.GET("/sessions/{id}/events", {
      params: { path: { id: sessionId }, query: { limit: 500, order: "asc", ...(fold.cursor ? { cursor: fold.cursor } : {}) } },
      signal,
    });
    if (error || !data) throw error ?? new Error("history unavailable");
    for (const event of data.events) fold.add(event);
    if (data.cursor) fold.cursor = data.cursor;
    if (!data.hasMore) return;
  }
}

/** Splits an SSE byte stream into JSON event payloads. The `event:` field names the type when the data omits it. */
export function sseFrames(buffer: string, chunk: string, onEvent: (event: SessionEvent) => void): string {
  const frames = (buffer + chunk).replace(/\r\n/g, "\n").split("\n\n");
  const rest = frames.pop() ?? "";
  for (const frame of frames) {
    let type: string | undefined;
    let id: string | undefined;
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      else if (line.startsWith("id:")) id = line.slice(3).trim();
    }
    if (!data.length) continue;
    try {
      const payload = JSON.parse(data.join("\n")) as Record<string, unknown>;
      const resolvedType = (payload.type as string | undefined) ?? type;
      if (!resolvedType) continue;
      onEvent({ ...payload, type: resolvedType, id: (payload.id as string | undefined) ?? id ?? "" } as SessionEvent);
    } catch {
      // A malformed frame is skipped; the history read on reconnect fills any gap.
    }
  }
  return rest;
}

/**
 * How the live stream is opened. `ticket` (in a browser): ask for a one-minute, single-use stream ticket
 * (POST /sessions/{id}/stream_tickets) with the credential, then open GET /sessions/{id}/stream?ticket=… with no
 * Authorization header, so the long-lived request carries no credential and is a simple cross-origin GET with no
 * preflight. `bearer` (Node, or a backend without tickets): send the credential on the stream itself.
 */
export type StreamTransport = "ticket" | "bearer";

/** A browser streams with a ticket; anything else (Node, a test runner without a DOM) with the bearer header. */
export function defaultStreamTransport(): StreamTransport {
  return typeof window !== "undefined" && typeof document !== "undefined" ? "ticket" : "bearer";
}

/** Opens the stream body: through a ticket when asked and the API offers it, otherwise with the bearer header. */
async function openStream(
  sky: AgentSkyClient,
  sessionId: string,
  signal: AbortSignal,
  options: { transport?: StreamTransport; apiUrl?: string; fetch?: typeof fetch },
): Promise<ReadableStream<Uint8Array>> {
  if ((options.transport ?? defaultStreamTransport()) === "ticket" && options.apiUrl) {
    const minted = await sky.POST("/sessions/{id}/stream_tickets", { params: { path: { id: sessionId } }, signal });
    // A backend without stream tickets answers 404: the bearer stream below still works there.
    if (minted.data?.ticket) {
      const url = `${options.apiUrl}/sessions/${encodeURIComponent(sessionId)}/stream?ticket=${encodeURIComponent(minted.data.ticket)}`;
      const response = await (options.fetch ?? globalThis.fetch)(url, { headers: { accept: "text/event-stream" }, signal });
      if (!response.ok || !response.body) throw new Error(`stream answered ${response.status}`);
      return response.body;
    }
    if (minted.response.status !== 404) throw minted.error ?? new Error(`stream ticket answered ${minted.response.status}`);
  }
  const { data, error, response } = await sky.GET("/sessions/{id}/stream", {
    params: { path: { id: sessionId } },
    headers: { accept: "text/event-stream" },
    parseAs: "stream",
    signal,
  });
  if (error || !data || !response.ok) throw error ?? new Error(`stream answered ${response.status}`);
  return data as ReadableStream<Uint8Array>;
}

/**
 * Follows a Session until `signal` aborts: history first, then the stream; when the stream ends or drops it reads
 * the history it missed and reopens (with a new ticket: each opens one stream). `onChange` runs after anything new
 * was folded.
 */
export async function followSession(
  sky: AgentSkyClient,
  sessionId: string,
  fold: TranscriptFold,
  onChange: () => void,
  signal: AbortSignal,
  options: { reconnectMs?: number; onError?: (error: unknown) => void; transport?: StreamTransport; apiUrl?: string; fetch?: typeof fetch } = {},
): Promise<void> {
  const wait = (ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  while (!signal.aborted) {
    try {
      // Open the stream first and read history after: anything that happens in between arrives on the stream (held
      // until read) or is already in history, and the id dedupe folds it once.
      const body = await openStream(sky, sessionId, signal, options);
      await loadHistory(sky, sessionId, fold, signal);
      onChange();
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let terminal = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer = sseFrames(buffer, decoder.decode(value, { stream: true }), (event) => {
          if (event.type === "session.status_terminated" || event.type === "session.deleted") terminal = true;
          if (fold.add(event)) onChange();
        });
      }
      if (terminal) return;
    } catch (error) {
      if (signal.aborted) return;
      options.onError?.(error);
      // Without a stream the history still shows what happened.
      await loadHistory(sky, sessionId, fold, signal).then(onChange, () => undefined);
    }
    await wait(options.reconnectMs ?? 1500);
  }
}

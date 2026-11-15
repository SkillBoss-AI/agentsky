/**
 * Parses a public `/v1` event stream (`GET /v1/sessions/{id}/stream`) into SSE frames. The CLI keeps its own
 * copy so it depends only on the API contract (`@agent/spec`), not on the server-side chat transport.
 */

export interface SseFrame {
  id?: string;
  event?: string;
  data: string;
}

/**
 * Parses a raw SSE byte stream into frames. Pure — no fetch, no reconnect —
 * so it is unit-testable and reusable. Handles frames split across chunks,
 * CRLF line endings, and skips `:` comment lines.
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SseFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: RegExpMatchArray | null;
      while ((sep = buffer.match(/\r?\n\r?\n/)) && sep.index !== undefined) {
        const raw = buffer.slice(0, sep.index);
        buffer = buffer.slice(sep.index + sep[0].length);
        const frame: SseFrame = { data: "" };
        const dataLines: string[] = [];
        for (const line of raw.split(/\r?\n/)) {
          if (!line || line.startsWith(":")) continue;
          const colon = line.indexOf(":");
          const field = colon === -1 ? line : line.slice(0, colon);
          const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (field === "id") frame.id = value;
          else if (field === "event") frame.event = value;
          else if (field === "data") dataLines.push(value);
        }
        frame.data = dataLines.join("\n");
        if (frame.id !== undefined || frame.event !== undefined || frame.data) yield frame;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

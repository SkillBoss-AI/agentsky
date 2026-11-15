// HTTP client for the public surface — one host, one /v1 namespace (the
// edge routes the chat verbs to the conversation plane). Never Prisma, never
// pods: the CLI exercises the same parity layer as the UI.
import { createWriteStream, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { apiBase, apiToken, currentUniverse } from "./config.js";
import { USER_AGENT } from "./version.js";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The error object's other fields, such as `issues` naming each refused field. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function authHeaders(): Record<string, string> {
  const token = apiToken();
  if (!token) {
    throw new ApiError(401, "not_logged_in", "not logged in — run `sky auth login`");
  }
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  const universe = currentUniverse();
  if (universe) headers["x-universe"] = universe;
  return headers;
}

export async function parseError(res: Response): Promise<never> {
  let code = "http_error";
  let message = `${res.status} ${res.statusText}`;
  let details: Record<string, unknown> = {};
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; tell_the_person?: string } & Record<string, unknown> };
    if (body.error?.message) {
      code = body.error.code ?? code;
      message = body.error.tell_the_person ? `${body.error.message}\nTell the person: ${body.error.tell_the_person}` : body.error.message;
      const { code: _code, message: _message, ...rest } = body.error;
      details = rest;
    }
  } catch {
    // non-JSON error body
  }
  throw new ApiError(res.status, code, message, details);
}

export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: { auth?: boolean; idempotencyKey?: string; universe?: string; base?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const res = await fetch(`${opts.base ?? apiBase()}${path}`, {
    method,
    ...(opts.signal ? { signal: opts.signal } : {}),
    headers: {
      "user-agent": USER_AGENT,
      ...(opts.auth === false ? {} : authHeaders()),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
      ...(opts.universe ? { "x-universe": opts.universe } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** One CMA content block of a `user.message`. */
export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "file"; file_id: string } }
  | { type: "document"; source: { type: "file"; file_id: string }; title?: string };

export type SessionEvent =
  | { type: "user.message"; content: ContentBlock[] }
  | { type: "user.interrupt" }
  | { type: "system.message"; content: { type: "text"; text: string }[] };

export interface PublicFile {
  type: "file";
  id: string;
  created_at: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  downloadable: boolean;
  expires_at: string | null;
}

/** POST /sessions/{id}/events — the one input; answers the echoed events. */
export async function postEvents(
  sessionId: string,
  events: SessionEvent[],
  idempotencyKey?: string,
): Promise<{ data: Record<string, unknown>[] }> {
  const res = await fetch(`${apiBase()}/sessions/${encodeURIComponent(sessionId)}/events`, {
    method: "POST",
    headers: {
      "user-agent": USER_AGENT,
      ...authHeaders(),
      "content-type": "application/json",
      "x-agentsky-surface": "cli",
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: JSON.stringify({ events }),
  });
  if (!res.ok) await parseError(res);
  return (await res.json()) as { data: Record<string, unknown>[] };
}

/** POST /files — multipart upload of one local file; answers the File object. */
export async function uploadFile(
  bytes: Uint8Array,
  filename: string,
  mediaType: string,
  expiresInSeconds?: number,
): Promise<PublicFile> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mediaType }), filename);
  if (expiresInSeconds) form.append("expires_in_seconds", String(expiresInSeconds));
  const res = await fetch(`${apiBase()}/files`, {
    method: "POST",
    headers: { "user-agent": USER_AGENT, ...authHeaders() },
    body: form,
  });
  if (!res.ok) await parseError(res);
  return (await res.json()) as PublicFile;
}

/** A multipart request; answers the JSON body. */
export async function apiForm<T>(method: string, path: string, form: FormData): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    headers: { "user-agent": USER_AGENT, ...authHeaders() },
    body: form,
  });
  if (!res.ok) await parseError(res);
  return (await res.json()) as T;
}

/** GET /files/{id}/content streamed to `outPath`, so a file of any size
 *  never sits in memory; a large file answers from a short-lived storage URL
 *  the request follows without carrying credentials. Answers bytes written. */
export async function downloadFileTo(fileId: string, outPath: string): Promise<number> {
  const res = await fetch(`${apiBase()}/files/${encodeURIComponent(fileId)}/content`, {
    headers: { "user-agent": USER_AGENT, ...authHeaders() },
  });
  if (!res.ok) await parseError(res);
  return writeResponseFile(res, outPath);
}

/** One streaming response-to-file writer for named downloads and `sky api --output`. */
export async function writeResponseFile(res: Response, outPath: string): Promise<number> {
  if (!res.body) {
    writeFileSync(outPath, new Uint8Array(0));
    return 0;
  }
  let written = 0;
  const counted = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>).on("data", (chunk: Buffer) => {
    written += chunk.length;
  });
  await pipeline(counted, createWriteStream(outPath));
  return written;
}

/** A request whose body and answer are raw bytes rather than JSON. */
export async function apiBytes(
  method: string,
  path: string,
  body?: { bytes: Uint8Array; mediaType: string },
): Promise<{ bytes: Uint8Array; mediaType: string; json: () => unknown }> {
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    headers: {
      "user-agent": USER_AGENT,
      ...authHeaders(),
      ...(body ? { "content-type": body.mediaType } : {}),
    },
    body: body ? new Uint8Array(body.bytes) : undefined,
  });
  if (!res.ok) await parseError(res);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return {
    bytes,
    mediaType: res.headers.get("content-type") ?? "application/octet-stream",
    json: () => JSON.parse(new TextDecoder().decode(bytes)),
  };
}

/** Resolve a conversation ref — a session id, or an agent id resolved to
 *  its default session (the everyday sugar: `sky agent message my-agent`). */
export async function resolveSessionRef(ref: string): Promise<string> {
  // A session id, current (`sess_`) or legacy (`sess-`), is used as given; anything else is an agent handle.
  if (ref.startsWith("sess_") || ref.startsWith("sess-")) return ref;
  const { agent } = await api<{ agent: { id: string; defaultSessionId: string | null } }>(
    "GET",
    `/agents/${encodeURIComponent(ref)}`,
  ).catch(async () => {
    // Not an agent handle — maybe a legacy session id; try it directly.
    await api("GET", `/sessions/${encodeURIComponent(ref)}`);
    return { agent: { id: ref, defaultSessionId: ref } };
  });
  if (!agent.defaultSessionId) {
    throw new ApiError(
      404,
      "no_sessions",
      `agent ${agent.id} has no sessions — create one: sky session create ${agent.id}`,
    );
  }
  return agent.defaultSessionId;
}

/** Open a session's standing event stream as parsed frames. */
export async function* streamEvents(
  sessionId: string,
  signal?: AbortSignal,
): AsyncGenerator<{ id?: string; event?: string; data: Record<string, unknown> }> {
  const { parseSseStream } = await import("./sse.js");
  const res = await fetch(
    `${apiBase()}/sessions/${encodeURIComponent(sessionId)}/stream`,
    {
      headers: { "user-agent": USER_AGENT, ...authHeaders(), accept: "text/event-stream" },
      signal,
    },
  );
  if (!res.ok) await parseError(res);
  if (!res.body) throw new ApiError(502, "no_body", "stream returned no body");
  try {
    for await (const frame of parseSseStream(res.body)) {
      if (!frame.data) continue;
      try {
        yield { id: frame.id, event: frame.event, data: JSON.parse(frame.data) };
      } catch {
        // skip malformed frame
      }
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
  }
}

/** One request to any `/v1` path, answered as the raw Response (the caller reads and judges it). */
export async function apiRaw(
  method: string,
  path: string,
  init: { body?: string; contentType?: string; idempotencyKey?: string; universe?: string; auth?: boolean; accept?: string } = {},
): Promise<Response> {
  return fetch(`${apiBase()}${path}`, {
    method,
    headers: {
      "user-agent": USER_AGENT,
      ...(init.accept ? { accept: init.accept } : {}),
      ...(init.auth === false ? {} : authHeaders()),
      ...(init.body !== undefined ? { "content-type": init.contentType ?? "application/json" } : {}),
      ...(init.idempotencyKey ? { "idempotency-key": init.idempotencyKey } : {}),
      ...(init.universe ? { "x-universe": init.universe } : {}),
    },
    body: init.body,
    redirect: "manual",
  });
}

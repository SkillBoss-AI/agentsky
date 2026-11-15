// A Claude Code or Codex conversation `sky trace sync` uploads also becomes a
// platform session: the same mirror session the Mac app makes for it, found by
// (engine, native conversation id), so the command line and the Mac converge
// on one session whichever uploads first. Its messages are the redacted
// preview rows grouped into turns, under ids the platform replaces with the
// Mac's own copy when the Mac syncs the same conversation.

import { ApiError } from "./api.js";
import type { LibraryMessage } from "./trace-library.js";

/** The engines a session can be a mirror of. */
export const SESSION_HARNESSES = ["claude_code", "codex"] as const;

/** The id prefix the platform keeps for messages read from an uploaded transcript. */
export const UPLOADED_MESSAGE_PREFIX = "trace:";

/** How far back a conversation becomes a session, as the Mac app's default backfill: older ones stay in the library. */
export const SESSION_BACKFILL_DAYS = 30;

const BATCH_MESSAGES = 200;
const BATCH_BYTES = 3 * 1024 * 1024;
const MESSAGE_BYTES = 384 * 1024;
const HARNESS_BLOCKS = /<(system-reminder|local-command-stdout|local-command-stderr|command-message|command-args|task-notification)>[\s\S]*?<\/\1>/g;

/** One message as `PUT /v1/sessions/{id}/mirror` takes it. */
export type SessionMessage = {
  id: string;
  role: "user" | "agent";
  created_at: string;
  parts: Array<{ type: "text"; index: number; text: string }>;
};

/** What a library upload body carries that a session needs. */
export type TraceSessionBody = {
  title?: string;
  cwd?: string;
  model?: string;
  device: string;
  started_at?: string;
  ended_at?: string;
  messages: LibraryMessage[];
};

/** How saving the session went: `saved` with its id, `elsewhere` when the conversation already syncs to another
 *  workspace, `refused` when the platform will not take it (sync off, archived, continued in the cloud, full),
 *  `older` when it last changed before the backfill window. */
export type TraceSessionResult =
  | { status: "saved"; sessionId: string; stored: number }
  | { status: "elsewhere"; sessionId: string; workspace: string }
  | { status: "refused"; code: string }
  | { status: "older" };

/** The request function the session is saved through: `libraryRequest`'s shape. */
export type WorkspaceRequest = <T>(method: string, path: string, workspace: string, body?: unknown) => Promise<T>;

/** Whether a library harness is one a session can mirror. */
export function sessionHarness(harness: string): harness is (typeof SESSION_HARNESSES)[number] {
  return (SESSION_HARNESSES as readonly string[]).includes(harness);
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/**
 * The preview rows as a conversation: each run of the person's rows is one message, and everything the agent said
 * until the next one is one agent message, as the Mac shows a turn. The blocks a harness wraps around a prompt are
 * not the person's words and are left out, as are tool rows, which stay in the library's trace. A message
 * is named by its first row, so a conversation that grows keeps the ids it already had.
 */
export function transcriptMessages(rows: LibraryMessage[], startedAt?: string): SessionMessage[] {
  const messages: SessionMessage[] = [];
  let at = startedAt && Number.isFinite(Date.parse(startedAt)) ? new Date(startedAt).toISOString() : new Date(0).toISOString();
  let current: (SessionMessage & { bytes: number }) | null = null;
  rows.forEach((row, index) => {
    if (row.at && Number.isFinite(Date.parse(row.at))) at = new Date(row.at).toISOString();
    if (row.role === "tool") return;
    const role = row.role === "user" ? "user" : "agent";
    const text = role === "user" ? row.text.replace(HARNESS_BLOCKS, "").trim() : row.text;
    if (!text) return;
    if (!current || current.role !== role) {
      current = { id: `${UPLOADED_MESSAGE_PREFIX}${index}`, role, created_at: at, parts: [], bytes: 0 };
      messages.push(current);
    }
    const part = { type: "text" as const, index: current.parts.length, text };
    const size = bytesOf(part);
    if (current.bytes + size > MESSAGE_BYTES) return;
    current.parts.push(part);
    current.bytes += size;
  });
  return messages.filter((message) => message.parts.length).map(({ id, role, created_at, parts }) => ({ id, role, created_at, parts }));
}

/** Messages in the requests the mirror route takes: at most 200 and a few MiB each. */
export function messageBatches(messages: SessionMessage[]): SessionMessage[][] {
  const batches: SessionMessage[][] = [];
  let batch: SessionMessage[] = [];
  let bytes = 0;
  for (const message of messages) {
    const size = bytesOf(message);
    if (batch.length && (batch.length >= BATCH_MESSAGES || bytes + size > BATCH_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(message);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

const refusal = (error: unknown) => error instanceof ApiError && error.status !== 429 && ((error.status >= 400 && error.status < 500) || error.status === 503);

/**
 * Open (or find) the conversation's session in `workspace` through the route the Mac app uses, then write its
 * messages. A refusal the platform will keep giving is answered as `refused`; anything that may pass on a retry
 * (network, rate limit, a server error) throws.
 */
export async function saveTraceSession(
  request: WorkspaceRequest,
  input: { harness: (typeof SESSION_HARNESSES)[number]; sessionId: string; workspace: string; body: TraceSessionBody },
  now = Date.now(),
): Promise<TraceSessionResult> {
  const { harness, sessionId, workspace, body } = input;
  const last = Date.parse(body.ended_at ?? body.started_at ?? "");
  if (Number.isFinite(last) && last < now - SESSION_BACKFILL_DAYS * 86_400_000) return { status: "older" };
  try {
    const opened = await request<{ sessionId: string; workspace?: string }>("POST", "/threads/local", workspace, {
      harness, sourceSessionId: sessionId, origin: "terminal",
      ...(body.model ? { llm: body.model } : {}),
      ...(body.title ? { title: body.title.slice(0, 120) } : {}),
      ...(body.cwd ? { folder: body.cwd } : {}),
      machine: body.device.slice(0, 120),
    });
    if (opened.workspace) return { status: "elsewhere", sessionId: opened.sessionId, workspace: opened.workspace };
    let stored = 0;
    for (const [index, messages] of messageBatches(transcriptMessages(body.messages, body.started_at)).entries()) {
      const answer = await request<{ stored: number }>("PUT", `/sessions/${encodeURIComponent(opened.sessionId)}/mirror`, workspace, {
        messages, ...(index === 0 && body.title ? { title: body.title.slice(0, 120) } : {}),
      });
      stored += answer.stored;
    }
    return { status: "saved", sessionId: opened.sessionId, stored };
  } catch (error) {
    if (refusal(error)) return { status: "refused", code: (error as ApiError).code };
    throw error;
  }
}

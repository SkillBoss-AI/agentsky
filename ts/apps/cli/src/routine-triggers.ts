// What starts a routine besides its schedule, and where its answers go:
// an inbound URL, a precheck on a URL's content, a chat message, the result
// email and a chat conversation each run posts to.
import { api, ApiError } from "./api.js";

export type InboundUrl = { routine_id: string; prefix: string; created_at: string; last_used_at: string | null; url?: string };
export type Precheck = {
  routine_id: string;
  url: string;
  last_checked_at: string | null;
  last_result: "changed" | "unchanged" | "failed" | null;
  last_error: { type: string; message: string } | null;
};
export type ChannelTrigger = { routine_id: string; connection_id: string; thread_id: string | null; text_prefix: string | null; last_matched_at: string | null };
export type DeliverTo = { routine_id: string; type: "channel_thread"; connection_id: string; thread_id: string };

/** The path of one of a routine's trigger or delivery sub-resources. */
export const triggerPath = (id: string, resource: string) => `/routines/${encodeURIComponent(id)}/${resource}`;

export function inboundLine(u: InboundUrl | null): string {
  if (!u) return "no inbound URL — make one with --create";
  return u.url ?? `inbound URL ${u.prefix}… made ${u.created_at.slice(0, 10)}${u.last_used_at ? `, last used ${u.last_used_at.slice(0, 16).replace("T", " ")}` : ", never used"}`;
}

export function precheckLine(p: Precheck | null): string {
  if (!p) return "no precheck: every scheduled fire runs";
  const last = p.last_result ? `last check ${p.last_result}${p.last_error ? ` (${p.last_error.type}: ${p.last_error.message})` : ""}` : "not checked yet";
  return `fires only when ${p.url} changes · ${last}`;
}

export function triggerLine(t: ChannelTrigger | null, available = true): string {
  if (!t) return "no chat trigger";
  const where = t.thread_id ? `thread ${t.thread_id} on ${t.connection_id}` : `any conversation on ${t.connection_id}`;
  const what = t.text_prefix ? `messages starting "${t.text_prefix}"` : "every message";
  return `${what} in ${where} start a run${available ? "" : " (chat messages are not offered to routines in this deployment)"}`;
}

export function deliverLine(d: DeliverTo | null): string {
  return d ? `answers post to thread ${d.thread_id} on ${d.connection_id}` : "answers are posted nowhere";
}

export function triggerBody(opts: { connection?: string; thread?: string; prefix?: string }): object {
  if (!opts.connection) throw new ApiError(400, "invalid_request", "--connection is required (see `sky channel list`)");
  return { connection_id: opts.connection, ...(opts.thread ? { thread_id: opts.thread } : {}), ...(opts.prefix ? { text_prefix: opts.prefix } : {}) };
}

export function deliverBody(opts: { connection?: string; thread?: string }): object {
  if (!opts.connection) throw new ApiError(400, "invalid_request", "--connection is required (see `sky channel list`)");
  return { type: "channel_thread", connection_id: opts.connection, ...(opts.thread ? { thread_id: opts.thread } : {}) };
}

/** Reads, sets or removes one sub-resource: `body` sets it (PUT, or POST for
 *  the inbound URL), `remove` deletes it, neither reads it. */
export async function triggerRequest<T>(id: string, resource: string, change: { body?: object; create?: boolean; remove?: boolean }): Promise<T> {
  const path = triggerPath(id, resource);
  if (change.remove) return api<T>("DELETE", path);
  if (change.create) return api<T>("POST", path);
  if (change.body) return api<T>("PUT", path, change.body);
  return api<T>("GET", path);
}

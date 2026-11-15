// Channels over the CLI: connect a chat surface (Slack, Telegram, Discord,
// WhatsApp, iMessage, …), route it to a session, and post into its threads.
import { api, ApiError } from "./api.js";
import { deprecatedCommand } from "./plugins.js";

export type ChannelConnection = {
  id: string;
  platform: string;
  label?: string;
  status: "PENDING" | "CONNECTED" | "DISCONNECTED";
  bound_session?: { id: string; label: string } | null;
  created_at?: string;
  connect?: { url?: string; phone?: string; app_id?: string; code?: string; expires_at?: string };
};
export type ChannelApp = { id: string; platform: string; label: string; status?: string };
export type ChannelIdentity = { id: string; platform: string; external_user_id: string; display_name: string | null; linked_at: string | null };

export function connectionLine(c: ChannelConnection): string {
  const route = c.bound_session ? `→ ${c.bound_session.id}${c.bound_session.label ? ` (${c.bound_session.label})` : ""}` : "unrouted";
  return `${c.id}  ${c.platform.padEnd(9)} ${c.status.padEnd(12)} ${c.label ?? ""}  ${route}`;
}

/** What the person does next to finish a pending connection. */
export function connectSteps(c: ChannelConnection): string[] {
  const steps: string[] = [];
  if (c.connect?.url) steps.push(`Open: ${c.connect.url}`);
  if (c.connect?.phone && c.connect.code) steps.push(`Text ${c.connect.code} to ${c.connect.phone}`);
  else if (c.connect?.app_id && c.connect.code) steps.push(`Send ${c.connect.code} to the bot (app ${c.connect.app_id})`);
  else if (c.connect?.code) steps.push(`Send ${c.connect.code} to the bot`);
  if (c.connect?.expires_at) steps.push(`Expires ${c.connect.expires_at.replace("T", " ").slice(0, 16)}`);
  return steps;
}

export function destination(opts: { session?: string; webhook?: string }): { session: string } | { webhook: string } {
  if (Boolean(opts.session) === Boolean(opts.webhook)) {
    throw new ApiError(400, "invalid_destination", "pass exactly one of --session or --webhook");
  }
  return opts.session ? { session: opts.session } : { webhook: opts.webhook! };
}

export async function listConnections(): Promise<ChannelConnection[]> {
  return (await api<{ connections: ChannelConnection[] }>("GET", "/channels/connections")).connections;
}

export async function connect(
  platform: string,
  opts: { session?: string; webhook?: string; app?: string; label?: string },
): Promise<ChannelConnection> {
  return api<ChannelConnection>("POST", "/channels/connections", {
    platform,
    ...(opts.label ? { label: opts.label } : {}),
    ...(opts.app ? { app: opts.app } : {}),
    ...(opts.session || opts.webhook ? { destination: destination(opts) } : {}),
  });
}

/** Polls until a pending connection is claimed (or gone). */
export async function waitConnected(id: string, opts: { pollMs?: number; timeoutMs?: number } = {}): Promise<ChannelConnection> {
  const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
  for (;;) {
    const found = (await listConnections()).find((c) => c.id === id);
    if (!found) throw new ApiError(404, "not_found", `connection ${id} is gone`);
    if (found.status !== "PENDING") return found;
    if (Date.now() > deadline) throw new ApiError(408, "connect_timeout", "the connection was not claimed within 10 minutes");
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 3000));
  }
}

export async function bind(connectionId: string, opts: { session?: string; webhook?: string }): Promise<void> {
  await api("PUT", `/channels/connections/${encodeURIComponent(connectionId)}/binding`, { destination: destination(opts) });
}

export async function send(threadId: string, text: string): Promise<void> {
  await api("POST", `/channels/threads/${encodeURIComponent(threadId)}/messages`, { parts: [{ type: "markdown", text }] });
}


/** Read one page from the currently authorized connected conversation. */
export async function history(threadId: string, opts: { limit?: string; cursor?: string }): Promise<unknown> {
  const query = new URLSearchParams();
  if (opts.limit) query.set("limit", opts.limit);
  if (opts.cursor) query.set("cursor", opts.cursor);
  return api("GET", `/channels/threads/${encodeURIComponent(threadId)}/messages?${query}`);
}

async function platformOf(connectionId: string): Promise<string> {
  const found = (await listConnections()).find((connection) => connection.id === connectionId);
  if (!found) throw new ApiError(404, "not_found", `connection ${connectionId} is not one of yours (sky channel list)`);
  return found.platform;
}

/** Connect a chat app as the `chat:<platform>` plugin, answered by `session` once claimed; answers the connection as the channel service made it. */
export async function connectThroughPlugins(platform: string, opts: { session?: string; app?: string; label?: string }): Promise<ChannelConnection> {
  deprecatedCommand("channel connect", `add chat:${platform}${opts.session ? ` --session ${opts.session}` : ""}`);
  const answer = await api<{ result: ChannelConnection }>("POST", `/plugins/${encodeURIComponent(`chat:${platform}`)}/add`, {
    ...(opts.session ? { session_id: opts.session } : {}),
    ...(opts.label ? { label: opts.label } : {}),
    ...(opts.app ? { app: opts.app } : {}),
  });
  return answer.result;
}

/** Choose the chat that answers a chat-app connection, through `PUT /plugins/chat:<platform>/answer`. */
export async function answerThroughPlugins(connectionId: string, session: string): Promise<void> {
  const platform = await platformOf(connectionId);
  deprecatedCommand("channel bind", `answer chat:${platform} --session ${session} --connection ${connectionId}`);
  await api("PUT", `/plugins/${encodeURIComponent(`chat:${platform}`)}/answer`, { session_id: session, connection_id: connectionId });
}

/** Disconnect a chat-app connection, through `DELETE /plugins/chat:<platform>`. */
export async function disconnectThroughPlugins(connectionId: string): Promise<void> {
  const platform = await platformOf(connectionId);
  deprecatedCommand("channel disconnect", `rm chat:${platform} --connection ${connectionId}`);
  await api("DELETE", `/plugins/${encodeURIComponent(`chat:${platform}`)}?connection_id=${encodeURIComponent(connectionId)}`);
}

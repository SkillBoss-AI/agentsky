// The channel routes on the operation table, served by channel-service: the connection list and setup check, the
// identity unlink, and a thread's history, post and reactions. Every other channel route is hand-written.
import { z } from "zod";
import { noInput, operation, operationGroup, WORKSPACE, type AnyOperation } from "./define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const seg = (value: unknown) => encodeURIComponent(String(value));

const connections = operation({
  id: "channel.list.channel.connections",
  host: "channel-service",
  http: { method: "GET", path: "/channels/connections" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_channel_connections", title: "List chat app connections", input: { workspace: WORKSPACE }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: "/channels/connections", workspace: a.workspace }) }, openapi: {"summary":"List connections with their bound session [read]","tags":["channels"],"security":[{"bearerAuth":[]}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","required":["connections"],"properties":{"connections":{"type":"array","items":{"$ref":"#/components/schemas/ChannelConnection"}}}}}}},"default":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}}}} },
  agent: true,
  teach: "The chat app connections (Slack, Telegram, …) with the session each answers through (GET /channels/connections).",
  clients: ["web", "mac"],
});

const setupCheck = operation({
  id: "channel.connection.setup.check",
  host: "channel-service",
  http: { method: "GET", path: "/channels/connections/{id}/setup-check" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "check_chat_setup", title: "Check a chat app's setup", input: { connection_id: id("Chat connection id") }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: `/channels/connections/${seg(a.connection_id)}/setup-check` }) },
    sky: "channel check",
    openapi: {
      summary: "Check a connected chat app's scopes, events, callbacks and intents [read]",
      description: "Reads the app's own configuration from Slack, Discord, Lark or Telegram with its credentials and reports each item as ok, missing or unverified (the platform does not let the app read it), with a fix. Runs at most once a minute; a newer call returns the last answer. Other platforms answer ok with no items.",
      tags: ["channels"],
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The connection id" }],
      responses: { "200": { description: "The check", content: { "application/json": { schema: { $ref: "#/components/schemas/ChatSetupCheck" } } } } },
    },
  },
  agent: true,
  teach: "Check a connected chat app's setup (GET /channels/connections/{id}/setup-check): missing scopes, events, callbacks and intents, each with a fix.",
  clients: [],
});

const removeIdentity = operation({
  id: "channel.unlink.chat.identity",
  host: "channel-service",
  http: { method: "DELETE", path: "/channels/identities/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "unlink_chat_identity", title: "Unlink a chat identity", input: { identity_id: id("Chat identity id") }, noWorkspace: true, request: (a: Args) => ({ method: "DELETE", path: `/channels/identities/${seg(a.identity_id)}` }) }, openapi: {"summary":"Unlink a chat identity; that person's messages stop running as you [write]","tags":["channels"],"security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"The identity id"}],"responses":{"204":{"description":"Unlinked"},"default":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}}}} },
  agent: true,
  teach: "Unlink a chat identity, as Settings › Chats' Unlink does (DELETE /channels/identities/{id}): that person's messages stop running as you.",
  clients: ["web", "mac"],
});

const postThreadMessage = operation({
  id: "channel.thread.message.post",
  host: "channel-service",
  http: { method: "POST", path: "/channels/threads/{id}/messages" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  // It posts at once where other people read it, so an agent asks the person first unless a rule allows it.
  permission: "ask",
  surfaces: {
    mcp: { name: "post_channel_message", title: "Post into a chat", input: {
      thread_id: id("The thread id: a connection's channel_id from list_channel_connections (slack:C123), or with a thread suffix"),
      text: z.string().min(1).max(20_000).describe("Markdown to post; it renders natively per platform"),
      request_id: z.string().min(1).max(200).optional().describe("Stable retry identity, sent as idempotency_key"),
      workspace: WORKSPACE,
    }, idempotent: false, noWorkspace: true, request: (a: Args) => ({ method: "POST", path: `/channels/threads/${seg(a.thread_id)}/messages`, workspace: a.workspace, body: { parts: [{ type: "markdown", text: a.text }], ...(a.request_id === undefined ? {} : { idempotency_key: a.request_id }) } }) },
    sky: "channel send",
    openapi: {
      summary: "Post into a thread — markdown renders natively per platform [write]",
      description: "File parts use owned Files API assets and require capabilities.files. Long replies are split into complete platform-sized messages. Supply idempotency_key to avoid duplicate sends on retry; an uncertain or partial send must be inspected before choosing a new key. done and failed are mutually exclusive. A thread outside the key holder's own connections answers 404.",
      tags: ["channels"],
      params: { id: "The thread id (from message.received or channel events)" },
      body: { $ref: "#/components/schemas/PostChannelMessage" },
      responses: { "201": { description: "Created", content: { "application/json": { schema: { type: "object", properties: { message_id: { type: "string" }, thread_id: { type: "string" } } } } } } },
    },
  },
  agent: true,
  teach: "Post a message into a thread of one of this key's own connected chats (POST /channels/threads/{id}/messages): Slack, Telegram, Discord, WhatsApp, email and the rest; markdown renders natively per platform. thread_id starts with the connection's channel_id from list_channel_connections. THIS POSTS AT ONCE where other people can read it: confirm the chat and the text with the person first. Reuse request_id on retry so it is not posted twice.",
  clients: [],
});

const readThreadHistory = operation({
  id: "channel.thread.history.read",
  host: "channel-service",
  http: { method: "GET", path: "/channels/threads/{id}/messages", query: { limit: z.string().optional(), cursor: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "channel history",
    openapi: {
      summary: "Read one authorized conversation history page [read]",
      description: "Provider-authorized history or retained SDK cache only. Does not send a turn, persist files, or mark messages seen. An unsupported adapter returns history_unavailable, not an empty success. Reuse next_cursor with the same thread and limit; same-page retries are allowed. Cursors are encrypted and bound to the current caller, installation and thread. Files are metadata only.",
      tags: ["channels"],
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The exact thread id" }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } }, { name: "cursor", in: "query", schema: { type: "string" } }],
      responses: { "200": { description: "One chronological page; next_cursor continues to older messages", content: { "application/json": { schema: { type: "object", properties: { thread_id: { type: "string" }, history_source: { type: "string", enum: ["provider", "sdk_cache"] }, coverage: { type: "string" }, messages: { type: "array", items: { type: "object" } }, next_cursor: { type: ["string", "null"] }, truncated: { type: "boolean" } } } } } } },
    },
  },
  agent: true,
  teach: "Read one page of a connected chat thread's history (GET /channels/threads/{id}/messages): provider history or the retained cache, never an agent turn. Reuse next_cursor with the same thread and limit.",
  clients: [],
});

const REACTION_PARAMS = [
  { name: "id", in: "path", required: true, schema: { type: "string" }, description: "The thread id" },
  { name: "mid", in: "path", required: true, schema: { type: "string" } },
  { name: "emoji", in: "path", required: true, schema: { type: "string" } },
];

const addReaction = operation({
  id: "channel.thread.reaction.add",
  host: "channel-service",
  http: { method: "PUT", path: "/channels/threads/{id}/messages/{mid}/reactions/{emoji}", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Add a reaction (platform-neutral emoji names) [write]", tags: ["channels"], parameters: REACTION_PARAMS, bodyRequired: null, responses: { "204": { description: "Reacted" } } } },
  agent: true,
  teach: "Add a reaction to a message in a connected chat thread (PUT /channels/threads/{id}/messages/{mid}/reactions/{emoji}), with platform-neutral emoji names.",
  clients: [],
});

const removeReaction = operation({
  id: "channel.thread.reaction.remove",
  host: "channel-service",
  http: { method: "DELETE", path: "/channels/threads/{id}/messages/{mid}/reactions/{emoji}" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Remove a reaction [write]", tags: ["channels"], parameters: REACTION_PARAMS, responses: { "204": { description: "Removed" } } } },
  agent: true,
  teach: "Remove a reaction from a message in a connected chat thread (DELETE /channels/threads/{id}/messages/{mid}/reactions/{emoji}).",
  clients: [],
});

export const channelOps = { connections, setupCheck, removeIdentity, postThreadMessage, readThreadHistory, addReaction, removeReaction };

export const CHANNEL_OPERATIONS: AnyOperation[] = [connections, setupCheck, removeIdentity, postThreadMessage, readThreadHistory, addReaction, removeReaction];

export const CHANNEL_CONNECTIONS_GROUP = operationGroup({
  host: "channel-service",
  prefix: "/channels/connections",
  operations: [connections, setupCheck],
  exceptions: [
    { method: "POST", path: "/channels/connections", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/channels/connections/status", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "DELETE", path: "/channels/connections/{id}", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "DELETE", path: "/channels/connections/{id}/pending", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "PUT", path: "/channels/connections/{id}/binding", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/channels/connections/{id}/capabilities", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "POST", path: "/channels/connections/{id}/dev/inbound", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/channels/connections/{id}/dev/outbound", reason: "Not yet pinned; no MCP tool forwards to it." },
  ],
});

export const CHANNEL_IDENTITIES_GROUP = operationGroup({
  host: "channel-service",
  prefix: "/channels/identities",
  operations: [removeIdentity],
  exceptions: [
    { method: "GET", path: "/channels/identities", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "POST", path: "/channels/identities", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/channels/identities/links/{token}", reason: "Not yet pinned; no MCP tool forwards to it." },
  ],
});

export const CHANNEL_THREADS_GROUP = operationGroup({
  host: "channel-service",
  prefix: "/channels/threads",
  operations: [readThreadHistory, postThreadMessage, addReaction, removeReaction],
  exceptions: [],
});

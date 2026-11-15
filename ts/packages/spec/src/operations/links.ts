// Sending to a session through its share link.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse } from "./wording";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const text = z.string().optional();


const eventsOperation = operation({
  id: "link.events",
  host: "asteroids",
  http: { method: "GET", path: "/links/{token}/events", query: { cursor: text, limit: text, order: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      security: null,
      summary: "Read the conversation a share link opens, as any signed-in caller holding the link",
      description: "Answers the session as its reader sees it and one page of people's turns and the agent's replies, " +
            "text only (no attachments, tool calls, system messages or marks), oldest first, with the same opaque " +
            "cursor as /sessions/{id}/events. Works for view-only and guest links. Unknown, rotated, disabled and " +
            "deleted links all answer 404 not_found; reads are rate-limited per token (429 rate_limited with Retry-After). " +
            "Needs a token with read scope from any workspace; the link is the grant, so the caller need not belong to the session's workspace. " +
            "Also answers what the shared page shows around the conversation: access (prompt links can send and stop; view links only read), the session's usage totals, and the owner's page branding, null when they set none. listCostUsd is always 0 here: the provider's list price is not for a link holder.",
      parameters: [
            { name: "token", in: "path", required: true, schema: { type: "string" } },
            { name: "cursor", in: "query", required: false, schema: { type: "string" }, description: "cursor from the previous page" },
            { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 500, default: 100 } },
            { name: "order", in: "query", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "asc" }, description: "desc reads newest-first; the cursor then continues older" },
          ],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["session", "access", "totals", "branding", "events", "cursor", "hasMore"],
              properties: {
                access: { type: "string", enum: ["prompt", "view"] },
                totals: { type: "object", properties: {
                  costUsd: { type: "number" }, listCostUsd: { type: "number" }, billedCostUsd: { type: "number" }, runtimeCostUsd: { type: "number" },
                  capabilityCallCostUsd: { type: "number" }, connectorCallCostUsd: { type: "number" }, costFinalizing: { type: "boolean" },
                  tokens: { type: "integer" }, turns: { type: "integer" }, durationMs: { type: "integer" },
                } },
                branding: { type: "object", nullable: true, properties: {
                  brand_name: { type: "string", nullable: true }, logo_url: { type: "string", nullable: true },
                  brand_color: { type: "string", nullable: true }, accent_color: { type: "string", nullable: true },
                } },
                session: { type: "object", required: ["id", "title", "agent_type", "owner", "workspace"], properties: {
                  id: { type: "string" }, title: { type: "string", nullable: true }, agent_type: { type: "string" },
                  owner: { type: "object", properties: { name: { type: "string", nullable: true } } },
                  workspace: { type: "object", properties: { name: { type: "string" } } },
                } },
                events: { type: "array", items: { type: "object" }, description: "user.message and agent.message events, text parts only" },
                cursor: { type: "string", nullable: true },
                hasMore: { type: "boolean" },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "The events of a shared session (GET /links/{token}/events).",
  clients: ["web", "mac"],
});

const messagesOperation = operation({
  id: "link.message",
  host: "asteroids",
  http: { method: "POST", path: "/links/{token}/messages" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "send_link_message", title: "Send a message through a share link", input: { token: id("Share link token"), text: z.string().min(1).max(100_000), idempotency_key: z.string().min(1).max(200).optional() }, strict: true, idempotent: true, noWorkspace: true, request: (a: Args): ToolRequest => ({ method: "POST", path: `/links/${seg(a.token)}/messages`, body: { text: a.text }, idempotencyKey: a.idempotency_key }) },
    openapi: {
      summary: "Send a message through a guest share link, as any signed-in caller holding it [write]",
      description: "What the guest page's composer does: the turn runs and bills as the session's owner, and the caller does not become a member. Body {text}. " +
            "Only a guest link (access prompt) can send: a view-only link is 403 link_view_only. Unknown, rotated, disabled and deleted links are 404 not_found. " +
            "An Idempotency-Key header (up to 200 characters) makes retries of one message send it once. 402 owner_out_of_credits when the owner's balance is empty; " +
            "sends are rate-limited per link (429 rate_limited with Retry-After). Needs a token with write scope from any workspace; the link is the grant. Output is read with GET /links/{token}/events.",
      parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", minLength: 1, maxLength: 200 }, description: "Retries of one message with the same key send it once." }],
      body: { type: "object", required: ["text"], additionalProperties: false, properties: { text: { type: "string", minLength: 1, maxLength: 100000 } } },
      responses: { "202": jsonResponse("Accepted — body is {}", { type: "object" })},
    },
  },
  agent: true,
  teach: "Send a message through a guest share link, as the guest page's composer does (POST /links/{token}/messages): the turn runs and bills as the session's owner. A view-only link is 403 link_view_only; unknown or rotated links 404; 402 owner_out_of_credits; rate-limited per link. Reuse idempotency_key on retry. Read the output with GET /links/{token}/events.",
  clients: ["web", "mac"],
});

const interruptOperation = operation({
  id: "link.interrupt",
  host: "asteroids",
  http: { method: "POST", path: "/links/{token}/interrupt", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "interrupt_link", title: "Stop a turn through a share link", input: { token: id("Share link token") }, idempotent: true, noWorkspace: true, request: (a: Args): ToolRequest => ({ method: "POST", path: `/links/${seg(a.token)}/interrupt` }) },
    openapi: {
      summary: "Stop the running turn through a guest share link [write]",
      description: "What the guest page's Stop button does. Only a guest link can stop: a view-only link is 403 link_view_only; a link that does not resolve is 404 not_found. Never rate-limited. 502 interrupt_failed when the conversation plane refused.",
      parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Stop the running turn through a guest share link, as the guest page's Stop button does (POST /links/{token}/interrupt). A view-only link is 403 link_view_only; 502 interrupt_failed when the conversation plane refused.",
  clients: ["web", "mac"],
});

export const links = { events: eventsOperation, messages: messagesOperation, interrupt: interruptOperation };

export const LINK_OPERATIONS: AnyOperation[] = [eventsOperation, messagesOperation, interruptOperation];

export const LINKS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/links",
  operations: LINK_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/links/{token}/browser", reason: "Not in the public reference, so moving it would add an operation to the published OpenAPI; its behaviour is pinned." },
  ],
});

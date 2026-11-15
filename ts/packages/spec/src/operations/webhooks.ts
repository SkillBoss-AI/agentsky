// Outbound webhook endpoints. The signing secret appears once, in the create response.
import { z } from "zod";
import { createWebhookEndpointSchema, patchWebhookEndpointSchema } from "../operation-schemas";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const list = (key: string, itemRef: string, extra: Record<string, object> = {}) => ({
  type: "object",
  required: [key],
  properties: { [key]: { type: "array", items: ref(itemRef) }, ...extra },
});

const wrap = (key: string, itemRef: string) => ({
  type: "object",
  required: [key],
  properties: { [key]: ref(itemRef) },
});

const webhookIdParam = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string" },
  description: "The webhook endpoint id (whep_…)",
};



const listOperation = operation({
  id: "webhook.list",
  host: "asteroids",
  http: { method: "GET", path: "/webhooks" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "webhook list",
    openapi: {
      summary: "List webhook endpoints [read]",
      responses: { "200": jsonResponse("OK", list("webhooks", "WebhookEndpoint"))},
    },
  },
  agent: true,
  teach: "List the workspace's webhook endpoints (GET /webhooks).",
  clients: ["web", "mac"],
});

const createOperation = operation({
  id: "webhook.create",
  host: "asteroids",
  http: { method: "POST", path: "/webhooks", body: "optional" },
  scope: "write",
  effect: "create",
  input: createWebhookEndpointSchema,
  surfaces: {
    mcp: { name: "create_webhook", title: "Register a webhook", input: { url: z.string().url().max(2048), events: z.array(z.string().min(1)).min(1).max(32) }, strict: true, idempotent: false },
    sky: "webhook create",
    openapi: {
      summary: "Register a webhook endpoint — the whsec_ secret appears only in this response [write]",
      description: "The URL must be https, with no user name or password, and must not point at a private, loopback or link-local address (400 otherwise). At delivery the host is resolved again: a host that resolves to such an address, and a redirect, are failed attempts.",
      body: { $ref: "#/components/schemas/CreateWebhookEndpoint" },
      responses: { "201": jsonResponse("Created", wrap("webhook", "WebhookEndpoint"))},
    },
  },
  agent: true,
  teach: "Register a webhook endpoint for the workspace, as Settings › Hooks' Add endpoint does (POST /webhooks). The whsec_ signing secret is only in this answer. The URL must be https to a public host (400 otherwise).",
  clients: ["web", "mac"],
});

const readOperation = operation({
  id: "webhook.read",
  host: "asteroids",
  http: { method: "GET", path: "/webhooks/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Webhook endpoint detail [read]",
      parameters: [webhookIdParam],
      responses: { "200": jsonResponse("OK", wrap("webhook", "WebhookEndpoint"))},
    },
  },
  agent: true,
  teach: "One webhook endpoint (GET /webhooks/{id}).",
  clients: ["web", "mac"],
});

const patchOperation = operation({
  id: "webhook.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/webhooks/{id}", invalid: "invalid body" },
  scope: "write",
  effect: "change",
  input: patchWebhookEndpointSchema,
  surfaces: {
    sky: "webhook enable",
    openapi: {
      summary: "Update url/events, or status:active to re-enable a disabled endpoint [write]",
      parameters: [webhookIdParam],
      body: { $ref: "#/components/schemas/PatchWebhookEndpoint" },
      responses: { "200": jsonResponse("OK", wrap("webhook", "WebhookEndpoint"))},
    },
  },
  agent: true,
  teach: "Change a webhook endpoint's url, events or status; status active re-enables a disabled one (PATCH /webhooks/{id}).",
  clients: ["web", "mac"],
});

const deleteOperation = operation({
  id: "webhook.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/webhooks/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    sky: "webhook rm",
    openapi: {
      summary: "Delete a webhook endpoint [write]",
      parameters: [webhookIdParam],
      responses: { "200": jsonResponse("OK", { type: "object" })},
    },
  },
  agent: true,
  teach: "Delete a webhook endpoint (DELETE /webhooks/{id}).",
  clients: ["web", "mac"],
});

const replayInput = z.object({
  since: z.string().datetime().optional().describe("Only deliveries filed as failed at or after this time"),
  ids: z.array(z.string().min(1).max(200)).min(1).max(1000).optional().describe("Only these delivery ids"),
}).strict();

const replayOperation = operation({
  id: "webhook.deliveries.replay",
  host: "asteroids",
  http: { method: "POST", path: "/webhooks/{id}/deliveries/replay", body: "optional" },
  scope: "admin",
  effect: "change",
  input: replayInput,
  surfaces: {
    sky: "webhook replay",
    openapi: {
      summary: "Requeue an endpoint's failed deliveries [admin]",
      description: "Puts the deliveries this endpoint filed as failed back on the queue: owed again, due now, with a fresh set of attempts. Each keeps its id, so the receiver sees the same x-asteroids-delivery and dedupes a copy it already took. Only an active endpoint is replayed (re-enable a disabled one first with PATCH status active); 404 for an endpoint not in the workspace.",
      parameters: [webhookIdParam],
      body: z.toJSONSchema(replayInput),
      bodyRequired: false,
      responses: { "200": jsonResponse("OK", { type: "object", required: ["replayed"], properties: { replayed: { type: "integer" } } }) },
    },
  },
  agent: false,
  teach: "Requeue a webhook endpoint's failed deliveries under their own ids (POST /webhooks/{id}/deliveries/replay); admin scope.",
  clients: [],
});

export const webhooks = { replay: replayOperation, list: listOperation, create: createOperation, read: readOperation, update: patchOperation, delete: deleteOperation };

export const WEBHOOK_OPERATIONS: AnyOperation[] = [listOperation, createOperation, readOperation, patchOperation, deleteOperation, replayOperation];

export const WEBHOOKS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/webhooks",
  operations: WEBHOOK_OPERATIONS,
  exceptions: [],
});

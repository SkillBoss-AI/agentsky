// The person's own API keys. The route's credential is the key-owner rule, not the plain scope check; see requireKeyOwner.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const json = (description: string, schema: object) => ({ description, content: { "application/json": { schema } } });

const WHO =
  "Only the person's own sign-in or a personal key that is not fixed to one workspace may call this; a workspace key, an app acting for the person, " +
  "a task pass, a key limited to one job and a key fixed to one workspace are refused with 403 `restricted_token`. ";

const ONE_KEY = json("OK", { type: "object", required: ["api_key"], properties: { api_key: { $ref: "#/components/schemas/ApiKey" } } });

const idParam = { name: "id", in: "path", required: true, schema: { type: "string" }, description: "The key's id." };



const listOperation = operation({
  id: "api_key.list",
  host: "asteroids",
  http: { method: "GET", path: "/api_keys" },
  scope: "admin",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_api_keys", title: "List your API keys", input: {}, noWorkspace: true },
    sky: "keys list",
    openapi: {
      summary: "The caller's own API keys [admin]",
      description: WHO + "Workspace keys are listed on the workspace, not here.",
      tags: ["api_keys"],
      responses: {
        "200": jsonResponse("OK", { type: "object", required: ["api_keys"], properties: { api_keys: { type: "array", items: { $ref: "#/components/schemas/ApiKey" } } } }),
      },
    },
  },
  agent: true,
  teach: "The person's own API keys, as Settings › API keys lists them (GET /api_keys); never their secrets. Needs the person's own admin key not fixed to one workspace (403 restricted_token otherwise).",
  clients: ["web", "mac"],
});

const createOperation = operation({
  id: "api_key.create", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/api_keys" },
  scope: "admin",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "create_api_key", title: "Create an API key", input: { name: z.string().trim().min(1).max(60), scopes: z.array(z.enum(["read", "write", "admin"])).min(1), universe: z.string().min(1).max(200).nullable().optional().describe("Fix the key to this workspace slug"), expires_at: z.string().datetime().nullable().optional().describe("When it stops working; omit for a key that does not expire"), access: z.enum(["gpt-pool"]).optional().describe("Limit the key to GPT inference through the platform pool") }, strict: true, idempotent: false, noWorkspace: true },
    sky: "keys create",
    openapi: {
      summary: "Create an API key [admin]",
      description: WHO + "A key never holds a scope the caller lacks (403 `insufficient_scope`). The secret is in this response; `reveal` reads it back later.",
      tags: ["api_keys"],
      body: {
              type: "object",
              additionalProperties: false,
              required: ["name", "scopes"],
              properties: {
                name: { type: "string", minLength: 1, maxLength: 60 },
                scopes: { type: "array", minItems: 1, items: { type: "string", enum: ["read", "write", "admin"] } },
                universe: { type: ["string", "null"], description: "Fix the key to this workspace, which the person must belong to." },
                expires_at: { type: ["string", "null"], format: "date-time", description: "When the key stops working; must be in the future. Omit for a key that does not expire." },
                access: { type: "string", enum: ["gpt-pool"], description: "Limit this key to GPT inference through the platform pool. It cannot use other models, agents, tools or account-management APIs." },
              },
            },
      responses: {
        "201": jsonResponse("Created", {
          type: "object",
          required: ["api_key", "secret"],
          properties: { api_key: { $ref: "#/components/schemas/ApiKey" }, secret: { type: "string", description: "The key itself. Keep it like a password." } },
        }),
      },
    },
  },
  agent: true,
  teach: "Create an API key for the person, as Settings › API keys' Create button does (POST /api_keys). The secret is in the answer: hand it to the person and do not repeat it elsewhere. A key never holds a scope the caller lacks (403 insufficient_scope). Needs the person's own admin key not fixed to one workspace. Only when the person asked.",
  clients: ["web", "mac"],
});

const readOperation = operation({
  id: "api_key.read",
  host: "asteroids",
  http: { method: "GET", path: "/api_keys/{id}" },
  scope: "admin",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "One of the caller's API keys [admin]",
      tags: ["api_keys"],
      parameters: [idParam],
      responses: { "200": ONE_KEY},
    },
  },
  agent: true,
  teach: "One of the person's own API keys, without its secret (GET /api_keys/{id}).",
  clients: ["web", "mac"],
});

const revokeOperation = operation({
  id: "api_key.revoke", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/api_keys/{id}/revoke", body: "ignored" },
  scope: "admin",
  effect: "destructive",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Revoke an API key [admin]",
      description: "The key stops working at once. Revoking the key the request was made with ends that credential too. Revoking a revoked key changes nothing.",
      tags: ["api_keys"],
      parameters: [idParam],
      responses: { "200": ONE_KEY},
    },
  },
  agent: true,
  teach: "The key stops working at once (POST /api_keys/{id}/revoke).",
  clients: ["web", "mac"],
});

const restoreOperation = operation({
  id: "api_key.restore", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/api_keys/{id}/restore", body: "ignored" },
  scope: "admin",
  effect: "change",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Restore a revoked API key [admin]",
      description: "The same secret works again. An expired key cannot be restored (409 `expired`).",
      tags: ["api_keys"],
      parameters: [idParam],
      responses: { "200": ONE_KEY},
    },
  },
  agent: true,
  teach: "A revoked key works again with the same secret, unless it has expired (POST /api_keys/{id}/restore).",
  clients: ["web", "mac"],
});

const revealOperation = operation({
  id: "api_key.reveal", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/api_keys/{id}/reveal", body: "ignored" },
  scope: "admin",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "reveal_api_key", title: "Show an API key's secret again", input: { key_id: id("API key id from list_api_keys") }, idempotent: true, noWorkspace: true, args: { key_id: "id" }, noBody: true },
    sky: "keys reveal",
    openapi: {
      summary: "Read an API key's secret again [admin]",
      description: "Refused during a support impersonation (403 `impersonating`), and for keys made before secrets were kept encrypted (409 `not_retrievable`).",
      tags: ["api_keys"],
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["secret"], properties: { secret: { type: "string" } } })},
    },
  },
  agent: true,
  teach: "Read one of the person's API keys' secret again, as its Copy button does (POST /api_keys/{id}/reveal). Hand it to the person only; 409 not_retrievable for keys made before secrets were kept encrypted, 403 impersonating during a support session. Needs the person's own admin key.",
  clients: ["web", "mac"],
});

export const apiKeys = { list: listOperation, create: createOperation, read: readOperation, revoke: revokeOperation, restore: restoreOperation, reveal: revealOperation };

export const API_KEY_OPERATIONS: AnyOperation[] = [listOperation, createOperation, readOperation, revokeOperation, restoreOperation, revealOperation];

export const API_KEYS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/api_keys",
  operations: API_KEY_OPERATIONS,
  exceptions: [],
});

// Vendor accounts a workspace connects, so its tasks can run on them. The credential is write-only.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse, SECRET_RETENTION } from "./wording";

const EXTERNAL_ACCOUNT = {
  type: "object",
  required: ["id", "kind", "vendor", "vendor_name", "label", "status", "plan", "agents", "last_used_at", "created_at"],
  properties: {
    id: { type: "string" },
    kind: { type: "string", enum: ["model_subscription", "vendor_account"] },
    vendor: { type: "string" },
    vendor_name: { type: "string" },
    label: { type: "string" },
    status: { type: "string", enum: ["active", "needs_reconnect", "exhausted"] },
    plan: { type: ["string", "null"], description: "The plan the vendor reported, when it reports one" },
    agents: { type: "array", description: "The agents that have run on it", items: { type: "object", required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" } } } },
    last_used_at: { type: ["string", "null"], format: "date-time" },
    created_at: { type: "string", format: "date-time" },
  },
};

const ACCOUNT_ID = "The account's id from the list";
const WEB_AND_MAC = ["web", "mac"] as const;

const listOperation = operation({
  id: "external_account.list",
  host: "asteroids",
  http: { method: "GET", path: "/external_accounts" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_external_accounts", title: "List vendor accounts", input: {} },
    openapi: {
      summary: "List the workspace's accounts at outside vendors — never credentials [read]",
      description: "Vendor accounts connected here, and the workspace's model plans (managed under /model-subscriptions; their ids start with `plan:`). " +
            "`vendors` lists the vendors an account can be connected for and whether connecting takes one `key` or the vendor's full `settings`. " +
            "404 where external accounts are not turned on for the workspace.",
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["external_accounts", "vendors"],
              properties: {
                external_accounts: { type: "array", items: EXTERNAL_ACCOUNT },
                vendors: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["id", "name", "credential"],
                    properties: { id: { type: "string" }, name: { type: "string" }, credential: { type: "string", enum: ["key", "settings"] } },
                  },
                },
              },
            })},
    },
  },
  agent: true,
  teach: "The workspace's accounts at outside vendors and its model plans, and the vendors one can be connected for (GET /external_accounts). Never credentials. 404 where external accounts are not turned on.",
  clients: [...WEB_AND_MAC],
});

const connectOperation = operation({
  id: "external_account.connect", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/external_accounts", invalid: "vendor and credential are required" },
  scope: "write",
  effect: "create",
  input: z.object({
    vendor: z.string().trim().min(1).max(80).describe("A vendor id from `vendors`"),
    label: z.string().trim().max(80).optional().describe("Defaults to the vendor's name"),
    credential: z.union([z.string().min(1), z.record(z.string(), z.string())]).describe("One key, or the vendor's account settings as upper-case names with text values"),
  }),
  surfaces: {
    mcp: {
      name: "connect_external_account",
      title: "Connect a vendor account",
      strict: true,
      input: {
        vendor: z.string().trim().min(1).max(200).describe("Vendor id from list_external_accounts' vendors"),
        label: z.string().trim().min(1).max(200).optional(),
        credential: z.union([z.string().min(1).max(10000), z.record(z.string(), z.string())]).describe("One key, or the vendor's settings as upper-case names with text values"),
      },
    },
    openapi: {
      summary: "Connect a vendor account, or replace the credential of the one with the same vendor and label [write]",
      description: "The credential is write-only. Every task of the workspace waiting on this vendor's account (an open `connect_account` request) then continues. " +
            "422 `invalid_credential` when the vendor does not accept it; 503 `not_migrated` before the store exists. A vendor's own browser sign-in is not offered here.",
      responses: { "201": jsonResponse("Created", { type: "object", required: ["external_account"], properties: { external_account: EXTERNAL_ACCOUNT } })},
    },
  },
  agent: true,
  teach: `Connect a vendor account, or replace the credential of the one with the same vendor and label, as Settings › Accounts does (POST /external_accounts). Every task waiting on this vendor then continues. 422 invalid_credential when the vendor refuses it. Only with a credential the person gave you. ${SECRET_RETENTION("credential")}`,
  clients: [...WEB_AND_MAC],
});

const disconnectOperation = operation({
  id: "external_account.disconnect",
  host: "asteroids",
  http: { method: "DELETE", path: "/external_accounts/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: {
      name: "disconnect_external_account",
      title: "Disconnect a vendor account",
      input: { account_id: z.string().trim().min(1).max(200).describe("Account id from list_external_accounts") },
      args: { account_id: "id" },
    },
    openapi: {
      summary: "Disconnect an account; a later task that needs it asks for it again [write]",
      params: { id: ACCOUNT_ID },
      responses: { "204": { description: "Disconnected" } },
    },
  },
  agent: true,
  teach: "Disconnect a vendor account, as Settings › Accounts' Remove does (DELETE /external_accounts/{id}); a later task that needs it asks for it again.",
  clients: [...WEB_AND_MAC],
});

const usageOperation = operation({
  id: "external_account.usage",
  host: "asteroids",
  http: { method: "GET", path: "/external_accounts/{id}/usage" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Which agents and tasks ran on a vendor account [read]",
      params: { id: ACCOUNT_ID },
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["usage"],
              properties: {
                usage: {
                  type: "object",
                  required: ["agents", "tasks"],
                  properties: {
                    agents: { type: "array", items: { type: "object", required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" } } } },
                    tasks: {
                      type: "array",
                      items: {
                        type: "object",
                        required: ["session_id", "agent_id", "title", "first_used_at", "last_used_at"],
                        properties: {
                          session_id: { type: "string" },
                          agent_id: { type: ["string", "null"] },
                          title: { type: ["string", "null"] },
                          first_used_at: { type: "string", format: "date-time" },
                          last_used_at: { type: "string", format: "date-time" },
                        },
                      },
                    },
                  },
                },
              },
            })},
    },
  },
  agent: true,
  teach: "Which agents and tasks ran on a vendor account (GET /external_accounts/{id}/usage).",
  clients: [...WEB_AND_MAC],
});

export const externalAccounts = { list: listOperation, connect: connectOperation, disconnect: disconnectOperation, usage: usageOperation };

/** In the order the OpenAPI document lists them. */
export const EXTERNAL_ACCOUNT_OPERATIONS: AnyOperation[] = [listOperation, connectOperation, disconnectOperation, usageOperation];

export const EXTERNAL_ACCOUNTS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/external_accounts",
  operations: EXTERNAL_ACCOUNT_OPERATIONS,
  exceptions: [],
});

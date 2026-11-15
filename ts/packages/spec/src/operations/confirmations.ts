// Confirmations: the one step a person takes before an agent's call runs, when what the agent may do with that
// operation, tool or plugin is `ask` (its tier's default, or the workspace's or the person's own setting). The agent's
// call answers 202 `confirmation_required` with the confirmation's id and nothing runs; the person approves or
// rejects it here, in the Session's card, or in the Mac app; an approved call runs once, as the person, and what it
// answers goes to the person only. A confirmation nobody decides expires.
//
// And the permissions themselves: what an agent may do with each operation, tool and plugin, as the workspace and the
// person set it over the tier's default. They are kept as `permission` rules (`/rules`).
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);

export const CONFIRMATION_STATUSES = ["pending", "running", "succeeded", "failed", "rejected", "expired"] as const;
export type ConfirmationStatus = (typeof CONFIRMATION_STATUSES)[number];

const CONFIRMATION = {
  type: "object",
  required: ["id", "status", "target", "tool", "summary", "created_at", "expires_at"],
  properties: {
    id: { type: "string", description: "cfm_…" },
    status: { type: "string", enum: [...CONFIRMATION_STATUSES] },
    target: { type: "string", description: "The operation or tool id the call is to (`tool.buy_credit`, `api_key.reveal`)." },
    tool: { type: "string", description: "The MCP tool the agent called." },
    summary: { type: "string", description: "What the call does, as the person is asked." },
    session_id: { type: ["string", "null"], description: "The Session whose agent called, where the card shows; null for an agent connected with the person's own key." },
    outcome: {
      type: ["object", "null"],
      description: "Once it ran: the status the call answered and whether it succeeded. Never what it answered: that goes to the person who approved, in the approval's answer only.",
      properties: { status: { type: "integer" }, ok: { type: "boolean" } },
    },
    decided_by: { type: ["string", "null"] },
    created_at: { type: "string", format: "date-time" },
    expires_at: { type: "string", format: "date-time" },
    decided_at: { type: ["string", "null"], format: "date-time" },
  },
} as const;

const listOperation = operation({
  id: "confirmation.list",
  host: "asteroids",
  http: { method: "GET", path: "/confirmations", query: { status: z.enum(CONFIRMATION_STATUSES).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "The calls agents are waiting for you to approve [read]",
      description: "The caller's own confirmations, newest first: by default the pending ones. A pending one past its deadline reads as expired.",
      parameters: [{ name: "status", in: "query", required: false, schema: { type: "string", enum: [...CONFIRMATION_STATUSES] } }],
      responses: { "200": jsonResponse("OK", { type: "object", properties: { confirmations: { type: "array", items: CONFIRMATION } } }) },
    },
  },
  agent: false,
  teach: "The calls agents are waiting for the person to approve (GET /confirmations).",
  clients: ["web", "mac"],
});

const getOperation = operation({
  id: "confirmation.get",
  host: "asteroids",
  http: { method: "GET", path: "/confirmations/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_confirmation", title: "Read a confirmation", input: { id: id("The confirmation_id a call answered") }, noWorkspace: true },
    openapi: {
      summary: "Where one confirmation stands [read]",
      params: { id: "cfm_…" },
      responses: { "200": jsonResponse("OK", { type: "object", properties: { confirmation: CONFIRMATION } }) },
    },
  },
  agent: true,
  teach: "Where a call that needed the person's confirmation stands (GET /confirmations/{id}): pending, succeeded or failed once approved and run, rejected, or expired. It never carries what the call answered; that went to the person. Do not make the call again while it is pending.",
  clients: ["web", "mac"],
});

const decided = { "200": jsonResponse("OK", { type: "object", properties: {
  confirmation: CONFIRMATION,
  result: { type: ["object", "null"], description: "On approval: what the call answered, for the person only (a new key's value, a checkout link). Shown once and never kept." },
} }) };

const approveOperation = operation({
  id: "confirmation.approve", tier: "trust", permission: "deny", permissionLocked: true,
  host: "asteroids",
  http: { method: "POST", path: "/confirmations/{id}/approve", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Approve an agent's call: it runs once, as you [write]",
      description: "Only the person the confirmation is for, with their own credential. The call runs once, as that person, and its answer comes back here only. 409 not_pending once decided, run or expired. An agent cannot approve.",
      params: { id: "cfm_…" },
      responses: decided,
    },
  },
  agent: false,
  teach: "Approve an agent's call (POST /confirmations/{id}/approve).",
  clients: ["web", "mac"],
});

const rejectOperation = operation({
  id: "confirmation.reject", tier: "trust", permission: "deny", permissionLocked: true,
  host: "asteroids",
  http: { method: "POST", path: "/confirmations/{id}/reject", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Reject an agent's call: it never runs [write]",
      description: "Only the person the confirmation is for. 409 not_pending once decided, run or expired.",
      params: { id: "cfm_…" },
      responses: decided,
    },
  },
  agent: false,
  teach: "Reject an agent's call (POST /confirmations/{id}/reject).",
  clients: ["web", "mac"],
});

export const confirmations = { list: listOperation, get: getOperation, approve: approveOperation, reject: rejectOperation };

export const CONFIRMATION_OPERATIONS: AnyOperation[] = [listOperation, getOperation, approveOperation, rejectOperation];

export const CONFIRMATIONS_GROUP = operationGroup({ host: "asteroids", prefix: "/confirmations", operations: CONFIRMATION_OPERATIONS, exceptions: [] });

const PERMISSION_ROW = {
  type: "object",
  required: ["target", "tier", "default", "permission", "source"],
  properties: {
    target: { type: "string", description: "An operation or tool id, `plugin:<id>` or `plugin:<id>/<tool>`." },
    title: { type: "string", description: "What an operation or tool target is, in a few words for a person. Absent on a plugin target, which its plugin names." },
    tier: { type: "string", enum: ["read", "write", "device", "trust"] },
    default: { type: "string", enum: ["allow", "ask", "deny"], description: "What the tier, or the table, says." },
    permission: { type: "string", enum: ["allow", "ask", "deny"], description: "What applies to an agent's call now." },
    source: { type: "string", enum: ["default", "workspace", "agent", "person"] },
    locked: { type: "boolean" },
    requested: { type: "string", enum: ["allow", "ask"], description: "With `agent`: the looser permission the agent declares that is not in effect, because no owner or admin of the workspace has approved it. They approve it by writing it: POST /rules, kind permission, scope agent." },
    rule_id: { type: ["string", "null"], description: "The permission rule that decides, to change with PATCH /rules/{id}." },
  },
} as const;

const permissionsOperation = operation({
  id: "permission.list",
  host: "asteroids",
  http: { method: "GET", path: "/permissions", query: { plugin: z.string().max(200).optional(), tools: z.string().max(4000).optional(), agent: z.string().max(200).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "rule permissions",
    mcp: { name: "list_permissions", title: "What an agent may do without asking", input: { plugin: z.string().max(200).optional().describe("A plugin id: that plugin and its tools only"), tools: z.string().max(4000).optional().describe("With plugin, its tool names, comma-separated"), agent: z.string().max(200).optional().describe("An agent id: what applies to that agent's sessions, its own permissions counted") } },
    openapi: {
      summary: "What an agent may do with each operation, tool and plugin [read]",
      description: "Every operation and tool of the table whose permission is not allow, and every one the workspace or the caller set, with its tier's default and what applies now. With `plugin`, that plugin and (with `tools`) each named tool. With `agent`, what applies to that agent's sessions: the permissions the agent declares for itself are counted (`source: agent`), and a looser one that still waits for an owner or admin shows as `requested`. Change one with POST /rules, kind permission.",
      parameters: [
        { name: "plugin", in: "query", required: false, schema: { type: "string" } },
        { name: "tools", in: "query", required: false, schema: { type: "string" }, description: "Comma-separated tool names of the plugin" },
        { name: "agent", in: "query", required: false, schema: { type: "string" }, description: "An agent id (agent_…): what applies to that agent's sessions" },
      ],
      responses: { "200": jsonResponse("OK", { type: "object", properties: { permissions: { type: "array", items: PERMISSION_ROW }, can_edit: { type: "boolean", description: "Whether the caller may change the workspace's settings." } } }) },
    },
  },
  agent: true,
  teach: "What an agent may do without asking (GET /permissions): allow runs, ask needs the person's confirmation first (the call answers confirmation_required), deny is refused. Read it before a call that may need the person.",
  clients: ["web", "mac"],
});

export const permissions = { list: permissionsOperation };

export const PERMISSIONS_GROUP = operationGroup({ host: "asteroids", prefix: "/permissions", operations: [permissionsOperation], exceptions: [] });

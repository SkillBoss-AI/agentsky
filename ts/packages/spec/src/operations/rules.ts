// Every rule in one place (F30): the one rule store (PolicyRule) read and written through one surface. Hook rules and a
// person's Sky rules are kinds of it; a change goes through the writer that owns its kind, so the old routes
// (/hook_rules, /sky/rules, /universes/{slug}/policies, /sessions/{id}/policies) and this one stay in step.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

export const RULE_KIND_VALUES = ["tool_call", "spend_cap", "call_count", "capability", "plugin", "hook", "sky", "permission", "role"] as const;
const SCOPES = ["session", "agent", "environment", "person", "workspace"] as const;
const text = z.string().optional();

const RULE = {
  type: "object",
  required: ["id", "kind", "scope", "name", "enabled", "position", "config", "source", "editable", "created_at", "updated_at"],
  properties: {
    id: { type: "string" },
    kind: { type: "string", enum: [...RULE_KIND_VALUES] },
    scope: { type: "object", required: ["type", "id"], properties: { type: { type: "string", enum: [...SCOPES] }, id: { type: "string" } } },
    name: { type: "string" },
    enabled: { type: "boolean" },
    position: { type: "integer" },
    config: { type: "object", description: "The kind's own configuration, as its writer takes it." },
    source: { type: "object", properties: { store: { type: "string", enum: ["policy_rule", "hook_rule", "sky_rule", "plugin_switch"] }, ref: { type: "string" } } },
    editable: { type: "boolean", description: "Whether the caller may change it here." },
    created_at: { type: "string", format: "date-time" },
    updated_at: { type: "string", format: "date-time" },
  },
} as const;

const CANDIDATE = { type: "object", properties: { verdict: { type: "string", enum: ["allow", "review", "ask", "deny"] }, scope: { type: "string", enum: [...SCOPES] }, store: { type: "string" }, ref: { type: "string" }, reason: { type: "string" } } } as const;

const ruleInput = z.object({
  kind: z.enum(RULE_KIND_VALUES),
  scope: z.object({ type: z.enum(["workspace", "session", "person", "agent"]), id: z.string().max(200).optional() }).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  config: z.record(z.string(), z.unknown()),
}).strict();

const rulePatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
}).strict();

const explainInput = z.object({
  decision: z.enum(["tool_call", "spend"]),
  session_id: z.string().max(200).optional(),
  tool: z.string().max(200).optional(),
  command: z.string().max(2000).optional(),
  connector_app: z.string().max(200).optional(),
  capability_id: z.string().max(200).optional(),
  method: z.string().max(20).optional(),
  spent_usd: z.number().min(0).max(1_000_000).optional(),
}).strict();

const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };

const listOperation = operation({
  id: "rule.list",
  host: "asteroids",
  http: { method: "GET", path: "/rules", query: { kind: text, session_id: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_rules", title: "List every rule", input: { kind: z.enum(RULE_KIND_VALUES).optional(), session_id: z.string().max(200).optional() } },
    sky: "rule list",
    openapi: {
      summary: "Every rule the caller may see, of every kind, from the one rule store [read]",
      description: "Tool-call, spend-cap, call-count, capability, plugin, hook and Sky rules, each with its scope (session, agent, environment, person or workspace: the order a tie is broken in), " +
        "where it is kept (`source`) and whether the caller may change it here. `rollout` says, per decision (tool_call, spend, plugin), whether it reads the old stores (`legacy`), compares them with this one (`shadow`), or reads this one (`rules`). " +
        "Another person's own rules are never listed.",
      parameters: [{ name: "kind", in: "query", required: false, schema: { type: "string", enum: [...RULE_KIND_VALUES] } }, { name: "session_id", in: "query", required: false, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["rules", "rollout"], properties: { rules: { type: "array", items: RULE }, rollout: { type: "array", items: { type: "object", properties: { decision: { type: "string" }, mode: { type: "string", enum: ["legacy", "shadow", "rules"] }, backfilled_at: { type: ["string", "null"] }, parity_at: { type: ["string", "null"] }, diffs: { type: "integer" } } } } } }) },
    },
  },
  agent: true,
  teach: "Every rule of the workspace and the caller's own, of every kind, in one list (GET /rules): which kind, which scope, where it is kept and whether you may change it. Read it before adding a rule, and use explain_rule to see which one decides.",
  clients: ["web", "mac"],
});

const createOperation = operation({
  id: "rule.create", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/rules", invalid: "Send { kind, scope?, name?, enabled?, position?, config }." },
  scope: "write",
  effect: "change",
  input: ruleInput,
  surfaces: {
    mcp: { name: "add_rule", title: "Add a rule", input: ruleInput.shape, idempotent: false },
    sky: "rule add",
    openapi: {
      summary: "Add a rule of any kind but plugin [write]",
      description: "`config` is the kind's own: tool_call `{action, matcher?, commandPatterns?}`, spend_cap `{hardCapUsdMicros, warnUsdMicros?}`, call_count `{limitPerSession}`, capability `{<capability>: allow|ask|deny}` " +
        "(workspace, or `scope: {type: session, id}` for a session the caller owns; the workspace's owner for workspace rules); hook `{point, action, match?, webhook_id?}` (the workspace's owner; appended to its ordered list); " +
        "sky `{effect, connector_app | capability_id | spend_over_cents | text, writes_only?}` (the caller's own); " +
        "permission `{target, permission: allow|ask|deny, person_override?}` (what an agent may do with one operation, tool or plugin: target is an operation id such as `tool.buy_credit`, `plugin:<id>` or `plugin:<id>/<tool>`; " +
        "for the workspace by an owner or admin, `scope: {type: person}` for the caller's own, which only tightens unless the workspace's row sets person_override, or `scope: {type: agent, id}` for one agent's sessions: " +
        "a stricter one always holds, and a looser one holds once the workspace's owner or an admin writes it); " +
        "role `{action, roles}` (which workspace roles hold one workspace action, such as `keys.manage` or `billing.manage`, over the default: roles lists admin, member or neither, the owner always holds it, " +
        "and the actions that are always the owner's are 409 role_locked; written by the workspace's owner in person). The same checks as the kind's own route apply. 400 edit_in_plugins for a plugin rule: those are the plugin switches.",
      responses: { "201": jsonResponse("Created", RULE) },
    },
  },
  agent: true,
  teach: "Add a rule the person asked for (POST /rules): a tool_call, spend_cap, call_count or capability rule for the workspace or one session, a hook rule, a sky rule of the person's own, or a permission (allow, ask or deny) for what an agent may do with one operation or plugin. An agent's change asks the person first. Plugin rules are changed with the plugin's switches instead.",
  clients: ["web", "mac"],
});

const updateOperation = operation({
  id: "rule.update", tier: "trust",
  host: "asteroids",
  http: { method: "PATCH", path: "/rules/{id}", invalid: "Send any of { name, enabled, position, config }." },
  scope: "write",
  effect: "change",
  input: rulePatch,
  surfaces: {
    mcp: { name: "update_rule", title: "Change a rule", input: { id: z.string().max(200), ...rulePatch.shape }, args: { id: "id" } },
    sky: "rule set",
    openapi: {
      summary: "Change a rule [write]",
      description: "A hook rule changes in place in its ordered list. A Sky rule has no off switch: enabled false removes it (answered `{id, removed: true}`). 403 for a rule the caller may read but not change; 400 edit_in_plugins for a plugin rule.",
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", RULE) },
    },
  },
  agent: true,
  teach: "Change one rule the person asked about (PATCH /rules/{id}): its name, on or off, order or configuration. Read list_rules first.",
  clients: ["web", "mac"],
});

const deleteOperation = operation({
  id: "rule.delete", tier: "trust",
  host: "asteroids",
  http: { method: "DELETE", path: "/rules/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "remove_rule", title: "Remove a rule", input: { id: z.string().max(200) }, args: { id: "id" }, idempotent: false },
    sky: "rule rm",
    openapi: { summary: "Remove a rule [write]", parameters: [idParam], responses: { "200": jsonResponse("OK", { type: "object", properties: { id: { type: "string" }, removed: { type: "boolean" } } }) } },
  },
  agent: true,
  teach: "Remove one rule the person asked to remove (DELETE /rules/{id}).",
  clients: ["web", "mac"],
});

const explainOperation = operation({
  id: "rule.explain",
  host: "asteroids",
  http: { method: "POST", path: "/rules/explain", invalid: "Send { decision: tool_call|spend, session_id?, tool?, command?, connector_app?, capability_id?, method?, spent_usd? }." },
  scope: "read",
  effect: "read",
  input: explainInput,
  surfaces: {
    mcp: { name: "explain_rule", title: "Which rule decides", input: explainInput.shape },
    sky: "rule explain",
    openapi: {
      summary: "Which rule decides a tool call or a spend, and what it overruled [read]",
      description: "The same candidates and order the gates use, from every store: the workspace's and (with session_id) the session's tool rules, the workspace's hook rules and the caller's Sky rules for a tool call; " +
        "spend-cap rules and the session's budget for a spend (at its current spend, or `spent_usd`). Deny beats ask beats review beats allow, then the most specific scope, then the newest rule. Nothing is run, asked or notified.",
      responses: { "200": jsonResponse("OK", { type: "object", required: ["decision", "verdict", "explanation", "winner", "overruled"], properties: { decision: { type: "string" }, verdict: { type: "string", enum: ["allow", "review", "ask", "deny"] }, explanation: { type: "string" }, winner: { ...CANDIDATE, type: ["object", "null"] }, overruled: { type: "array", items: CANDIDATE } } }) },
    },
  },
  agent: true,
  teach: "Explain which rule would decide a tool call or a spend and which matching rules it overruled (POST /rules/explain), when the person asks why something was blocked or asked about.",
  clients: ["web", "mac"],
});

const SNAPSHOT = { type: ["object", "null"], properties: { name: { type: "string" }, enabled: { type: "boolean" }, position: { type: "integer" }, config: { type: "object" } } } as const;

const CHANGE = {
  type: "object",
  required: ["id", "kind", "at", "actor", "payload"],
  properties: {
    id: { type: "string", description: "The change's id, to undo it with POST /rules/history/{id}/undo." },
    kind: { type: "string", enum: ["rule.created", "rule.changed", "rule.removed"] },
    at: { type: "string", format: "date-time" },
    actor: { type: "object", description: "Who made it: `{kind: person, user_id}`, or the agent session or workspace key that did." },
    payload: {
      type: "object",
      properties: {
        rule: { type: "object", properties: { id: { type: "string" }, kind: { type: "string", enum: [...RULE_KIND_VALUES] }, scope: { type: "object", properties: { type: { type: "string", enum: [...SCOPES] }, id: { type: "string" } } } } },
        before: { ...SNAPSHOT, description: "The rule before the change; null when the change added it." },
        after: { ...SNAPSHOT, description: "The rule after the change; null when the change removed it." },
        undoes: { type: "string", description: "The change this one undid, when it is an undo." },
      },
    },
  },
} as const;

const historyOperation = operation({
  id: "rule.history",
  host: "asteroids",
  http: { method: "GET", path: "/rules/history", query: { rule_id: z.string().max(200).optional(), limit: z.string().max(4).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_rule_history", title: "Who changed which rule", input: { rule_id: z.string().max(200).optional().describe("One rule's changes only"), limit: z.string().max(4).optional().describe("How many, newest first: 1 to 200, 50 when left out") } },
    sky: "rule history",
    openapi: {
      summary: "Every change to a rule, with the rule before and after [read]",
      description: "Each rule added, changed or removed through /rules since recording began, newest first: who did it, when, and the rule before and after. A workspace's rules are read by its members; a person's own rules (Sky rules, their own permissions) only by that person. `rule_id` narrows to one rule; `limit` is 1 to 200 (50 when left out). A rule written by another route (an agent's `permissions` field, a plugin switch) is not listed here.",
      parameters: [{ name: "rule_id", in: "query", required: false, schema: { type: "string" } }, { name: "limit", in: "query", required: false, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["changes"], properties: { changes: { type: "array", items: CHANGE } } }) },
    },
  },
  agent: true,
  teach: "Who changed which rule and how (GET /rules/history): each change with the rule before and after, newest first. Read it when the person asks why a rule is what it is, or before undoing a change.",
  clients: ["web", "mac"],
});

const undoOperation = operation({
  id: "rule.undo", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/rules/history/{id}/undo", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "undo_rule_change", title: "Undo one rule change", input: { id: z.string().max(200).describe("The change's id from list_rule_history") }, args: { id: "id" }, idempotent: false },
    sky: "rule undo",
    openapi: {
      summary: "Put a rule back as it was before one change [write]",
      description: "Undoes one recorded change: a rule that was added is removed, a removed one is added again, a changed one gets its earlier name, switch, order and configuration. It runs through the same checks as any rule write, so only someone who may write that rule may undo its change, and it is recorded as a change of its own (`undoes`). 409 rule_moved when the rule no longer is what that change left: undo the newer change first. 404 for a change the caller may not read.",
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["undone", "rule"], properties: { undone: { type: "string", description: "The change that was undone." }, rule: { type: "object", description: "The rule as it is now, or `{id, removed: true}`." } } }) },
    },
  },
  agent: true,
  teach: "Undo one rule change the person asked to undo (POST /rules/history/{id}/undo), after reading list_rule_history. An agent's undo asks the person first.",
  clients: ["web", "mac"],
});

export const rules = { list: listOperation, create: createOperation, update: updateOperation, delete: deleteOperation, explain: explainOperation, history: historyOperation, undo: undoOperation };

export const RULE_OPERATIONS: AnyOperation[] = [listOperation, createOperation, explainOperation, historyOperation, undoOperation, updateOperation, deleteOperation];

export const RULES_GROUP = operationGroup({ host: "asteroids", prefix: "/rules", operations: RULE_OPERATIONS, exceptions: [] });

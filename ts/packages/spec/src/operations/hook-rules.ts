// The workspace's rules at the points the platform controls. The domain owns their validation, so the body is its input.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

export const HOOK_RULES_SCHEMA = {
  type: "object",
  required: ["hook_rules", "enabled", "can_edit"],
  properties: {
    enabled: { type: "boolean", description: "Whether hook rules are turned on for the workspace." },
    can_edit: { type: "boolean", description: "Whether the caller may replace the rules: they are turned on and the caller owns the workspace." },
    hook_rules: { type: "array", items: {
      type: "object",
      required: ["id", "point", "match", "action", "webhook_id", "enabled", "created_at", "updated_at"],
      properties: {
        id: { type: "string", description: "hkr_…" },
        point: { type: "string", enum: ["session.start", "tool.call", "spend", "turn.end"] },
        match: { type: "object", additionalProperties: { type: "string" } },
        action: { type: "string", enum: ["notify", "block", "require_approval", "model_review"] },
        webhook_id: { type: ["string", "null"] },
        enabled: { type: "boolean" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
      },
    } },
  },
} as const;

const BODY = {
            type: "object", additionalProperties: false, required: ["rules"],
            properties: { rules: { type: "array", maxItems: 20, items: {
              type: "object", required: ["point", "action"],
              properties: {
                id: { type: "string", description: "An existing rule's id, to keep it." },
                point: { type: "string", enum: ["session.start", "tool.call", "spend", "turn.end"] },
                action: { type: "string", enum: ["notify", "block", "require_approval", "model_review"] },
                match: { type: "object", properties: { agent_id: { type: "string" }, capability_id: { type: "string" }, connector_app: { type: "string", description: "The slug of a connected app, e.g. \"slack\"." }, effect: { type: "string", enum: ["outbound"], description: "At tool.call: a session's write through a connected app or a plugin tool. Replaces the outbound review default." }, amount: { type: "string", description: "Whole US cents, e.g. \"125\" for $1.25. Required at spend." } } },
                webhook_id: { type: "string", description: "Required for notify (whep_…); not allowed otherwise." },
                enabled: { type: "boolean", description: "Default true." },
              },
            } } },
          };

const listOperation = operation({
  id: "hook_rule.list",
  host: "asteroids",
  http: { method: "GET", path: "/hook_rules" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_hook_rules", title: "List hook rules", input: { } },
    sky: "hook-rule list",
    openapi: {
      summary: "The workspace's hook rules, in evaluation order [read]",
      description: "`enabled` says whether hook rules are turned on for the workspace; where they are not the list is empty and nothing is evaluated. " +
            "Where the outbound review default is turned on for the workspace and it stores no rule matching `{effect: \"outbound\"}`, the list ends with that default as `hkr_default_outbound` (`tool.call`, `model_review`).",
      responses: { "200": jsonResponse("OK", HOOK_RULES_SCHEMA)},
    },
  },
  agent: true,
  teach: "The workspace's hook rules in evaluation order, and whether hook rules are on for it (GET /hook_rules). Their notify targets are the webhook endpoints that call_api lists with GET /webhooks.",
  clients: ["web", "mac"],
});

const replaceOperation = operation({
  id: "hook_rule.replace",
  host: "asteroids",
  http: { method: "PUT", path: "/hook_rules" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "set_hook_rules", title: "Replace the hook rules", strict: true, input: { rules: z.array(z.object({ id: z.string().optional(), point: z.enum(["session.start", "tool.call", "spend", "turn.end"]), action: z.enum(["notify", "block", "require_approval", "model_review"]), match: z.object({ agent_id: z.string().optional(), capability_id: z.string().optional(), connector_app: z.string().optional(), effect: z.enum(["outbound"]).optional().describe("A session's write through a connected app or a plugin tool; replaces the outbound review default"), amount: z.string().optional().describe("Whole US cents; required at spend") }).optional(), webhook_id: z.string().optional(), enabled: z.boolean().optional() })).max(20) } },
    sky: "hook-rule set",
    openapi: {
      summary: "Replace the workspace's hook rules (owner only) [write]",
      description: "The body is the whole ordered list (at most 20); the order is the order of evaluation. A rule sent with the `id` of an existing rule keeps it. " +
            "Points: `session.start` (a session is about to be created), `tool.call` (a capability call, a call to a connected app, or a tool the gateway runs for a session reached the platform), `spend` (a session's consumed cost reached `match.amount`, whole US cents; read when a turn ends and at a capability call, once per session), `turn.end` (a turn ended). " +
            "Actions: `notify` delivers a signed event (`hook.session_start`, `hook.tool_call`, `hook.spend`, `hook.turn_end`) to `webhook_id`, one of the workspace's webhook endpoints, whatever events that endpoint subscribed to; never a URL. " +
            "`block` at `session.start` refuses the session with 403 `blocked_by_hook_rule`; at `tool.call` it refuses the call with `capability_denied` (`reason: hook_rule`). `require_approval` at `tool.call` asks the session's owner exactly as an `ask` capability policy does, and an answer covers one call. " +
            "`require_approval` at `session.start` creates the session waiting: it has no sandbox and takes no turn (409 `start_not_approved`), and its task carries an `approval` request for the person who created it, answered `confirm` or `decline` through `POST /tasks/{id}/requests/{request_id}/answer`. Approved, it starts with what it was created with; declined, it is archived, never runs and is charged nothing. A session started in a way that cannot wait (a helper, a product run, a handoff) is refused with 403 `blocked_by_hook_rule`. " +
            "`model_review` at `tool.call`, where nothing else asks: one model call through the model gateway, booked to the session, reads only the person's own messages and the pending call and either lets the call run or raises the same approval question with its one-sentence reason; it never refuses on its own, and when it cannot review (no gateway, an error, a malformed answer) the person is asked. Once that question exists, the person's answer decides. " +
            "The most restrictive of the matching rules and the capability policies wins (deny over ask over review over allow). " +
            "Refused with 400 and the reason: `block` and `require_approval` at `spend` and at `turn.end`; `model_review` anywhere but `tool.call`. " +
            "`match` narrows a rule: `{agent_id}` at `session.start` and `turn.end`, `{capability_id}` or `{connector_app}` (the slug of a connected app), not both, at `tool.call`; omitted, the rule applies to all. " +
            "`{effect: \"outbound\"}` at `tool.call`, alone, matches a session's write through a connected app (any method but GET, HEAD or OPTIONS) or a plugin tool not marked read-only, where the outbound review default is turned on for the workspace. Such a rule, enabled or not, replaces that default: disabled, those writes are not reviewed. `hkr_default_outbound` sent back unchanged keeps the default; sent changed, it is stored as a new rule. " +
            "A notify rule that cannot be delivered never affects the session. 403 `not_enabled` where hook rules are not turned on; 503 `not_migrated` before the tables exist.",
      body: BODY,
      responses: { "200": jsonResponse("OK", HOOK_RULES_SCHEMA)},
    },
  },
  agent: true,
  teach: "Replace the workspace's whole ordered list of hook rules, as Settings › Hooks saves it (PUT /hook_rules); owner only, at most 20. A rule sent with an existing id keeps it. Points session.start, tool.call, spend, turn.end; actions notify (to webhook_id), block, require_approval, model_review. Refused with 400: block or require_approval at spend or turn.end, model_review anywhere but tool.call. 403 not_enabled where hook rules are off. Read list_hook_rules first.",
  clients: ["web", "mac"],
});

export const hookRules = { list: listOperation, replace: replaceOperation };

export const HOOK_RULE_OPERATIONS: AnyOperation[] = [listOperation, replaceOperation];

export const HOOK_RULES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/hook_rules",
  operations: HOOK_RULE_OPERATIONS,
  exceptions: [],
});

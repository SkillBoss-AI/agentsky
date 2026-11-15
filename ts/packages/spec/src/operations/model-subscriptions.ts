// Plans a person brings: Claude, ChatGPT and the rest, connected once and used by agents.
import { z } from "zod";
import { addModelSubscriptionSchema, beginModelSubscriptionLoginSchema, modelSubscriptionLoginCodeSchema, patchModelSubscriptionSchema, putModelSubscriptionSchema } from "../operation-schemas";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse, SECRET_RETENTION } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const PLAN_PROVIDER = z.enum(["anthropic", "openai", "cursor", "xai", "meta"]).describe("anthropic is Claude; openai is ChatGPT");
const PLAN_ACCOUNT = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional().describe("accountId from list_model_subscriptions with accounts: true; omit for the provider's original account");
const PLAN_LOGIN = id("login id from begin_model_subscription_login");
const accountId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).refine((value) => value !== "new");
const ACCOUNT_QUERY = { accountId: z.string().optional() };
/** The one account id these routes refuse: creating one is POST. Checked before the body is read. */
const NOT_NEW = { accountId: z.string().optional().refine((value) => value !== "new", "Use POST to add an account") };
const LABEL = z.string().max(60).optional();
const wrap = (key: string, itemRef: string) => ({
  type: "object",
  required: [key],
  properties: { [key]: ref(itemRef) },
});

const subscriptionAccountQuery = { name: "accountId", in: "query", schema: { type: "string" }, description: "Target an additional account; omitted targets the legacy provider account" };

const list = (key: string, itemRef: string, extra: Record<string, object> = {}) => ({
  type: "object",
  required: [key],
  properties: { [key]: { type: "array", items: ref(itemRef) }, ...extra },
});

const loginIdParam = { name: "loginId", in: "path", required: true, schema: { type: "string" }, description: "The handle a sign-in start returned" };

const providerParam = {
  name: "provider",
  in: "path",
  required: true,
  schema: { type: "string", enum: ["anthropic", "openai", "cursor", "xai", "meta"] },
  description: "anthropic = Claude subscription · openai = ChatGPT plan · cursor = Cursor plan · xai = Grok subscription · meta = Muse subscription",
};



const listOperation = operation({
  id: "model_subscription.list",
  host: "asteroids",
  http: { method: "GET", path: "/model-subscriptions", query: { accounts: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_model_subscriptions", title: "List connected model plans", input: { accounts: z.boolean().optional().describe("Include every account of each plan") }, request: (a): ToolRequest => ({ method: "GET", path: "/model-subscriptions", workspace: a.workspace as string | undefined, query: a.accounts === true ? { accounts: "all" } : undefined }) },
    openapi: {
      summary: "List connected model subscriptions — metadata only, never credentials [read]",
      parameters: [{ name: "accounts", in: "query", schema: { type: "string", enum: ["all"] }, description: "Include additional accounts; omitted preserves the legacy provider-only list" }],
      responses: {
            "200": jsonResponse("OK", list("modelSubscriptions", "ModelSubscription")),
          },
    },
  },
  agent: true,
  teach: "The person's connected model subscriptions, metadata only and never credentials (GET /model-subscriptions).",
  clients: ["web", "mac"],
});

const addOperation = operation({
  id: "model_subscription.add", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/model-subscriptions", invalid: "provider and credential are required" },
  scope: "write",
  effect: "create",
  input: addModelSubscriptionSchema,
  surfaces: {
    mcp: { name: "connect_model_subscription", title: "Connect a model plan with a credential", input: { provider: PLAN_PROVIDER, credential: z.string().min(1).max(100_000).describe("The provider's token, key or auth.json text"), account_id: PLAN_ACCOUNT, label: z.string().max(60).optional() }, scope: "read", request: (a): ToolRequest => a.account_id
        ? { method: "PUT", path: `/model-subscriptions/${seg(String(a.provider))}`, workspace: a.workspace as string | undefined, query: { accountId: a.account_id as string }, body: { credential: a.credential, label: a.label } }
        : { method: "POST", path: "/model-subscriptions", workspace: a.workspace as string | undefined, body: { provider: a.provider, credential: a.credential, label: a.label } } },
    openapi: {
      summary: "Add a separate subscription account [write]",
      description: "ChatGPT connections default to the email in their sign-in metadata. Adding the same native ChatGPT account again refreshes and returns its existing workspace connection instead of creating a duplicate; explicit custom names remain supported.",
      body: { $ref: "#/components/schemas/AddModelSubscription" },
      responses: { "201": jsonResponse("Created", wrap("modelSubscription", "ModelSubscription"))},
    },
  },
  agent: true,
  teach: `Add an account from a credential the person gave you, or replace the credential of account_id (POST /model-subscriptions, PUT /model-subscriptions/{provider}). The credential passes through this call's arguments, so prefer begin_model_subscription_login. ${SECRET_RETENTION("credential")} The answer is metadata only.`,
  clients: ["web", "mac"],
});

const connectOperation = operation({
  id: "model_subscription.connect", tier: "trust",
  host: "asteroids",
  http: { method: "PUT", path: "/model-subscriptions/{provider}", query: NOT_NEW, invalid: "credential: string required" },
  scope: "write",
  effect: "change",
  input: putModelSubscriptionSchema,
  surfaces: {
    openapi: {
      summary: "Connect or replace a subscription credential (write-only) [write]",
      description: "anthropic: the sk-ant-oat… token from `claude setup-token`. openai: the contents of " +
            "~/.codex/auth.json from `codex login`. cursor: a Cursor API key, or the sign-in file " +
            "~/.config/cursor/auth.json from `cursor-agent login`. xai: the sign-in file ~/.grok/auth.json from " +
            "`grok login`. meta: the sign-in file ~/.config/muse/auth.json from `muse login`. Eligible agents can then run at $0 model usage; " +
            "with useForNewAgents (default on), new eligible Claude, ChatGPT, Grok and Muse agents use it automatically. " +
            "Cursor agents use it only when created or switched with modelBilling `account`. " +
            "ChatGPT connections default to their sign-in email when no custom label is supplied. Replacing a different connection with a ChatGPT account already connected here returns account_already_connected.",
      parameters: [providerParam, { name: "accountId", in: "query", schema: { type: "string" }, description: "Target an additional account; omitted targets the legacy provider account" }],
      body: { $ref: "#/components/schemas/PutModelSubscription" },
      responses: {
            "200": jsonResponse("OK", wrap("modelSubscription", "ModelSubscription")),
          },
    },
  },
  agent: true,
  teach: "Connect a plan, or replace one account's credential (PUT /model-subscriptions/{provider}). connect_model_subscription calls this when given an account_id.",
  clients: ["web", "mac"],
});

const updateOperation = operation({
  id: "model_subscription.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/model-subscriptions/{provider}", query: NOT_NEW, invalid: "invalid body" },
  scope: "write",
  effect: "change",
  input: patchModelSubscriptionSchema,
  surfaces: {
    mcp: { name: "update_model_subscription", title: "Rename a model plan or make it the default", input: { provider: PLAN_PROVIDER, account_id: PLAN_ACCOUNT, label: z.string().max(60).optional(), use_for_new_agents: z.boolean().optional() }, scope: "read", args: { account_id: "accountId", use_for_new_agents: "useForNewAgents" } },
    openapi: {
      summary: "Update useForNewAgents / label [write]",
      description: "useForNewAgents true pins the account as the default; unpinned, new agents use the plan that ends soonest. An empty label restores the account's email.",
      parameters: [providerParam, { name: "accountId", in: "query", schema: { type: "string" }, description: "Target an additional account; omitted targets the legacy provider account" }],
      body: { $ref: "#/components/schemas/PatchModelSubscription" },
      responses: {
            "200": jsonResponse("OK", wrap("modelSubscription", "ModelSubscription")),
          },
    },
  },
  agent: true,
  teach: "Change an account's name (an empty name restores its email), or pin it as the default for new tasks; without a pin new tasks use the plan that ends soonest (PATCH /model-subscriptions/{provider}).",
  clients: ["web", "mac"],
});

const removeOperation = operation({
  id: "model_subscription.remove", tier: "trust",
  host: "asteroids",
  http: { method: "DELETE", path: "/model-subscriptions/{provider}", query: NOT_NEW },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "remove_model_subscription", title: "Remove a model plan", input: { provider: PLAN_PROVIDER, account_id: PLAN_ACCOUNT }, idempotent: true, scope: "read", args: { account_id: "accountId" } },
    openapi: {
      summary: "Remove — the account is deleted and leaves every list; removing one already gone succeeds with removed: false. Its agents move to the provider's default connected account, else its oldest; with none left they pause until an account of the provider is next connected. They never move to credits on their own [write]",
      parameters: [providerParam, { name: "accountId", in: "query", schema: { type: "string" }, description: "Target an additional account; omitted targets the legacy provider account" }],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              properties: {
                removed: { type: "boolean", description: "false when the account was already gone" },
                affectedAgents: {
                  type: "array",
                  description: "Agents left paused because no other connected account of the provider exists",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      agentId: { type: ["string", "null"] },
                      name: { type: "string" },
                    },
                  },
                },
                movedAgents: {
                  type: "array",
                  description: "Agents moved to movedTo; each takes it at its next wake, so a running turn is not interrupted",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      agentId: { type: ["string", "null"] },
                      name: { type: "string" },
                    },
                  },
                },
                movedTo: {
                  type: ["object", "null"],
                  description: "The account the agents moved to; null when none moved. accountId null is the provider's original account",
                  properties: {
                    accountId: { type: ["string", "null"] },
                    label: { type: "string" },
                  },
                },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "Delete an account so it leaves every list (DELETE /model-subscriptions/{provider}). Already gone answers removed: false. Agents on it move to another connected account of the plan: movedAgents names them and movedTo says where. With none left they pause until one is connected: affectedAgents names them. switch_model_subscription_agents_to_credits first moves them to credits instead.",
  clients: ["web", "mac"],
});

const copyOperation = operation({
  id: "model_subscription.copy", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/model-subscriptions/{provider}/copy", invalid: "Provide a target workspace, valid account ids and a reason." },
  scope: "admin",
  effect: "create",
  input: z.object({ targetWorkspace: z.string().trim().min(1).max(100), sourceAccountId: accountId.optional(), targetAccountId: accountId.nullable().optional(), reason: z.string().trim().min(1).max(500) }).strict(),
  surfaces: {
    mcp: { name: "copy_model_subscription", title: "Copy a model plan to another workspace", input: { provider: PLAN_PROVIDER, target_workspace: z.string().trim().min(1).max(100), source_account_id: PLAN_ACCOUNT, target_account_id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).nullable().optional().describe("Account to replace in the target; null the original account, omit to add"), reason: z.string().trim().min(1).max(500) }, args: { target_workspace: "targetWorkspace", source_account_id: "sourceAccountId", target_account_id: "targetAccountId" } },
    openapi: {
      summary: "Copy a model account between a platform administrator's own workspaces [admin]",
      description: "Company platform operators only; ordinary workspace administrators are refused. The source is the request workspace. " +
            "Both workspaces must belong to the caller and cannot be partner workspaces. Credentials are decrypted and re-encrypted server-side, never returned. " +
            "Omit sourceAccountId for the legacy account. Omit targetAccountId to create or refresh a stable additional account; " +
            "set it to an existing id (or null for the existing legacy account) to replace that exact account. Retries do not create duplicates. " +
            "Implicit ChatGPT copies reuse the same native account already connected in the target; an explicit different target returns account_already_connected. " +
            "Preserves the source expiry and existing target defaults and session pointers. Does not add provider permissions or quota; copied OAuth refresh grants are not independent logins.",
      parameters: [providerParam],
      body: { type: "object", additionalProperties: false, required: ["targetWorkspace", "reason"], properties: {
            targetWorkspace: { type: "string", minLength: 1, maxLength: 100 },
            sourceAccountId: { type: "string" }, targetAccountId: { type: ["string", "null"] },
            reason: { type: "string", minLength: 1, maxLength: 500 },
          } },
      responses: { "200": jsonResponse("Copied, or already current", { type: "object", required: ["accountId", "provider", "targetWorkspace", "changed"], properties: {
            accountId: { type: ["string", "null"] }, provider: { type: "string" }, targetWorkspace: { type: "string" }, changed: { type: "boolean" },
          } })},
    },
  },
  agent: true,
  teach: "Copy an account's credential into another workspace you administer (POST /model-subscriptions/{provider}/copy). Requires an admin key.",
  clients: ["web"],
  clientsNote: "The plan page's Copy to workspace.",
});

const beginLoginOperation = operation({
  id: "model_subscription.login.begin", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/model-subscriptions/{provider}/logins", body: "optional", invalid: "accountId and label must be strings" },
  scope: "write",
  effect: "create",
  input: beginModelSubscriptionLoginSchema,
  surfaces: {
    mcp: { name: "begin_model_subscription_login", title: "Start a model plan sign-in", input: { provider: PLAN_PROVIDER, account_id: PLAN_ACCOUNT, label: z.string().max(60).optional().describe("Name for the account") }, scope: "read", args: { account_id: "accountId" } },
    openapi: {
      summary: "Start a browser sign-in to a model plan [write]",
      description: "The provider's own CLI signs in inside a short-lived sandbox; open the returned `url`, then poll " +
            "GET …/logins/{loginId} until `connected`. accountId `new` adds a separate account; omitted signs in " +
            "the legacy provider account. Five starts per member per 10 minutes.",
      parameters: [providerParam],
      body: { $ref: "#/components/schemas/BeginModelSubscriptionLogin" },
      responses: { "201": jsonResponse("Created", wrap("login", "ModelSubscriptionLogin"))},
    },
  },
  agent: true,
  teach: "Open a browser sign-in for a Claude, ChatGPT or other plan (POST /model-subscriptions/{provider}/logins). Returns a link for the person to open; no credential passes through you. Follow it with get_model_subscription_login. Pass account_id to reconnect that account.",
  clients: ["web", "mac"],
});

const pollLoginOperation = operation({
  id: "model_subscription.login.read",
  host: "asteroids",
  http: { method: "GET", path: "/model-subscriptions/{provider}/logins/{loginId}" },
  scope: "write",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_model_subscription_login", title: "Read a model plan sign-in", input: { provider: PLAN_PROVIDER, login_id: PLAN_LOGIN }, scope: "read", args: { login_id: "loginId" } },
    openapi: {
      summary: "Advance a browser sign-in; stores the subscription when it finishes [write]",
      parameters: [providerParam, loginIdParam],
      responses: { "200": jsonResponse("OK", wrap("login", "ModelSubscriptionLogin"))},
    },
  },
  agent: true,
  teach: "How a sign-in from begin_model_subscription_login stands (GET /model-subscriptions/{provider}/logins/{id}).",
  clients: ["web", "mac"],
});

const cancelLoginOperation = operation({
  id: "model_subscription.login.cancel",
  host: "asteroids",
  http: { method: "DELETE", path: "/model-subscriptions/{provider}/logins/{loginId}" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "cancel_model_subscription_login", title: "Cancel a model plan sign-in", input: { provider: PLAN_PROVIDER, login_id: PLAN_LOGIN }, idempotent: true, scope: "read", args: { login_id: "loginId" } },
    openapi: {
      summary: "Abandon a browser sign-in and free its sandbox [write]",
      parameters: [providerParam, loginIdParam],
      responses: { "204": { description: "Abandoned" }},
    },
  },
  agent: true,
  teach: "Abandon a sign-in from begin_model_subscription_login (DELETE /model-subscriptions/{provider}/logins/{id}).",
  clients: ["web", "mac"],
});

const codeOperation = operation({
  id: "model_subscription.login.code", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/model-subscriptions/{provider}/logins/{loginId}/code", invalid: "code is required" },
  scope: "write",
  effect: "change",
  input: modelSubscriptionLoginCodeSchema,
  surfaces: {
    mcp: { name: "submit_model_subscription_login_code", title: "Submit a model plan sign-in code", input: { provider: PLAN_PROVIDER, login_id: PLAN_LOGIN, code: z.string().min(1).max(1024) }, scope: "read", args: { login_id: "loginId" } },
    openapi: {
      summary: "Submit the code the provider's sign-in page shows [write]",
      parameters: [providerParam, loginIdParam],
      body: { $ref: "#/components/schemas/ModelSubscriptionLoginCode" },
      responses: { "204": { description: "Handed to the waiting CLI" }},
    },
  },
  agent: true,
  teach: `Hand over the code the provider's sign-in page showed the person (POST /model-subscriptions/{provider}/logins/{id}/code). ${SECRET_RETENTION("code")}`,
  clients: ["web", "mac"],
});

const usageOperation = operation({
  id: "model_subscription.usage",
  host: "asteroids",
  http: { method: "GET", path: "/model-subscriptions/{provider}/usage", query: { ...ACCOUNT_QUERY, revision: z.string().max(200).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_model_subscription_usage", title: "Read a model plan's usage left", input: { provider: PLAN_PROVIDER, account_id: PLAN_ACCOUNT }, args: { account_id: "accountId" } },
    openapi: {
      summary: "Plan allowance left on a connected account [read]",
      description: "Optional `revision` is the account's credential revision as the caller last saw it: a credential replaced since answers 409 `account_changed`, so an app does not show one login's usage under another. Without it the current credential is read.",
      parameters: [providerParam, subscriptionAccountQuery],
      responses: { "200": jsonResponse("OK", wrap("usage", "ModelSubscriptionUsage"))},
    },
  },
  agent: true,
  teach: "The allowance left on a connected account, read from the provider (GET /model-subscriptions/{provider}/usage).",
  clients: ["web", "mac"],
});

const switchOperation = operation({
  id: "model_subscription.switch_to_credits", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/model-subscriptions/{provider}/switch-to-credits", body: "ignored", query: ACCOUNT_QUERY },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "switch_model_subscription_agents_to_credits", title: "Move a model plan's agents to credits", input: { provider: PLAN_PROVIDER, account_id: PLAN_ACCOUNT }, scope: "read", args: { account_id: "accountId" }, noBody: true },
    openapi: {
      summary: "Move the agents on a subscription account onto platform credits [write]",
      description: "Run before disconnecting an account so its agents keep working. Restarts their running sessions.",
      parameters: [providerParam, subscriptionAccountQuery],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              properties: {
                switched: { type: "integer" },
                restartFailures: { type: "array", items: { type: "string" }, description: "Agents switched to credits whose running session could not be restarted" },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "Move every agent billed to this account onto AgentSky credits and restart them; the account stays connected (POST /model-subscriptions/{provider}/switch-to-credits). Do this before remove_model_subscription to keep them running.",
  clients: ["web", "mac"],
});

export const modelSubscriptions = { list: listOperation, add: addOperation, connect: connectOperation, update: updateOperation, remove: removeOperation, copy: copyOperation, beginLogin: beginLoginOperation, pollLogin: pollLoginOperation, cancelLogin: cancelLoginOperation, submitCode: codeOperation, usage: usageOperation, switchToCredits: switchOperation };

export const MODEL_SUBSCRIPTION_OPERATIONS: AnyOperation[] = [listOperation, addOperation, connectOperation, updateOperation, removeOperation, copyOperation, beginLoginOperation, pollLoginOperation, cancelLoginOperation, codeOperation, usageOperation, switchOperation];

export const MODEL_SUBSCRIPTIONS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/model-subscriptions",
  operations: MODEL_SUBSCRIPTION_OPERATIONS,
  exceptions: [],
});

// Sky: the one fixed manager per person per workspace.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;
const FILE = z.string().max(100_000);
const NOT_A_PERSON = "A workspace key has no person and answers 403 person_required.";
const CAP = z.number().int().min(0).max(100_000);

const rulesAnswer = { type: "object", required: ["rules"], properties: { rules: { type: "array", items: { $ref: "#/components/schemas/SkyRule" } } } };

const ok = (schema: object) => ({ description: "OK", content: { "application/json": { schema } } });

const skyAnswer = { type: "object", required: ["sky"], properties: { sky: { $ref: "#/components/schemas/Sky" } } };

const profileAnswer = { type: "object", required: ["profile"], properties: { profile: { $ref: "#/components/schemas/SkyProfile" } } };



const readOperation = operation({
  id: "sky.read",
  host: "asteroids",
  http: { method: "GET", path: "/sky" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_sky", title: "Read your Sky", input: { }, request: (a: Args): ToolRequest => ({ method: "GET", path: "/sky", workspace: a.workspace }) },
    sky: "manager show",
    openapi: {
      summary: "Your Sky: its session, model, billing, open matters and the workspace's background spend [read]",
      description: `Every member has one; a member who has none yet gets it made, idle with no pod until the first message. ${NOT_A_PERSON}`,
      tags: ["sky"],
      responses: { "200": ok(skyAnswer)},
    },
  },
  agent: true,
  teach: "Your Sky in this workspace: its session, model, billing, how many matters it is watching, and spend: what Sky's background work cost the workspace today and this month against its day cap (GET /sky).",
  clients: ["web", "mac"],
});

const openOperation = operation({
  id: "sky.open",
  host: "asteroids",
  http: { method: "POST", path: "/sky", body: "optional", invalid: "invalid body", bareIssue: true },
  scope: "write",
  effect: "create",
  input: z.object({ channel: z.string().trim().min(1).max(40).optional() }).strict(),
  surfaces: {
    mcp: { name: "open_sky", title: "Open your Sky", input: { channel: z.string().min(1).max(40).optional() }, idempotent: true, scope: "read", request: (a: Args): ToolRequest => ({ method: "POST", path: "/sky", workspace: a.workspace, body: a.channel ? { channel: a.channel } : {} }) },
    sky: "manager open",
    openapi: {
      summary: "Open your Sky without sending anything [write]",
      description: `Makes the home on first use and answers it; repeats answer the same home. Naming a channel answers 409 channel_not_routed where that chat does not route to Sky. ${NOT_A_PERSON}`,
      tags: ["sky"],
      body: { type: "object", properties: { channel: { type: "string", description: "A chat platform such as lark" } } },
      responses: { "200": ok(skyAnswer)},
    },
  },
  agent: true,
  teach: "Open your Sky without sending anything, making it on first use (POST /sky), as opening Sky in the app does; repeats answer the same Sky. Optional channel names a chat platform such as lark (409 channel_not_routed when that chat does not route to Sky). To say something, ask_sky.",
  clients: ["web", "mac"],
});

const updateOperation = operation({
  id: "sky.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/sky", body: "optional", invalid: "invalid body", bareIssue: true },
  scope: "write",
  effect: "change",
  input: z.object({ model: z.string().trim().min(1).max(120).nullable().optional(), daily_cap_cents: CAP.nullable().optional() }).strict()
    .refine((body) => body.model !== undefined || body.daily_cap_cents !== undefined, "Expected model or daily_cap_cents"),
  surfaces: {
    mcp: { name: "update_sky", title: "Change your Sky's model, or the workspace's background day cap", input: { model: z.string().trim().min(1).max(120).nullable().optional(), daily_cap_cents: CAP.nullable().optional().describe("Workspace owners and admins: the day cap in cents on what Sky's background work may cost the workspace; null goes back to the default") }, scope: "read", request: (a: Args): ToolRequest => ({ method: "PATCH", path: "/sky", workspace: a.workspace, body: { model: a.model, daily_cap_cents: a.daily_cap_cents } }) },
    sky: "manager model",
    openapi: {
      summary: "Change Sky's model or the workspace's background day cap [write]",
      description: `Sky stays in the same conversation. A null model goes back to following your plans. 422 model_unavailable for a model Sky cannot run on. daily_cap_cents caps what Sky's background work (digests, progress, its own turns) may cost the workspace each day; only a workspace owner or admin sets it (403 admin_required), and null goes back to the default of 500. ${NOT_A_PERSON}`,
      tags: ["sky"],
      body: { type: "object", properties: { model: { type: ["string", "null"] }, daily_cap_cents: { type: ["integer", "null"], minimum: 0, maximum: 100_000 } } },
      responses: { "200": ok(skyAnswer)},
    },
  },
  agent: true,
  teach: "Choose the model Sky runs on, or null to follow your plans (PATCH /sky). Sky stays in the same conversation. A workspace owner or admin also sets daily_cap_cents, the day cap on what Sky's background work may cost the workspace (null: the default, 500).",
  clients: ["web", "mac"],
});

const askOperation = operation({
  id: "sky.ask",
  host: "asteroids",
  http: { method: "POST", path: "/sky/messages", invalid: "Expected {\"text\":\"…\"}" },
  scope: "write",
  effect: "create",
  input: z.object({ text: z.string().trim().min(1).max(100_000) }).strict(),
  surfaces: {
    mcp: { name: "ask_sky", title: "Message your Sky", input: { text: z.string().trim().min(1).max(100_000), idempotency_key: z.string().min(1).max(200).optional().describe("A retry with the same key sends the message once.") }, scope: "read", request: (a: Args): ToolRequest => ({ method: "POST", path: "/sky/messages", workspace: a.workspace, body: { text: a.text }, idempotencyKey: a.idempotency_key }) },
    sky: "manager ask",
    openapi: {
      summary: "Send your Sky a message [write]",
      description: `Makes the home first if needed. An Idempotency-Key makes a retry send it once. The answer arrives in Sky's session. ${NOT_A_PERSON}`,
      tags: ["sky"],
      parameters: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 200 } }],
      body: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 100_000 } } },
      responses: { "202": { description: "Delivered", content: { "application/json": { schema: { type: "object", required: ["session_id", "message_id"], properties: { session_id: { type: "string" }, message_id: { type: ["string", "null"] } } } } } }},
    },
  },
  agent: true,
  teach: "Send your Sky a message, making it first if needed (POST /sky/messages). Sky answers simple questions and arranges everything else; its answer arrives in the session this returns. Use read_session on that session for the reply.",
  clients: ["web", "mac"],
});

const followUpsOperation = operation({
  id: "sky.follow_up.list",
  host: "asteroids",
  http: { method: "GET", path: "/sky/follow-ups" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_sky_follow_ups", title: "List what your Sky is watching", input: { }, request: (a: Args): ToolRequest => ({ method: "GET", path: "/sky/follow-ups", workspace: a.workspace }) },
    sky: "manager watching",
    openapi: {
      summary: "Every open matter your Sky is watching [read]",
      description: `Each with who holds the next move and when Sky looks next. ${NOT_A_PERSON}`,
      tags: ["sky"],
      responses: { "200": ok({ type: "object", required: ["follow_ups"], properties: { follow_ups: { type: "array", items: { $ref: "#/components/schemas/SkyFollowUp" } } } })},
    },
  },
  agent: true,
  teach: "Every open matter, who holds the next move and when Sky looks next (GET /sky/follow-ups).",
  clients: ["web", "mac"],
});

const closeFollowUpOperation = operation({
  id: "sky.follow_up.close",
  host: "asteroids",
  http: { method: "DELETE", path: "/sky/follow-ups/{task}", query: { reason: z.string().optional() } },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "close_sky_follow_up", title: "Stop following a matter", input: { task_id: id("The task id from list_sky_follow_ups"), reason: z.string().max(500).optional() }, scope: "read", request: (a: Args): ToolRequest => ({ method: "DELETE", path: `/sky/follow-ups/${seg(a.task_id)}`, workspace: a.workspace, query: a.reason ? { reason: a.reason } : undefined }) },
    sky: "manager stop",
    openapi: {
      summary: "Stop following a matter [write]",
      description: `Closes it for good; it does not come back. reason records why, such as "already handled". ${NOT_A_PERSON}`,
      tags: ["sky"],
      parameters: [{ name: "task", in: "path", required: true, schema: { type: "string" } }, { name: "reason", in: "query", required: false, schema: { type: "string", maxLength: 500 } }],
      responses: { "204": { description: "Stopped" }},
    },
  },
  agent: true,
  teach: 'Closes a matter for good (DELETE /sky/follow-ups/{task}). reason records why, such as "already handled".',
  clients: ["web", "mac"],
});

const rulesOperation = operation({
  id: "sky.rule.list",
  host: "asteroids",
  http: { method: "GET", path: "/sky/rules" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_sky_rules", title: "Read your rules for your agents", input: { }, request: (a: Args): ToolRequest => ({ method: "GET", path: "/sky/rules", workspace: a.workspace }) },
    sky: "manager rules",
    openapi: {
      summary: "Your rules for every agent of yours [read]",
      description: `Each answers enforcement: enforced (the platform stops it) or guidance (Sky carries it). 404 no_home before the first message. ${NOT_A_PERSON}`,
      tags: ["sky"],
      responses: { "200": ok(rulesAnswer)},
    },
  },
  agent: true,
  teach: "Your rules, each marked enforced or guidance (GET /sky/rules).",
  clients: ["web", "mac"],
});

const setRulesOperation = operation({
  id: "sky.rule.set",
  host: "asteroids",
  http: { method: "PUT", path: "/sky/rules" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "set_sky_rules", title: "Set your rules for your agents", input: { rules: z.array(z.object({ effect: z.enum(["allow", "ask", "deny"]), capability_id: z.string().optional(), connector_app: z.string().optional(), writes_only: z.boolean().optional(), spend_over_cents: z.number().int().positive().optional(), text: z.string().optional() })).max(100) }, scope: "read", request: (a: Args): ToolRequest => ({ method: "PUT", path: "/sky/rules", workspace: a.workspace, body: { rules: a.rules } }) },
    sky: "manager rules-set",
    openapi: {
      summary: "Replace your rules [write]",
      description: `The whole ordered list. Each rule names one of capability_id, connector_app or text. A rule tightens and never loosens a workspace rule. ${NOT_A_PERSON}`,
      tags: ["sky"],
      body: { type: "object", required: ["rules"], properties: { rules: { type: "array", items: { $ref: "#/components/schemas/SkyRule" } } } },
      responses: { "200": ok(rulesAnswer)},
    },
  },
  agent: true,
  teach: "Replace the whole ordered list (PUT /sky/rules). Each rule has an effect and one of capability_id, connector_app (writes_only leaves reading it alone), spend_over_cents or text. Show the person the rule before saving it.",
  clients: ["web", "mac"],
});

const profileOperation = operation({
  id: "sky.profile.read",
  host: "asteroids",
  http: { method: "GET", path: "/sky/profile" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_sky_profile", title: "Read what Sky knows about you", input: { }, request: (a: Args): ToolRequest => ({ method: "GET", path: "/sky/profile", workspace: a.workspace }) },
    sky: "manager profile",
    openapi: {
      summary: "What Sky knows about you [read]",
      description: `The files beside Sky's ledger. A file Sky has not written yet is an empty string. ${NOT_A_PERSON}`,
      tags: ["sky"],
      responses: { "200": ok(profileAnswer)},
    },
  },
  agent: true,
  teach: "Sky's files about you: profile, what you want to hear unasked (attention) and how you work with it (style) (GET /sky/profile).",
  clients: ["web", "mac"],
});

const setProfileOperation = operation({
  id: "sky.profile.set",
  host: "asteroids",
  http: { method: "PUT", path: "/sky/profile", invalid: "Expected any of profile, attention and style, as text" },
  scope: "write",
  effect: "change",
  input: z.object({ profile: FILE.optional(), attention: FILE.optional(), style: FILE.optional() }).strict(),
  surfaces: {
    mcp: { name: "set_sky_profile", title: "Edit what Sky knows about you", input: { profile: z.string().max(100_000).optional(), attention: z.string().max(100_000).optional(), style: z.string().max(100_000).optional() }, scope: "read", request: (a: Args): ToolRequest => ({ method: "PUT", path: "/sky/profile", workspace: a.workspace, body: { profile: a.profile, attention: a.attention, style: a.style } }) },
    sky: "manager profile-set",
    openapi: {
      summary: "Edit what Sky knows about you [write]",
      description: `Replaces the files named and leaves the rest. ${NOT_A_PERSON}`,
      tags: ["sky"],
      body: { type: "object", properties: { profile: { type: "string" }, attention: { type: "string" }, style: { type: "string" } } },
      responses: { "200": ok(profileAnswer)},
    },
  },
  agent: true,
  teach: "Replace any of Sky's files about you; the ones left out stay (PUT /sky/profile).",
  clients: ["web", "mac"],
});

const progressAnswer = {
  type: "object",
  required: ["threads", "next_cursor"],
  properties: {
    threads: {
      type: "array",
      items: {
        type: "object",
        required: ["task_id", "title", "sentence", "stage", "needs_you", "owner", "updated_at", "facts_hash", "fallback", "link"],
        properties: {
          task_id: { type: "string" },
          title: { type: "string", description: "The outcome in a few words" },
          sentence: { type: "string", description: "One sentence of progress, written from the thread's facts; never generated when it is read" },
          stage: { type: "string", enum: ["assigned", "in_progress", "delivered", "landed"] },
          needs_you: { type: "boolean" },
          owner: { type: ["object", "null"], properties: { user_id: { type: "string" }, name: { type: ["string", "null"] } } },
          updated_at: { type: "string", format: "date-time" },
          facts_hash: { type: "string", description: "Changes whenever a fact the sentence rests on changes" },
          fallback: { type: "boolean", description: "The sentence is the factual one, not a phrased one" },
          link: { type: "string" },
        },
      },
    },
    next_cursor: { type: ["string", "null"] },
  },
};

const progressOperation = operation({
  id: "sky.progress.read",
  host: "asteroids",
  http: {
    method: "GET",
    path: "/sky/progress",
    query: { scope: z.string().optional(), needs_you: z.string().optional(), cursor: z.string().optional(), limit: z.string().optional() },
  },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: {
      name: "get_sky_progress",
      title: "What is every thread doing?",
      input: {
        scope: z.enum(["mine", "workspace"]).optional().describe("mine (default): your own threads; workspace: every thread of the workspace you can open"),
        needs_you: z.boolean().optional().describe("true: only threads waiting on a person; false: only the others"),
        cursor: z.string().optional().describe("next_cursor of the previous page"),
        limit: z.number().int().min(1).max(200).optional().describe("Threads per page (default 50)"),
      },
      request: (a: Args): ToolRequest => ({ method: "GET", path: "/sky/progress", workspace: a.workspace, query: { scope: a.scope, needs_you: a.needs_you === undefined ? undefined : String(a.needs_you), cursor: a.cursor, limit: a.limit } }),
    },
    sky: "manager progress",
    openapi: {
      summary: "What every thread is doing: one sentence each [read]",
      description: "One sentence per thread (a root task), cached by a hash of its facts and never generated when it is read: a thread without a current cached sentence answers its factual one (fallback: true). scope=mine (default) is your own threads; scope=workspace every thread of the workspace you can open. A workspace key reads only scope=workspace, answered from workspace-visible threads, and gets 403 person_required for scope=mine. Newest activity first.",
      tags: ["sky"],
      parameters: [
        { name: "scope", in: "query", required: false, schema: { type: "string", enum: ["mine", "workspace"], default: "mine" } },
        { name: "needs_you", in: "query", required: false, schema: { type: "string", enum: ["true", "false"] } },
        { name: "cursor", in: "query", required: false, schema: { type: "string" } },
        { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } },
      ],
      responses: { "200": ok(progressAnswer) },
    },
  },
  agent: true,
  teach: "What is every thread doing? One sentence each, with its stage and whether it needs the person (GET /sky/progress). scope=mine (default) or workspace; needs_you=true for only what waits on a person. Answering \"where are we?\" starts here.",
  clients: [],
});

export const sky = { read: readOperation, progress: progressOperation, open: openOperation, update: updateOperation, ask: askOperation, followUps: followUpsOperation, closeFollowUp: closeFollowUpOperation, rules: rulesOperation, setRules: setRulesOperation, profile: profileOperation, setProfile: setProfileOperation };

export const SKY_OPERATIONS: AnyOperation[] = [readOperation, progressOperation, openOperation, updateOperation, askOperation, followUpsOperation, closeFollowUpOperation, rulesOperation, setRulesOperation, profileOperation, setProfileOperation];

export const SKY_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/sky",
  operations: SKY_OPERATIONS,
  exceptions: [
    { method: "POST", path: "/sky/tracking/{board}/items/{item}/move", reason: "Recorded on the tracking group too: this prefix also covers that one route, which stays people-only." },
  ],
});

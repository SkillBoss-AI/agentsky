// Digests: reading your own, and who pays for them and turns them off.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const CAP = z.number().int().min(0).max(100_000);
const ok = (schema: object) => ({ description: "OK", content: { "application/json": { schema } } });

const settingsAnswer = {
  type: "object",
  required: ["settings"],
  properties: {
    settings: {
      type: "object",
      required: ["workspace", "enabled", "daily_cap_cents", "workspace_daily_cap_cents", "today_cents", "capped"],
      properties: {
        workspace: { type: "string" },
        enabled: { type: "boolean", description: "Off stops new digests this workspace pays for; written ones stay" },
        daily_cap_cents: { type: ["integer", "null"], description: "The digests' own day cap; null leaves only the workspace's background cap" },
        workspace_daily_cap_cents: { type: "integer", description: "The workspace's day cap for all background work" },
        today_cents: { type: "integer", description: "What digests cost the workspace today" },
        capped: { type: "boolean", description: "A cap is reached: windows stay unsummarized until the next day" },
      },
    },
  },
};

const mineAnswer = {
  type: "object",
  required: ["digests"],
  properties: {
    digests: {
      type: "object",
      required: ["workspace", "scope", "enabled", "workspace_enabled"],
      properties: {
        workspace: { type: "string" },
        scope: { type: "string", enum: ["personal", "workspace"], description: "personal in your one-member workspace, where your personal digest is paid" },
        enabled: { type: "boolean", description: "Your own switch here" },
        workspace_enabled: { type: "boolean", description: "The workspace's switch; off stops everyone's digests here" },
      },
    },
  },
};

const digestItem = {
  type: "object",
  properties: {
    id: { type: "string" }, period: { type: "string", enum: ["day", "hour"] },
    scope: { type: "string", enum: ["personal", "workspace"], description: "personal: your private log and your one-member workspace; workspace: one team workspace's events you acted in or whose session you own" },
    payer_workspace: { type: "string", description: "The slug of the workspace that pays for this digest" },
    window: { type: "object", properties: { key: { type: "string" }, from: { type: "string", format: "date-time" }, to: { type: "string", format: "date-time" }, time_zone: { type: "string" } } },
    title: { type: "string" }, summary: { type: ["string", "null"] },
    activities: { type: "array", items: { type: "object", properties: { title: { type: "string" }, where: { type: "string" }, what: { type: "string" }, decisions: { type: "array", items: { type: "string" } }, outputs: { type: "array", items: { type: "string" } }, event_ids: { type: "array", items: { type: "string" } }, raw: { type: "object" } } } },
    outputs: { type: "array", items: { type: "object" } }, tasks: { type: "array", items: { type: "object" } }, sources: { type: "array", items: { type: "object" } }, stats: { type: "object" },
  },
};

const listOperation = operation({
  id: "digest.list",
  host: "asteroids",
  http: {
    method: "GET",
    path: "/digests",
    query: {
      period: z.string().optional(),
      scope: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.string().regex(/^\d+$/, "limit must be a whole number").optional(),
    },
  },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "events digest",
    openapi: {
      operationId: "listWorkDigests",
      summary: "Short summaries of your own recorded work, per local day or hour [read]",
      description: "A digest is the short memory an agent reads before searching the raw log: what you worked on, where (app, repository, site, conversation), decisions, outputs (pull requests, commits, files, messages, meetings) and the tasks involved, for one hour or one local day. Newest window first; only the latest revision of each window and payer (a window is rewritten when late uploads change its records). Every activity cites event_ids that GET /events/{id} opens, and each raw query lists the window's original records through GET /events. Your private log only; the raw records are never shortened or removed.",
      tags: ["Events"],
      parameters: [
        { name: "period", in: "query", schema: { type: "string", enum: ["day", "hour"], default: "day" } },
        { name: "scope", in: "query", schema: { type: "string", enum: ["personal", "workspace"] }, description: "personal: your personal digests (and ones written before digests were split by payer); workspace: the ones each team workspace pays for. Default: both" },
        { name: "from", in: "query", schema: { type: "string", format: "date-time" }, description: "Inclusive earliest window start" },
        { name: "to", in: "query", schema: { type: "string", format: "date-time" }, description: "Exclusive" },
        { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 }, description: "Windows to return (default 7 days or 24 hours)" },
      ],
      responses: {
        "200": ok({ type: "object", properties: { data: { type: "array", items: digestItem }, how_to_read: { type: "string" } } }),
        "400": { description: "Invalid filter or time" },
        "401": { description: "Authentication required" },
        "404": { description: "Not your own key, or the work graph is off for this workspace" },
        "503": { description: "The work graph is not migrated yet" },
      },
    },
  },
  agent: true,
  teach: "Short summaries of your own recorded work, one per hour or local day and payer, newest first (GET /digests). Agents read them with read_work_digest.",
  clients: [],
});

const readSettingsOperation = operation({
  id: "digest.settings.read",
  host: "asteroids",
  http: { method: "GET", path: "/digests/settings" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_digest_settings", title: "Read the workspace's digest settings", input: {}, request: (a: Args): ToolRequest => ({ method: "GET", path: "/digests/settings", workspace: a.workspace }) },
    sky: "events digest-settings",
    openapi: {
      summary: "The workspace's digest switch, the digests' day cap and today's digest spend [read]",
      description: "The workspace pays for its members' digests, under its background day cap and the digests' own cap.",
      tags: ["Events"],
      responses: { "200": ok(settingsAnswer) },
    },
  },
  agent: true,
  teach: "Whether this workspace's work digests run, their own day cap in cents, the workspace's background day cap and what digests cost it today (GET /digests/settings).",
  clients: [],
});

const updateSettingsOperation = operation({
  id: "digest.settings.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/digests/settings", invalid: "Expected {\"enabled\"?: boolean, \"daily_cap_cents\"?: integer | null}" },
  scope: "write",
  effect: "change",
  input: z.object({ enabled: z.boolean().optional(), daily_cap_cents: CAP.nullable().optional() }).strict(),
  surfaces: {
    mcp: { name: "set_digest_settings", title: "Turn the workspace's digests on or off, or cap them", input: { enabled: z.boolean().optional(), daily_cap_cents: CAP.nullable().optional().describe("The digests' own day cap in cents; null removes it") }, request: (a: Args): ToolRequest => ({ method: "PATCH", path: "/digests/settings", workspace: a.workspace, body: { enabled: a.enabled, daily_cap_cents: a.daily_cap_cents } }) },
    sky: "events digest-settings",
    openapi: {
      summary: "Turn the workspace's digests on or off, or set their day cap [write]",
      description: "Workspace owners and admins only: anyone else answers 403 admin_required, and a workspace key 403 person_required. null removes the digests' own cap.",
      tags: ["Events"],
      responses: { "200": ok(settingsAnswer) },
    },
  },
  agent: true,
  teach: "Turn this workspace's digests on or off, or set their own day cap in cents (null removes it) (PATCH /digests/settings). Owners and admins only.",
  clients: [],
});

const readMineOperation = operation({
  id: "digest.mine.read",
  host: "asteroids",
  http: { method: "GET", path: "/digests/me" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_my_digests", title: "Read whether your own digests run here", input: {}, request: (a: Args): ToolRequest => ({ method: "GET", path: "/digests/me", workspace: a.workspace }) },
    sky: "events digests",
    openapi: {
      summary: "Whether your own digests run in this workspace [read]",
      description: "In your one-member workspace this is your personal digest. A workspace key has no person and answers 403 person_required.",
      tags: ["Events"],
      responses: { "200": ok(mineAnswer) },
    },
  },
  agent: true,
  teach: "Whether your own work digests run in this workspace, and whether the workspace has them on (GET /digests/me).",
  clients: [],
});

const updateMineOperation = operation({
  id: "digest.mine.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/digests/me", invalid: "Expected {\"enabled\": boolean}" },
  scope: "write",
  effect: "change",
  input: z.object({ enabled: z.boolean() }).strict(),
  surfaces: {
    mcp: { name: "set_my_digests", title: "Turn your own digests on or off here", input: { enabled: z.boolean() }, request: (a: Args): ToolRequest => ({ method: "PATCH", path: "/digests/me", workspace: a.workspace, body: { enabled: a.enabled } }) },
    sky: "events digests",
    openapi: {
      summary: "Turn your own digests on or off in this workspace [write]",
      description: "Only your own: it holds whatever the workspace says. Off in your one-member workspace stops your personal digest. Written digests stay. A workspace key has no person and answers 403 person_required.",
      tags: ["Events"],
      responses: { "200": ok(mineAnswer) },
    },
  },
  agent: true,
  teach: "Turn your own work digests in this workspace on or off; in your one-member workspace this is your personal digest (PATCH /digests/me).",
  clients: [],
});

export const digests = { list: listOperation, readSettings: readSettingsOperation, updateSettings: updateSettingsOperation, readMine: readMineOperation, updateMine: updateMineOperation };

export const DIGEST_OPERATIONS: AnyOperation[] = [listOperation, readSettingsOperation, updateSettingsOperation, readMineOperation, updateMineOperation];

export const DIGESTS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/digests",
  operations: DIGEST_OPERATIONS,
  exceptions: [],
});

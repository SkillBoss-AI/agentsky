// Workspaces (universes in the API's own words), outside the wallet: who is in one, what it can use and its own keys.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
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



const listOperation = operation({
  id: "universe.list",
  host: "asteroids",
  http: { method: "GET", path: "/universes", query: { include: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "universe list",
    openapi: {
      summary: "List universes [read]",
      description: "With include=connections, each universe also carries sharing, connections[] and, while sharing is on, can_connect: " +
            "what GET /universes/{slug}/connections answers for it, for every workspace in one call.",
      parameters: [{ name: "include", in: "query", required: false, schema: { type: "string", enum: ["connections"] }, description: "connections: add each workspace's shared connections" }],
      responses: { "200": jsonResponse("OK", list("universes", "Universe"))},
    },
  },
  agent: true,
  teach: "The workspaces the caller belongs to (GET /universes).",
  clients: ["web", "mac"],
});

const createOperation = operation({
  id: "universe.create",
  host: "asteroids",
  http: { method: "POST", path: "/universes" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "create_workspace", title: "Create a workspace", input: {
      name: z.string().trim().min(1).max(200).describe("Display name"),
      slug: z.string().trim().min(1).max(200).optional().describe("URL slug; generated from the name when omitted"),
    }, scope: "read", noWorkspace: true },
    sky: "universe create",
    openapi: {
      summary: "Create a universe [write, personal tokens only]",
      description: "Any credential of the person may create one, whichever workspace the request selects with X-Universe. " +
            "A key limited to one team workspace (a workspace-scoped token, a workspace key or an app credential) is 403 forbidden.",
      body: { $ref: "#/components/schemas/CreateUniverse" },
      responses: { "201": jsonResponse("Created", wrap("universe", "Universe"))},
    },
  },
  agent: true,
  teach: "Create a workspace (POST /universes). Personal keys only; a key bound to one workspace is refused. list_workspaces shows the new slug.",
  clients: ["web", "mac"],
});

const readOperation = operation({
  id: "universe.read",
  host: "asteroids",
  http: { method: "GET", path: "/universes/{slug}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Universe detail [read]",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      responses: { "200": jsonResponse("OK", wrap("universe", "Universe"))},
    },
  },
  agent: true,
  teach: "One workspace (GET /universes/{slug}).",
  clients: ["web", "mac"],
});

const updateOperation = operation({
  id: "universe.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/universes/{slug}" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "rename_workspace", title: "Rename a workspace", input: { workspace: id("Workspace slug"), name: z.string().trim().min(1).max(100) }, scope: "read", noWorkspace: true, args: { workspace: "slug" } },
    openapi: {
      summary: "Rename a workspace or enable Google Limited Use [write, owner]",
      description: "Owner only. Pass a name to rename as Settings › General does; the slug stays unchanged. Alternatively pass google_limited_use: true to permanently enable Google-data processor and export restrictions for this workspace; false is refused. A credential locked to another workspace is 403 universe_mismatch; a member who is not the owner is 403 forbidden.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      body: { oneOf: [{ type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string", minLength: 1, maxLength: 100 } } }, { type: "object", required: ["google_limited_use"], additionalProperties: false, properties: { google_limited_use: { type: "boolean", enum: [true] } } }] },
      responses: { "200": jsonResponse("OK", { type: "object", properties: { universe: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" }, isPersonal: { type: "boolean" } } } } })},
    },
  },
  agent: true,
  teach: "Rename a workspace you own, as Settings › General does (PATCH /universes/{slug}). The slug stays.",
  clients: ["web", "mac"],
});

const deleteOperation = operation({
  id: "universe.delete", tier: "trust", permission: "deny",
  host: "asteroids",
  http: { method: "DELETE", path: "/universes/{slug}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Permanently delete a workspace and everything in it [write, owner]",
      description: "Owner only, with a personal ast_ API key (a workspace key, a workspace-scoped token or an app credential is 403). Everyone else loses access at once; every session is stopped and its pod destroyed; agent fees held on its tasks are settled; the purchased credit in its wallet goes to the owner; apps the workspace connected are disconnected; then its sessions and transcripts, agents, artifacts, task files, files, memory, routines, channels, webhooks, keys, vaults, skills, environments, traces, members and invitations are removed. Money records (ledger, bills, receipts) are kept. A default workspace cannot be deleted (409 default_workspace), nor one with an agent live in the catalog (409 live_listing), a public environment (409 public_environment) or a published product (409 published_product). 503 pod_teardown_failed when a pod would not stop: nothing else was removed, and repeating the call finishes the delete. Read GET /universes/{slug}/deletion first to show what will go.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["deleted"],
              properties: {
                deleted: { type: "object", required: ["slug", "sessions_stopped", "wallet_returned_micros", "session_ids"], properties: { slug: { type: "string" }, sessions_stopped: { type: "integer", description: "Pods that were running and were destroyed" }, wallet_returned_micros: { type: "integer", description: "Purchased credit moved from the workspace wallet to the owner, in USD micros" }, session_ids: { type: "array", items: { type: "string" }, description: "Every session the workspace held, all now deleted" } } },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "Delete a workspace (DELETE /universes/{slug}).",
  clients: ["web", "mac"],
});

const deletionPreviewOperation = operation({
  id: "universe.deletion_preview",
  host: "asteroids",
  http: { method: "GET", path: "/universes/{slug}/deletion" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "What deleting the workspace would remove, and whether it can be deleted [read, owner]",
      description: "When new deletions are temporarily unavailable, can_delete is false with a not_enabled blocker. An existing exact deletion request remains recoverable; other workspace blockers still apply.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["workspace", "can_delete", "blockers", "removes", "wallet"],
              properties: {
                workspace: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" }, created_at: { type: "string", format: "date-time" } } },
                can_delete: { type: "boolean" },
                blockers: { type: "array", items: { type: "object", properties: { code: { type: "string", enum: ["default_workspace", "live_listing", "public_environment", "published_product", "not_enabled"] }, message: { type: "string" } } } },
                removes: { type: "object", description: "Counts by kind: sessions, running_sessions, agents, artifacts, files, memory_stores, routines, channels, webhooks, api_keys, vaults, skills, environments, connections, traces, members (besides the owner), invites (pending)", additionalProperties: { type: "integer" } },
                wallet: { type: "object", nullable: true, description: "Present when the workspace wallet holds purchased credit", properties: { balance_micros: { type: "integer" }, returns_to: { type: "string", nullable: true } } },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "What deleting a workspace would remove, and what blocks it (GET /universes/{slug}/deletion).",
  clients: ["web", "mac"],
});

/** A workspace role. The owner is the universe's owner; admins manage invitations; members use the workspace. */
export type WorkspaceMemberRole = "owner" | "admin" | "member";

/** Who may change a workspace's membership: the one rule the member routes enforce and every client draws its
 *  controls from (`can` on the members list), so web, Mac, `/v1`, MCP and `sky` cannot disagree. `remove` is
 *  removing someone else; the owner is never removed and never leaves, because a workspace always has its owner. */
export const WORKSPACE_MEMBER_RULES = {
  invite: ["owner", "admin"],
  invite_admin: ["owner"],
  revoke_invite: ["owner", "admin"],
  set_role: ["owner"],
  remove: ["owner"],
  leave: ["admin", "member"],
} as const satisfies Record<string, readonly WorkspaceMemberRole[]>;

export type WorkspaceMemberAction = keyof typeof WORKSPACE_MEMBER_RULES;

/** Whether a person holding this role may take the action. No role (not a member) may take none. */
export function workspaceMemberMay(role: WorkspaceMemberRole | null | undefined, action: WorkspaceMemberAction): boolean {
  return Boolean(role) && (WORKSPACE_MEMBER_RULES[action] as readonly string[]).includes(role!);
}

/** Every action this role may take, as the members list answers it in `can`. */
export function workspaceMemberActions(role: WorkspaceMemberRole | null | undefined): Record<WorkspaceMemberAction, boolean> {
  return Object.fromEntries((Object.keys(WORKSPACE_MEMBER_RULES) as WorkspaceMemberAction[]).map((action) => [action, workspaceMemberMay(role, action)])) as Record<WorkspaceMemberAction, boolean>;
}

/**
 * What a workspace role may do in the workspace beyond its membership, by default: the one table every such check
 * reads, so a route, a tool and a screen cannot disagree. The workspace's owner may give an action to other roles or
 * take it from them with a role rule (`POST /rules`, kind `role`), except the locked ones; the owner always may.
 */
export const WORKSPACE_ACTION_RULES = {
  "permissions.set": ["owner", "admin"],
  "routing.set": ["owner", "admin"],
  "agents.choose": ["owner", "admin"],
  "connections.connect": ["owner", "admin"],
  "connections.unshare": ["owner", "admin"],
  "connectors.manage": ["owner", "admin"],
  "connectors.relays": ["owner", "admin"],
  "connectors.provision": ["owner", "admin"],
  "keys.manage": ["owner", "admin"],
  "plugins.manage": ["owner", "admin"],
  "plugins.policy": ["owner", "admin"],
  "identity.exchanges": ["owner", "admin"],
  "providers.manage": ["owner", "admin"],
  "billing.manage": ["owner", "admin"],
  "billing.see_wallet": ["owner", "admin"],
  "billing.fund_sessions": ["owner", "admin"],
  "billing.answer_limit_requests": ["owner", "admin"],
  "background.set": ["owner", "admin"],
  "reflection.decide": ["owner", "admin"],
  "skills.undo_updates": ["owner", "admin"],
  "skills.set_defaults": ["owner", "admin"],
  "routines.delete": ["owner", "admin"],
  "files.revoke_links": ["owner", "admin"],
  "rules.see_sessions": ["owner", "admin"],
  "hooks.set": ["owner"],
  "rules.set": ["owner"],
  "roles.set": ["owner"],
  "workspace.delete": ["owner"],
} as const satisfies Record<string, readonly WorkspaceMemberRole[]>;

export type WorkspaceAction = keyof typeof WORKSPACE_ACTION_RULES;

export const WORKSPACE_ACTIONS = Object.keys(WORKSPACE_ACTION_RULES) as WorkspaceAction[];

/** The actions no role rule changes: who sets roles and rules, and who ends the workspace, is always its owner. */
export const WORKSPACE_ACTIONS_LOCKED: readonly WorkspaceAction[] = ["roles.set", "rules.set", "hooks.set", "workspace.delete"];

/** A workspace's own role rules: for each action it changed, the roles that hold it. */
export type WorkspaceRoleRules = Partial<Record<WorkspaceAction, readonly WorkspaceMemberRole[]>>;

/**
 * Whether a person holding this role may take the action: by the workspace's role rule for it when there is one and
 * the action is not locked, else by the table. The owner always may; no role (not a member) never may.
 */
export function workspaceActionMay(role: WorkspaceMemberRole | null | undefined, action: WorkspaceAction, rules: WorkspaceRoleRules = {}): boolean {
  if (!role) return false;
  if (role === "owner") return true;
  const roles = (!WORKSPACE_ACTIONS_LOCKED.includes(action) && rules[action]) || WORKSPACE_ACTION_RULES[action];
  return (roles as readonly string[]).includes(role);
}

const memberActionsSchema = {
  type: "object",
  description: "What the caller's role lets them do here, from the one membership rule the routes enforce: invite, invite_admin (invite as admin), revoke_invite, set_role, remove (someone else) and leave. Draw controls from this rather than from role.",
  required: Object.keys(WORKSPACE_MEMBER_RULES),
  properties: Object.fromEntries(Object.keys(WORKSPACE_MEMBER_RULES).map((action) => [action, { type: "boolean" }])),
};

const workspaceActionsSchema = {
  type: "object",
  description: "What the caller's role lets them do in the workspace beyond membership, by the workspace's role rules over the table's defaults: one boolean per workspace action (keys.manage, billing.manage, plugins.policy and the rest). Draw controls from this rather than from `role`. The owner changes which roles hold an action with POST /rules, kind role.",
  properties: Object.fromEntries(Object.keys(WORKSPACE_ACTION_RULES).map((action) => [action, { type: "boolean" }])),
};

/** The most people one page of the members list holds. */
export const MEMBERS_PAGE_MAX = 200;

const membersOperation = operation({
  id: "universe.member.list",
  host: "asteroids",
  http: { method: "GET", path: "/universes/{slug}/members", query: {
    limit: z.string().regex(/^[1-9][0-9]{0,2}$/, `limit is a whole number from 1 to ${MEMBERS_PAGE_MAX}`).refine((value) => Number(value) <= MEMBERS_PAGE_MAX, `limit is a whole number from 1 to ${MEMBERS_PAGE_MAX}`).optional(),
    cursor: z.string().min(1, "cursor is the next_cursor of the page before").max(400, "cursor is the next_cursor of the page before").optional(),
  } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_workspace_members", title: "List workspace members", input: { workspace: id("Workspace slug"), limit: z.number().int().min(1).max(MEMBERS_PAGE_MAX).optional().describe(`Page size, 1 to ${MEMBERS_PAGE_MAX}; omit for everyone at once`), cursor: z.string().max(400).optional().describe("next_cursor from the page before") }, noWorkspace: true, args: { workspace: "slug" } },
    openapi: {
      summary: "People in the workspace and, for owners and admins, waiting invitations [read]",
      description: `Without limit or cursor, everyone at once, as before. With either, one page: the owner first on the first page, then members by when they joined, at most limit (default ${MEMBERS_PAGE_MAX}), and next_cursor for the next page (null on the last). Invitations are not paged (a workspace holds at most 200) and come with every page.`,
      parameters: [
        { name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" },
        { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: MEMBERS_PAGE_MAX } },
        { name: "cursor", in: "query", required: false, schema: { type: "string" }, description: "next_cursor from the page before" },
      ],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["role", "can", "members", "invites"],
              properties: {
                role: { type: "string", enum: ["owner", "admin", "member"] },
                can: memberActionsSchema,
                actions: workspaceActionsSchema,
                next_cursor: { type: "string", nullable: true, description: "Only when limit or cursor was given: the cursor for the next page, null on the last" },
                members: { type: "array", items: { type: "object", properties: { user_id: { type: "string" }, email: { type: "string", nullable: true }, name: { type: "string", nullable: true }, avatar_url: { type: "string", nullable: true }, role: { type: "string", enum: ["owner", "admin", "member"] }, joined_at: { type: "string", format: "date-time" } } } },
                invites: { type: "array", items: { type: "object", properties: { id: { type: "string" }, email: { type: "string" }, role: { type: "string", enum: ["admin", "member"] }, invited_by: { type: "string" }, expires_at: { type: "string", format: "date-time" }, created_at: { type: "string", format: "date-time" } } } },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "The people in a workspace and, for owners and admins, its waiting invitations, as Settings › Members lists them (GET /universes/{slug}/members). For a large workspace pass limit and follow next_cursor.",
  clients: ["web", "mac"],
});

const setRoleOperation = operation({
  id: "universe.member.set_role", tier: "trust",
  host: "asteroids",
  http: { method: "PATCH", path: "/universes/{slug}/members/{userId}", invalid: "invalid body", bareIssue: true },
  scope: "write",
  effect: "change",
  input: z.object({ role: z.enum(["admin", "member"]) }).strict(),
  surfaces: {
    mcp: { name: "set_workspace_member_role", title: "Make someone an admin or a member", input: { workspace: id("Workspace slug"), user_id: id("Member's user id from list_workspace_members"), role: z.enum(["admin", "member"]) }, strict: true, idempotent: true, noWorkspace: true, args: { workspace: "slug", user_id: "userId" } },
    openapi: {
      summary: "Make someone an admin or a member [write, owner]",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "userId", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", required: ["role"], properties: { role: { type: "string", enum: ["admin", "member"] } } },
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Change a person's role in a workspace, as Settings › Members' role menu does (PATCH /universes/{slug}/members/{userId}); owner only.",
  clients: ["web", "mac"],
});

const removeMemberOperation = operation({
  id: "universe.member.remove", tier: "trust",
  host: "asteroids",
  http: { method: "DELETE", path: "/universes/{slug}/members/{userId}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "remove_workspace_member", title: "Remove someone from a workspace, or leave it", input: { workspace: id("Workspace slug"), user_id: id("Member's user id, or me to leave") }, idempotent: true, noWorkspace: true, args: { workspace: "slug", user_id: "userId" } },
    openapi: {
      summary: "Remove a non-owner from the workspace, or leave it [write]",
      description: "The owner removes anyone but themselves. Anyone else may name only themselves (their id, or me), which is how a person leaves; naming someone else is 403, and the owner cannot leave (400). Ends membership access at the next request on every door (their sessions there answer 404 to them), revokes the person's own keys and tokens limited to this workspace so a later invitation does not revive them, stops sharing every connection the person shared with the workspace, and closes pending and accepted invitation links. Workspace keys belong to the workspace and keep working. Accounts and threads remain; workspace-visible threads owned by the removed person become read-only for remaining members.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "userId", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Remove a non-owner from a workspace, or leave it by naming yourself (me), as Settings › Members does (DELETE /universes/{slug}/members/{userId}). Only the owner removes others; the owner cannot leave (400). Revokes their own keys limited to this workspace, stops every connection they shared with the workspace and closes their invitation links; their workspace threads become read-only for the others. Only when the person asked.",
  clients: ["web", "mac"],
});

const installsOperation = operation({
  id: "universe.install.list",
  host: "asteroids",
  http: { method: "GET", path: "/universes/{slug}/agents" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "The agents this workspace chose from the catalog [read]",
      description: "The catalog is the same for everyone; this is what the workspace installed from it, enabled or not, with the model members start each agent with by default. agent is the listing as the catalog serves it now, null once it has left the catalog. Installing gates nothing: a policy rule forbids an agent, and starting a session still validates the model it is given.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["role", "installs"], properties: { role: { type: "string", enum: ["owner", "admin", "member"] }, installs: { type: "array", items: ref("WorkspaceAgentInstall") } } })},
    },
  },
  agent: true,
  teach: "The catalog agents installed in a workspace (GET /universes/{slug}/agents).",
  clients: ["web", "mac"],
});

const installReadOperation = operation({
  id: "universe.install.read",
  host: "asteroids",
  http: { method: "GET", path: "/universes/{slug}/agents/{handle}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "One agent the workspace chose from the catalog [read]",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "handle", in: "path", required: true, schema: { type: "string" }, description: "The catalog handle, with or without its @" }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["install"], properties: { install: ref("WorkspaceAgentInstall") } })},
    },
  },
  agent: true,
  teach: "One installed catalog agent (GET /universes/{slug}/agents/{handle}).",
  clients: ["web", "mac"],
});

const installPutOperation = operation({
  id: "universe.install.put",
  host: "asteroids",
  http: { method: "PUT", path: "/universes/{slug}/agents/{handle}", body: "optional" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Install an agent from the catalog, or change its default model or enabled state [write, owner or admin]",
      description: "Idempotent on the handle: the first call installs (201), later calls update (200). The handle must be one the catalog serves to this workspace (404 otherwise). default_model is checked against the agent's engine the way starting a session checks it; null clears it so the agent's own default applies again.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "handle", in: "path", required: true, schema: { type: "string" }, description: "The catalog handle, with or without its @" }],
      body: ref("PutWorkspaceAgentInstall"),
      responses: {
            "200": jsonResponse("Updated", { type: "object", required: ["install"], properties: { install: ref("WorkspaceAgentInstall") } }),
            "201": jsonResponse("Installed", { type: "object", required: ["install"], properties: { install: ref("WorkspaceAgentInstall") } }),
          },
    },
  },
  agent: true,
  teach: "Install or change a catalog agent in a workspace (PUT /universes/{slug}/agents/{handle}).",
  clients: ["web", "mac"],
});

const installDeleteOperation = operation({
  id: "universe.install.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/universes/{slug}/agents/{handle}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Remove an agent from the workspace's choices [write, owner or admin]",
      description: "Removes the install and its default model. Sessions already running with the agent are untouched, and members can still start it by handle: use a policy rule to forbid it.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "handle", in: "path", required: true, schema: { type: "string" }, description: "The catalog handle, with or without its @" }],
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Remove an installed catalog agent (DELETE /universes/{slug}/agents/{handle}).",
  clients: ["web", "mac"],
});

const inviteOperation = operation({
  id: "universe.invite.create", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/universes/{slug}/invites", invalid: "invalid body", bareIssue: true },
  scope: "write",
  effect: "create",
  input: z.object({ emails: z.array(z.string().max(320)).min(1).max(50), send_email: z.boolean().optional(), role: z.enum(["admin", "member"]).optional() }).strict(),
  surfaces: {
    mcp: { name: "invite_workspace_members", title: "Invite people to a workspace", input: { workspace: id("Workspace slug"), emails: z.array(z.string().trim().min(3).max(320)).min(1).max(50), role: z.enum(["admin", "member"]).optional(), send_email: z.boolean().optional() }, strict: true, idempotent: false, noWorkspace: true, args: { workspace: "slug" } },
    openapi: {
      summary: "Add people to the workspace by email [write, owner or admin]",
      description: "Up to 50 emails per call; the workspace may hold at most 200 pending invitations in total. To invite more than 50 people, send multiple calls. Set send_email to true to send invitation mail and include per-email delivery results. sent means provider acceptance; unavailable leaves a usable link to share. No email is sent and no delivery field is returned by default. The response carries one link token per new invitation (shown only here; links are /join/{token} on the consumer app). Each person joins through the link, or the next time they use AgentSky signed in with that verified email; an invitation lasts 30 days.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      body: { type: "object", required: ["emails"], properties: { emails: { type: "array", items: { type: "string" }, maxItems: 50 }, send_email: { type: "boolean", default: false }, role: { type: "string", enum: ["admin", "member"], default: "member" } } },
      responses: {
            "201": jsonResponse("Created", {
              type: "object",
              properties: {
                invites: { type: "array", items: { type: "object" } },
                links: { type: "array", items: { type: "object", properties: { email: { type: "string" }, token: { type: "string" } } } },
                delivery: { type: "array", items: { type: "object", properties: { email: { type: "string" }, status: { type: "string", enum: ["sent", "unavailable"] } } } },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "Add people to a workspace by email, as Settings › Members' Invite does (POST /universes/{slug}/invites); owner or admin. Up to 50 emails a call and 200 pending invitations in all. No email is sent unless send_email is true; each new invitation's link token (/join/{token}) is only in this answer. Invitations last 30 days.",
  clients: ["web", "mac"],
});

const revokeInviteOperation = operation({
  id: "universe.invite.revoke",
  host: "asteroids",
  http: { method: "DELETE", path: "/universes/{slug}/invites/{inviteId}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "revoke_workspace_invite", title: "Withdraw an invitation", input: { workspace: id("Workspace slug"), invite_id: id("Invitation id from list_workspace_members") }, idempotent: true, noWorkspace: true, args: { workspace: "slug", invite_id: "inviteId" } },
    openapi: {
      summary: "Withdraw an invitation that has not been taken up [write, owner or admin]",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "inviteId", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Withdraw a workspace invitation nobody has taken up, as Settings › Members' Revoke does (DELETE /universes/{slug}/invites/{inviteId}); owner or admin. Its link stops working.",
  clients: ["web", "mac"],
});

const keysOperation = operation({
  id: "universe.key.list",
  host: "asteroids",
  http: { method: "GET", path: "/universes/{slug}/keys" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Keys that belong to the workspace [read, owner or admin]",
      description: "A workspace key belongs to the workspace, not to the person who made it, and keeps working after they leave. It acts through the workspace owner's account, whose wallet pays for the sessions it starts, and reaches only the workspace's agents, sessions, files, skills and environments. The listing never carries a secret.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["keys"], properties: { keys: { type: "array", items: ref("WorkspaceKey") } } })},
    },
  },
  agent: true,
  teach: "A workspace's keys (GET /universes/{slug}/keys).",
  clients: ["web", "mac"],
});

const createKeyOperation = operation({
  id: "universe.key.create", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/universes/{slug}/keys", invalid: "invalid body", bareIssue: true },
  scope: "admin",
  effect: "create",
  input: z.object({ name: z.string().trim().min(1).max(80), scopes: z.array(z.enum(["read", "write", "admin"])).min(1), expires_at: z.string().datetime().nullish(), restriction: z.enum(["signing"]).nullish() }).strict(),
  surfaces: {
    openapi: {
      summary: "Make a workspace key [admin, owner or admin]",
      description: "The secret is returned only in this response. The key carries no more scope than the credential that makes it.",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }],
      body: { type: "object", required: ["name", "scopes"], properties: { name: { type: "string", maxLength: 80 }, scopes: { type: "array", items: { type: "string", enum: ["read", "write", "admin"] } }, restriction: { type: "string", enum: ["signing"], nullable: true, description: "`signing`: the key reaches only the MCP server and `whoami`, sees only the signing tools, reads only the signing requests it made, and the signer is told the key's name. Give one to each customer or agent." }, expires_at: { type: "string", format: "date-time", nullable: true } } },
      responses: { "201": jsonResponse("Created", { type: "object", required: ["key", "secret"], properties: { key: ref("WorkspaceKey"), secret: { type: "string" } } })},
    },
  },
  agent: true,
  teach: "Create a workspace key (POST /universes/{slug}/keys).",
  clients: ["web", "mac"],
});

const revokeKeyOperation = operation({
  id: "universe.key.revoke", tier: "trust",
  host: "asteroids",
  http: { method: "DELETE", path: "/universes/{slug}/keys/{keyId}" },
  scope: "admin",
  effect: "destructive",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Revoke a workspace key [admin, owner or admin]",
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" }, description: "The universe slug" }, { name: "keyId", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Revoke a workspace key (DELETE /universes/{slug}/keys/{keyId}).",
  clients: ["web", "mac"],
});

export const universes = { list: listOperation, create: createOperation, read: readOperation, update: updateOperation, delete: deleteOperation, deletionPreview: deletionPreviewOperation, members: membersOperation, setRole: setRoleOperation, removeMember: removeMemberOperation, installs: installsOperation, installRead: installReadOperation, installPut: installPutOperation, installDelete: installDeleteOperation, invite: inviteOperation, revokeInvite: revokeInviteOperation, keys: keysOperation, createKey: createKeyOperation, revokeKey: revokeKeyOperation };

export const UNIVERSE_OPERATIONS: AnyOperation[] = [listOperation, createOperation, readOperation, updateOperation, deleteOperation, deletionPreviewOperation, membersOperation, setRoleOperation, removeMemberOperation, installsOperation, installReadOperation, installPutOperation, installDeleteOperation, inviteOperation, revokeInviteOperation, keysOperation, createKeyOperation, revokeKeyOperation];

export const UNIVERSES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/universes",
  operations: UNIVERSE_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/universes/{slug}/connections", reason: "Deprecated routes and their shared path item; moves with the connection work, not before." },
    { method: "POST", path: "/universes/{slug}/connections", reason: "Deprecated routes and their shared path item; moves with the connection work, not before." },
    { method: "POST", path: "/universes/{slug}/connections/complete", reason: "Deprecated routes and their shared path item; moves with the connection work, not before." },
    { method: "DELETE", path: "/universes/{slug}/connections/{connectionId}", reason: "Deprecated routes and their shared path item; moves with the connection work, not before." },
    { method: "GET", path: "/universes/{slug}/deletion/requests/{requestId}", reason: "Has its own credential rule and refuses repeated or unknown query parameters by name." },
    { method: "GET", path: "/universes/{slug}/hooks", reason: "Not yet pinned; it is not a forwarding tool." },
    { method: "PUT", path: "/universes/{slug}/hooks", reason: "Not yet pinned; it is not a forwarding tool." },
    { method: "GET", path: "/universes/{slug}/pod-provider", reason: "Holds a provider credential; not yet pinned." },
    { method: "PUT", path: "/universes/{slug}/pod-provider", reason: "Holds a provider credential; not yet pinned." },
    { method: "DELETE", path: "/universes/{slug}/pod-provider", reason: "Holds a provider credential; not yet pinned." },
    { method: "GET", path: "/universes/{slug}/policies", reason: "Writes read a size-limited stream with readProductBody, which needs the request; reads stay with them on the same routes." },
    { method: "POST", path: "/universes/{slug}/policies", reason: "Writes read a size-limited stream with readProductBody, which needs the request; reads stay with them on the same routes." },
    { method: "GET", path: "/universes/{slug}/policies/{ruleId}", reason: "Writes read a size-limited stream with readProductBody, which needs the request; reads stay with them on the same routes." },
    { method: "PATCH", path: "/universes/{slug}/policies/{ruleId}", reason: "Writes read a size-limited stream with readProductBody, which needs the request; reads stay with them on the same routes." },
    { method: "DELETE", path: "/universes/{slug}/policies/{ruleId}", reason: "Writes read a size-limited stream with readProductBody, which needs the request; reads stay with them on the same routes." },
    { method: "GET", path: "/universes/{slug}/wallet", reason: "Moves money: pinned at the route boundary (operation-wallet-pin.test.ts) and charging is proved against real Postgres (no-double-charge.livedb.test.ts); the route itself is not converted to route() yet." },
    { method: "POST", path: "/universes/{slug}/wallet", reason: "Moves money: pinned at the route boundary (operation-wallet-pin.test.ts) and charging is proved against real Postgres (no-double-charge.livedb.test.ts); the route itself is not converted to route() yet." },
    { method: "POST", path: "/universes/{slug}/wallet/limit-requests/{requestId}", reason: "Moves money: pinned at the route boundary (operation-wallet-pin.test.ts) and charging is proved against real Postgres (no-double-charge.livedb.test.ts); the route itself is not converted to route() yet." },
    { method: "PUT", path: "/universes/{slug}/wallet/limits/{userId}", reason: "Moves money: pinned at the route boundary (operation-wallet-pin.test.ts) and charging is proved against real Postgres (no-double-charge.livedb.test.ts); the route itself is not converted to route() yet." },
    { method: "POST", path: "/universes/{slug}/wallet/topups", reason: "Moves money: pinned at the route boundary (operation-wallet-pin.test.ts) and charging is proved against real Postgres (no-double-charge.livedb.test.ts); the route itself is not converted to route() yet." },
    { method: "POST", path: "/universes/{slug}/wallet/transfers", reason: "Moves money: pinned at the route boundary (operation-wallet-pin.test.ts) and charging is proved against real Postgres (no-double-charge.livedb.test.ts); the route itself is not converted to route() yet." },
  ],
});

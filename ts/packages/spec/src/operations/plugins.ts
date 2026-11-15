// Plugins, the routes that take a plain JSON call. Listing, reading and adding one live in routes of their own below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest, WORKSPACE } from "./define";
import { jsonResponse } from "./wording";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const text = z.string().optional();
const EXPORT_FORMAT = z.enum(["codex", "claude", "grok"]).optional().describe("codex (Codex), claude (Claude Code) or grok (Grok); claude and grok write the same folder. Default codex.");
const EXPORT_TARGET = z.enum(["claude-code", "codex", "grok", "mcp"]).optional().describe("The agent platform: claude-code, codex, grok, or mcp (any MCP client: a generic mcp.json, Cursor, ACP agents). Wins over format.");
const TARGETS = ["claude-code", "codex", "grok", "mcp"];


const completeOperation = operation({
  id: "plugin.complete", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/complete" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Record a completed app authorization [write]",
      description: "Canonical version of POST /connectors/connections/complete; uses the same completion writer. Person only, app:<slug> only, explicit account_id required so the caller never binds guidance to a guessed newest account. Verifies account ownership at the provider and returns the exact persisted connection_id for subsequent PATCH usage guidance. account_source selects the native or provider registry. No notes are carried in OAuth state. Reconnecting preserves guidance.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", additionalProperties: false, required: ["account_id"], properties: { account_id: { type: "string", maxLength: 200 }, account_source: { type: "string", enum: ["pipedream", "google_native"] } } },
      responses: { "200": jsonResponse("Recorded", { type: "object", properties: { connection: { type: "object", properties: { connection_id: { type: "string" }, app: { type: "string" }, app_name: { type: "string" }, label: { type: "string" }, credit_grant: { type: "object", nullable: true } } } } })},
    },
  },
  agent: true,
  teach: "Finish connecting an app plugin with an explicit account (POST /plugins/{name}/complete).",
  clients: ["web", "mac"],
});

const offOperation = operation({
  id: "plugin.off",
  host: "asteroids",
  http: { method: "PUT", path: "/plugins/{name}/off", invalid: "Send { agent_id | session_id, off: true | false }." },
  scope: "write",
  effect: "change",
  input: z.object({ agent_id: z.string().min(1).max(200).optional(), session_id: z.string().min(1).max(200).optional(), off: z.boolean() }).strict(),
  surfaces: {
    mcp: { name: "set_plugin_off", title: "Switch a plugin off for an agent or a chat", input: {
      plugin_id: id("Plugin id from list_plugins"),
      agent_id: id("Agent id (agent_…)").optional(),
      session_id: id("Session id (sess_…)").optional(),
      off: z.boolean() }, scope: "read", request: (a: Args): ToolRequest => ({ method: "PUT", path: `/plugins/${seg(a.plugin_id)}/off`, workspace: a.workspace, body: { ...(a.agent_id ? { agent_id: a.agent_id } : {}), ...(a.session_id ? { session_id: a.session_id } : {}), off: a.off } }) },
    openapi: {
      summary: "Switch a plugin off or back on for one agent or one chat [write]",
      description: "Exactly one of `agent_id` (the agent's list, AgentSpec pluginsOff, written as PATCH /agents/{id} pluginsOff) or `session_id` " +
            "(the chat's own list). Available to a chat = added to the workspace − off for its agent − off for the chat. Tools, connected " +
            "apps and chat apps stop at once (a call answers 403 plugin_off, whose message names the id to switch back on as " +
            "`(plugin_off: <id>)`); skills and MCP servers from the chat's next start. `off: false` takes the plugin out of that list; with " +
            "`session_id`, when the chat's agent has it off, it is also put on the chat's `plugins_on`, so that chat alone uses it (switching " +
            "it off for the chat takes it out again). It never adds what the workspace has not added. A tool is named by its group " +
            "(tool:exa.web) or one capability (tool:exa.search). A merged product's first id switches every id of it (app:slack_v2 also " +
            "writes app:slack, app:slack_bot and chat:slack); an alias switches only itself. Mac features and browser logins are 422 not_switchable.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", required: ["off"], properties: { agent_id: { type: "string" }, session_id: { type: "string" }, off: { type: "boolean" } } },
      responses: {
            "200": jsonResponse("OK", { type: "object", required: ["plugin_id", "off", "plugins_off"], properties: { plugin_id: { type: "string" }, off: { type: "boolean" }, agent_id: { type: "string" }, session_id: { type: "string" }, plugins_off: { type: "array", items: { type: "string" }, description: "That agent's or chat's whole list after the switch" }, plugins_on: { type: "array", items: { type: "string" }, description: "With session_id: what this chat uses although its agent has it off" } } }),
          },
    },
  },
  agent: true,
  teach: "Switch one plugin off, or back on, for one agent (agent_id) or one chat (session_id), leaving the workspace and every other " +
      "agent and chat as they are (PUT /plugins/{id}/off). Tools, apps and chat apps stop at once; skills and MCP servers from the " +
      "chat's next start. Back on for a chat whose agent has the plugin off turns it on for that chat alone (plugins_on); it never " +
      "adds what the workspace has not added. A 403 plugin_off names the id to switch as (plugin_off: <id>). Answers that agent's or " +
      "chat's whole list of what is off. A merged product's id switches every id of it; an alias switches only itself. " +
      "Mac features and browser logins are switched elsewhere (422 not_switchable).",
  clients: ["web", "mac"],
});

const requestOperation = operation({
  id: "plugin.request",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/request", invalid: "Send { session_id }." },
  scope: "write",
  effect: "change",
  input: z.object({ session_id: z.string().min(1).max(200) }).strict(),
  surfaces: {
    mcp: { name: "request_plugin", title: "Ask a person for a plugin you cannot use yet", input: {
      plugin_id: id("Plugin id, e.g. app:gmail, tool:exa.web, skill:<id>, mcp:<id>"),
      session_id: id("Session id (sess_…) of the chat that needs it") }, scope: "read", request: (a: Args): ToolRequest => ({ method: "POST", path: `/plugins/${seg(a.plugin_id)}/request`, workspace: a.workspace, body: { session_id: a.session_id } }) },
    openapi: {
      summary: "Ask a person for what a plugin needs in one chat [write]",
      description: "For one chat (`session_id`), the chat's owner is asked with one question card: to switch the plugin back on when it is off for the " +
            "chat's agent or the chat (`need: off`), to add it to the workspace (`not_added`), or to sign in to an app (`sign_in`). `status: " +
            "question` carries `call_id`; a repeat call is idempotent. `status: decided` carries `decision`, and `next` is what a person must " +
            "still finish after an Add. `status: available` asks nobody. Skills and MCP servers switched back on arrive from the chat's next " +
            "start. A plugin a workspace admin blocked is 403 plugin_blocked and nobody is asked; Mac features and browser logins are 422 not_requestable.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", required: ["session_id"], properties: { session_id: { type: "string" } } },
      responses: {
            "200": jsonResponse("OK", { type: "object", required: ["plugin_id", "need", "status"], properties: { plugin_id: { type: "string" }, need: { type: "string", enum: ["off", "not_added", "sign_in"], nullable: true }, status: { type: "string", enum: ["available", "question", "decided"] }, call_id: { type: "string" }, decision: { type: "string", enum: ["allow_once", "allow_always", "deny"] }, next: { type: "object", properties: { url: { type: "string" }, steps: { type: "array", items: { type: "string" } } } } } }),
          },
    },
  },
  agent: true,
  teach: "Ask the chat's owner for what one plugin still needs in one chat (POST /plugins/{id}/request): to switch it back on when it is off " +
      "for this agent or chat (need: off), to add it to the workspace (not_added), or to sign in to an app (sign_in). The answer is one " +
      "question card in the chat. status question means end your turn and wait; a retry finds the answer. status available means it can be " +
      "used now. A plugin a workspace admin blocked is 403 plugin_blocked and nobody is asked. Mac features and browser logins are 422 " +
      "not_requestable. Skills and MCP servers switched back on arrive from the chat's next start.",
  clients: [],
});

const sharesOperation = operation({
  id: "plugin.share.list",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/{name}/share", query: { connection_id: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_plugin_shares", title: "Where a connected app is shared", input: {
      plugin_id: id("An app plugin id from list_plugins, e.g. app:gmail"),
      connection_id: z.string().trim().min(1).max(64).optional() }, request: (a: Args): ToolRequest => ({ method: "GET", path: `/plugins/${seg(a.plugin_id)}/share`, workspace: a.workspace, query: { connection_id: a.connection_id } }) },
    openapi: {
      summary: "Where your connections of an app are shared [read]",
      description: "app:<slug> only (422 not_shareable otherwise). One row per connection of that app that is yours: each workspace it is shared " +
            "with and the calls agents made there, as GET /shared-connections, and each API-key grant with its calls, as GET " +
            "/connectors/connections/{id}/grants. `connection_id` narrows it to one (404 when it is not yours). A workspace key is 403 person_required.",
      parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "connection_id", in: "query", schema: { type: "string" } },
          ],
      responses: {
            "200": jsonResponse("OK", {
              type: "object", required: ["plugin_id", "connections"],
              properties: {
                plugin_id: { type: "string" },
                connections: {
                  type: "array",
                  items: {
                    type: "object", required: ["connection_id", "label", "workspaces", "api_keys"],
                    properties: {
                      connection_id: { type: "string" }, label: { type: "string" },
                      workspaces: { type: "array", items: { type: "object", properties: { workspace: { type: "object" }, shared_at: { type: "string" }, use_count: { type: "integer" }, uses: { type: "array", items: { type: "object" } } } } },
                      api_keys: { type: "array", items: { type: "object", description: "A grant: id, workspace, key (null for every key of the workspace), created_at, use_count, uses" } },
                    },
                  },
                },
              },
            }),
          },
    },
  },
  agent: true,
  teach: "Where the person's own connections of an app (app:<slug>) are shared (GET /plugins/{id}/share): each workspace with the calls " +
      "agents made there, and each API key (or every key of a workspace) granted to call through it, with its calls. connection_id " +
      "narrows it to one connection. Read before unshare_plugin to name what to stop.",
  clients: ["web", "mac"],
});

const shareOperation = operation({
  id: "plugin.share.create",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/share" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "share_plugin", title: "Share a connected app", input: {
      plugin_id: id("An app plugin id from list_plugins, e.g. app:gmail"),
      share_workspace: z.string().trim().min(1).max(200).describe("The team workspace slug to share it with"),
      api_key: z.string().trim().min(1).max(64).optional().describe("One API key id of share_workspace, instead of its chats"),
      all_api_keys: z.boolean().optional().describe("Every API key of share_workspace, instead of its chats"),
      connection_id: z.string().trim().min(1).max(64).optional() }, idempotent: true, scope: "read", request: (a: Args): ToolRequest => ({
      method: "POST",
      path: `/plugins/${seg(a.plugin_id)}/share`,
      workspace: a.workspace,
      body: { workspace: a.share_workspace, ...(a.api_key ? { api_key: a.api_key } : {}), ...(a.all_api_keys ? { all_api_keys: true } : {}), ...(a.connection_id ? { connection_id: a.connection_id } : {}) },
    }) },
    openapi: {
      summary: "Share an app connection with a workspace, or grant it to API keys [write]",
      description: "app:<slug> only (422 not_shareable otherwise). Without `api_key`, your connection of that app is shared with `workspace`'s " +
            "sessions, as POST /universes/{slug}/connections. With `api_key` (a key id of the request's workspace, which `workspace` must " +
            "name), that key may call through it with POST /plugins/{id}/call, as POST /connectors/connections/{id}/grants; " +
            "`all_api_keys: true` instead lets every key of that workspace. `connection_id` when you have several. " +
            "A workspace key is 403 person_required.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", required: ["workspace"], properties: { workspace: { type: "string" }, api_key: { type: "string" }, all_api_keys: { type: "boolean" }, connection_id: { type: "string" } } },
      responses: { "201": jsonResponse("Shared", { type: "object", properties: { plugin_id: { type: "string" }, shared: { type: "string", enum: ["workspace", "api_key", "all_api_keys"] }, workspace: { type: "string" }, connection_id: { type: "string" }, grant: { type: "object" } } })},
    },
  },
  agent: true,
  teach: "Share one of the person's own app connections (app:<slug>) with a team workspace, only when the person asked " +
      "(POST /plugins/{id}/share): with share_workspace alone, agents in that workspace's chats may call through it at once, and " +
      "every call is recorded for the person; with api_key, that API key of the request's workspace (share_workspace must be that " +
      "workspace) may call through it with call_plugin, and all_api_keys grants every key of it. The person keeps the account; " +
      "unshare_plugin takes it back. A person with several accounts of the app names one by connection_id (list_plugins with " +
      "include connections, or list_plugin_shares); 409 connection_required names them. 404 when that workspace does not let " +
      "members share apps.",
  clients: ["web", "mac"],
});

const unshareOperation = operation({
  id: "plugin.share.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/plugins/{name}/share", query: { workspace: text, api_key: text, all_api_keys: text, connection_id: text } },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "unshare_plugin", title: "Stop sharing a connected app", input: {
      plugin_id: id("An app plugin id from list_plugins, e.g. app:gmail"),
      share_workspace: z.string().trim().min(1).max(200).describe("The workspace slug it was shared with"),
      api_key: z.string().trim().min(1).max(64).optional().describe("The API key id it was granted to, instead of the whole workspace"),
      all_api_keys: z.boolean().optional().describe("Take back the grant to every API key of share_workspace"),
      connection_id: z.string().trim().min(1).max(64).optional() }, idempotent: true, scope: "read", request: (a: Args): ToolRequest => ({ method: "DELETE", path: `/plugins/${seg(a.plugin_id)}/share`, workspace: a.workspace, query: { workspace: a.share_workspace, api_key: a.api_key, all_api_keys: a.all_api_keys ? "true" : undefined, connection_id: a.connection_id } }) },
    openapi: {
      summary: "Stop sharing an app connection with a workspace, or take back one API key's grant [write]",
      description: "app:<slug> only (422 not_shareable otherwise); the same fields as sharing, in the query. Without `api_key`, `workspace`'s " +
            "sessions lose your connection of that app at once, as DELETE /universes/{slug}/connections/{id}. With `api_key` (a key id of " +
            "the request's workspace, which `workspace` must name), that key can no longer call through it, as DELETE " +
            "/connectors/connections/{id}/grants; `all_api_keys=true` takes back the grant to every key of that workspace. The connection " +
            "itself stays connected. `connection_id` when you have several (else 409 connection_required); a workspace owner or admin may " +
            "name another member's connection shared with `workspace`. 404 when it was not shared there. A workspace key is 403 person_required.",
      parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "workspace", in: "query", required: true, schema: { type: "string" }, description: "The workspace slug it is shared with" },
            { name: "api_key", in: "query", schema: { type: "string" }, description: "The API key id it was granted to, instead of the whole workspace" },
            { name: "all_api_keys", in: "query", schema: { type: "boolean" }, description: "true: the grant to every API key of the workspace" },
            { name: "connection_id", in: "query", schema: { type: "string" }, description: "Which connection of that app" },
          ],
      responses: { "200": jsonResponse("No longer shared", { type: "object", required: ["plugin_id", "unshared", "connection_id"], properties: { plugin_id: { type: "string" }, unshared: { type: "string", enum: ["workspace", "api_key", "all_api_keys"] }, workspace: { type: "string" }, api_key: { type: "string" }, connection_id: { type: "string" } } })},
    },
  },
  agent: true,
  teach: "Stop sharing one of the person's own app connections (app:<slug>), only when the person asked (DELETE /plugins/{id}/share). " +
      "With share_workspace alone, that workspace's chats lose the app at once; with api_key, that API key of the request's workspace " +
      "(share_workspace must be that workspace) can no longer call through it, and all_api_keys takes back the grant to every key of it. " +
      "An owner or admin may name a member's connection shared with the workspace by connection_id. The connection itself stays connected; to disconnect it " +
      "use remove_plugin with disconnect. 409 connection_required names the connections when there are several; pass connection_id. " +
      "404 when it was not shared there.",
  clients: ["web", "mac"],
});

const callOperation = operation({
  id: "plugin.call",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/call" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "call_plugin", title: "Call a connected app or a declared Plugin action", input: {
      plugin_id: id("An app plugin id or installed bundle id"),
      url: z.string().trim().min(1).max(8000).optional().describe("The https address for an app call"),
      method: z.string().trim().min(1).max(16).optional(),
      headers: z.record(z.string(), z.string()).optional(),
      body: z.string().max(10_000_000).optional(),
      connection_id: z.string().trim().min(1).max(64).optional(),
      operation_id: z.string().min(1).max(200).optional(), revision_id: z.string().min(1).max(200).optional(),
      view_id: z.string().min(1).max(200).optional(), action_id: z.string().min(1).max(200).optional(),
      session_id: z.string().min(1).max(200).optional(), input: z.record(z.string(), z.string()).optional(),
      idempotency_key: z.string().min(1).max(256).optional(),
    }, idempotent: false, scope: "write", request: (a: Args): ToolRequest => ({
      method: "POST", path: `/plugins/${seg(a.plugin_id)}/call`, workspace: a.workspace, ...(a.idempotency_key ? { idempotencyKey: a.idempotency_key } : {}),
      body: a.operation_id ? { operation_id: a.operation_id, revision_id: a.revision_id, view_id: a.view_id, action_id: a.action_id, session_id: a.session_id, input: a.input }
        : { url: a.url, ...(a.method ? { method: a.method } : {}), ...(a.headers ? { headers: a.headers } : {}), ...(a.body !== undefined ? { body: a.body } : {}), ...(a.connection_id ? { connection_id: a.connection_id } : {}) },
    }) },
    openapi: {
      summary: "Call an app or a declared Plugin action [write]",
      description: "For app:<slug>, a service holding an API key calls `url` (https only, 400 https_required) " +
            "through the caller's own connection with an unrestricted personal key, or an explicit grant to this key or workspace (POST " +
            "/plugins/{id}/share {workspace, api_key | all_api_keys}), exactly as POST /connectors/proxy: the workspace's tool-call rules " +
            "decide first (403 capability_denied; 503 policy_unavailable), and a 2xx books one connector call to the key's account " +
            "(native GitHub calls are free). `connection_id` names the connection when several of that app are granted (else 409 " +
            "connection_required); 404 not_granted when none is. A browser session or a task pass is 403 key_required. Answers the third " +
            "party's {status, ok, body}; 502 proxy_error when it could not be called. For bundle:<name>, send operation_id, revision_id, view_id, action_id, session_id and input from its declared view. The initial adapter supports session.goal.edit with objective only. It checks the active Plugin revision, declaration, Session scope and caller authority in the goal owner's write transaction. Disabled, uninstalled, undeclared or stale actions are refused. The original Plugin.call credential restrictions apply.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { oneOf: [{
            type: "object", required: ["url"],
            properties: {
              url: { type: "string" }, method: { type: "string" }, headers: { type: "object", additionalProperties: { type: "string" } },
              body: { type: "string" }, connection_id: { type: "string" },
            },
          }, {
            type: "object", required: ["operation_id", "revision_id", "view_id", "action_id", "session_id", "input"], additionalProperties: false,
            properties: {
              operation_id: { type: "string", enum: ["session.goal.edit"] }, revision_id: { type: "string" }, view_id: { type: "string" },
              action_id: { type: "string" }, session_id: { type: "string" }, input: { type: "object", required: ["objective"], properties: { objective: { type: "string", minLength: 1, maxLength: 4000 } }, additionalProperties: false },
            },
          }] },
      responses: {
            "200": jsonResponse("The app response or existing goal operation response", { oneOf: [{ type: "object", required: ["status", "ok"], properties: { status: { type: "integer" }, ok: { type: "boolean" }, body: {} } }, { type: "object", required: ["goal"], properties: { goal: ref("Goal") } }] }),
          },
    },
  },
  agent: true,
  teach: "Use your own app connections with your unrestricted personal API key, without sharing them again (POST /plugins/{id}/call). " +
      "Other credentials need an explicit connection grant. Call that app's API at an https " +
      "url through the connection, exactly as the connector proxy does. The workspace's tool-call rules decide first (403 " +
      "capability_denied), and a successful call costs one connector call. Answers the app's {status, ok, body}. 404 not_granted when " +
      "no connection of the app is granted to this key; 409 connection_required with several (pass connection_id); 403 key_required " +
      "without an API key. A session reaches its connected apps through actl. For bundle:<name>, call a declared view action with operation_id, revision_id, view_id, action_id, session_id and input. The initial adapter is session.goal.edit with objective. Supply idempotency_key to safely replay the same input.",
  clients: ["web", "mac"],
});

const answerOperation = operation({
  id: "plugin.answer",
  host: "asteroids",
  http: { method: "PUT", path: "/plugins/{name}/answer" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "set_chat_app_agent", title: "Choose who answers a chat app", input: { plugin_id: id("chat:<platform>, e.g. chat:slack"), agent_id: z.string().min(1).max(200).optional(), session_id: z.string().min(1).max(200).optional(), connection_id: z.string().min(1).max(200).optional() }, strict: true, idempotent: true, noWorkspace: true, request: (a: Args): ToolRequest => ({ method: "PUT", path: `/plugins/${seg(a.plugin_id)}/answer`, body: { agent_id: a.agent_id, session_id: a.session_id, connection_id: a.connection_id } }) },
    openapi: {
      summary: "Choose which agent answers a chat app [write]",
      description: "chat:<platform>, or a merged product whose chat app it is (app:slack_v2); 422 not_a_chat_app otherwise. `agent_id` binds the agent's default chat (409 no_default_session when it " +
            "has none), or `session_id` a chat. Forwarded to the channel service's PUT /channels/connections/{id}/binding with your own " +
            "credential; `connection_id` names the chat-app connection when you have several.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", properties: { agent_id: { type: "string" }, session_id: { type: "string" }, connection_id: { type: "string" } } },
      responses: { "200": jsonResponse("OK", { type: "object", properties: { plugin_id: { type: "string" }, connection_id: { type: "string" }, session_id: { type: "string" }, result: { type: "object" } } })},
    },
  },
  agent: true,
  teach: "Choose which agent or chat answers a chat app, as the chat app's Answer with menu does (PUT /plugins/{name}/answer). plugin_id is chat:<platform> or the product it belongs to (app:slack_v2); 422 not_a_chat_app otherwise. agent_id binds the agent's default chat (409 no_default_session when it has none), or session_id a chat; connection_id picks the connection when you have several.",
  clients: ["web", "mac"],
});

const sessionsOperation = operation({
  id: "plugin.session.start",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/sessions", invalid: "Send { message, agent?, title? }." },
  scope: "write",
  effect: "create",
  input: z.object({ message: z.string().trim().min(1).max(50_000), agent: z.string().trim().min(1).max(200).optional(), title: z.string().trim().min(1).max(120).optional() }),
  surfaces: {
    openapi: {
      summary: "Start a plugin session [write]",
      description: "RFC-0155 §3. The session starts with only the plugin's skills (not the workspace's default skills) and its remote MCP " +
            "servers, and its calls to connected apps are limited to the apps the plugin declared: any other app is refused " +
            "(capability_denied, reason plugin_scope). agent defaults to the workspace's Sky. Answers the created session.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      body: { type: "object", required: ["message"], properties: { message: { type: "string" }, agent: { type: "string" }, title: { type: "string" } } },
      responses: { "201": jsonResponse("Created", { $ref: "#/components/schemas/Session" })},
    },
  },
  agent: true,
  teach: "Start a session with a plugin (POST /plugins/{name}/sessions).",
  clients: ["web", "mac"],
});

const marketplacesOperation = operation({
  id: "plugin.marketplace.list",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/marketplaces" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Plugins the workspace's marketplaces list [read]",
      description: "Each Claude Code marketplace (.claude-plugin/marketplace.json) the workspace added, or AgentSky's defaults when it added none, with each plugin's install source, workspace policy and whether it is installed.",
      responses: { "200": jsonResponse("OK", { type: "object", properties: { marketplaces: { type: "array", items: { type: "object", properties: { source: { type: "string" }, name: { type: "string" }, workspace: { type: "boolean" }, error: { type: "string" }, plugins: { type: "array", items: { type: "object", properties: { name: { type: "string" }, display_name: { type: ["string", "null"], description: "The manifest's displayName" }, description: { type: "string" }, version: { type: ["string", "null"] }, category: { type: ["string", "null"] }, source: { type: ["string", "null"] }, policy: { type: ["string", "null"] }, installed: { type: "boolean" }, enabled: { type: "boolean" } } } } } } } } })},
    },
  },
  agent: true,
  teach: "Browse the marketplaces plugins come from (GET /plugins/marketplaces).",
  clients: ["web", "mac"],
});

const addMarketplaceOperation = operation({
  id: "plugin.marketplace.add", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/marketplaces", invalid: "Send { source: \"github:owner/repo[/path][@ref]\" }." },
  scope: "write",
  effect: "create",
  input: z.object({ source: z.string().trim().min(1).max(500) }),
  surfaces: {
    openapi: {
      summary: "Add a marketplace [write, owner or admin]",
      description: "404 not_a_marketplace when the source has no .claude-plugin/marketplace.json; 424 source_unreachable when GitHub refuses it or cannot be reached.",
      body: { type: "object", required: ["source"], properties: { source: { type: "string", example: "github:anthropics/claude-code" } } },
      responses: { "201": jsonResponse("Added", { type: "object", properties: { source: { type: "string" }, name: { type: "string" }, plugins: { type: "array", items: { type: "object" } } } })},
    },
  },
  agent: true,
  teach: "Add a plugin marketplace (POST /plugins/marketplaces).",
  clients: ["web", "mac"],
});

const removeMarketplaceOperation = operation({
  id: "plugin.marketplace.remove", tier: "trust",
  host: "asteroids",
  http: { method: "DELETE", path: "/plugins/marketplaces", query: { source: text } },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Remove a marketplace [write, owner or admin]",
      parameters: [{ name: "source", in: "query", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("Removed", { type: "object", properties: { source: { type: "string" }, removed: { type: "boolean" } } })},
    },
  },
  agent: true,
  teach: "Remove a plugin marketplace (DELETE /plugins/marketplaces).",
  clients: ["web", "mac"],
});

const exportOperation = operation({
  id: "plugin.export",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/{name}/export", query: { format: text, target: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "export_plugin", title: "Export a plugin for Claude Code, Codex, Grok or any MCP client", input: { plugin_id: id("Plugin id from list_plugins, e.g. plugin:files, bundle:review-kit, skill:skl_…, mcp:<id>, app:gmail"), format: EXPORT_FORMAT, target: EXPORT_TARGET }, request: (a: Args): ToolRequest => ({ method: "GET", path: `/plugins/${seg(a.plugin_id)}/export`, workspace: a.workspace, query: a.target ? { target: a.target } : { format: a.format ?? "codex" } }) },
    openapi: {
      summary: "Export a plugin for Claude Code, Codex, Grok or any MCP client [read]",
      description: "One plugin, by the id GET /plugins shows, as the target platform's own package. `target` is `claude-code`, `codex`, `grok` or `mcp` " +
            "(`format=claude|codex|grok` is the older spelling; `target` wins). A core plugin (`plugin:files`, `plugin:artifacts`, `plugin:browser-use`) " +
            "points every target at AgentSky's MCP endpoint scoped to its tools (`/mcp?plugin=<id>`) with the person's API key from `AGENTSKY_API_KEY`, " +
            "so its permissions and metering apply wherever it runs; its package also carries `agentsky-plugin.json` (its tools with their allow / ask / deny " +
            "defaults, tier and requires), `AGENTS.md`, and for codex a `codex-config.toml` (`enabled_tools`, approval `prompt` with `approve` for allow tools). " +
            "`target=grok` adds `xai-remote-mcp.json`, the xAI Responses API `{type: mcp, server_url, server_label, allowed_tools, authorization}` tools " +
            "(allowed_tools only the allow tools, since the API asks no one). `target=mcp` writes `mcp.json` ({type: http, url, headers}), `cursor-mcp.json` " +
            "(Cursor's `env:VAR` interpolation), `acp-mcp-servers.json` (an ACP client's session/new mcpServers), the skills and AGENTS.md. `format=claude` (or `grok`, the same folder) writes a Claude Code plugin folder that " +
            "Grok installs as written: `.claude-plugin/plugin.json`, `skills/<name>/` and `.mcp.json` with each server `{type: http, url}`; an API-key " +
            "server sends its key as a bearer token read from the `<SERVER>_API_KEY` environment variable (`AGENTSKY_API_KEY` for AgentSky's own), which both expand when they start it. " +
            "`format=codex` writes a Codex portable plugin package: root `plugin.json` (with `extensions[\"com.openai\"].interface`), " +
            "`skills/<name>/` and root `mcp.json` (Agent Plugins 1.0.0: each server `{type: streamable-http, url}`) for the servers that need no key or " +
            "sign in with OAuth. A server that signs in with an API key, which a plugin cannot carry, is named instead in an `api-key-setup` onboarding " +
            "skill that adds it with `codex mcp add … --bearer-token-env-var`. No token is ever written. A bundle keeps its skills (its commands were " +
            "installed as skills) and remote MCP servers; a skill is one plugin; a custom MCP server is a plugin with that server. Apps, tools, chat " +
            "apps, Mac features and browser logins export the AgentSky plugin, AgentSky's own MCP server (API key) and help server, because Codex " +
            "reaches them only through it. Write each file to `path` under one folder (base64 when `encoding` is base64, made executable when `executable`). " +
            "400 invalid_request without `target=claude-code|codex|grok|mcp` or `format=codex|claude|grok`; 404 not_found for a bundle or MCP server the workspace has not added; 409 skill_empty for a skill " +
            "with no saved version.",
      parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" }, description: "Plugin id, e.g. bundle:review-kit, skill:skl_…, mcp:1a2b3c4d, app:gmail" },
            { name: "format", in: "query", required: false, schema: { type: "string", enum: ["codex", "claude", "grok"] } },
            { name: "target", in: "query", required: false, schema: { type: "string", enum: TARGETS } },
          ],
      responses: { "200": jsonResponse("The package", { type: "object", required: ["format", "target", "plugin_id", "name", "files"], properties: { format: { type: "string", enum: ["codex", "claude", "grok", "mcp"] }, target: { type: "string", enum: TARGETS }, plugin_id: { type: "string" }, name: { type: "string", description: "The package's kebab-case name" }, files: { $ref: "#/components/schemas/ExportFiles" } } })},
    },
  },
  agent: true,
  teach: "One plugin as a package (GET /plugins/{id}/export?target=claude-code|codex|grok|mcp; format=codex|claude|grok is the older spelling). " +
      "A core plugin (plugin:files, plugin:artifacts, plugin:browser-use) points every target at AgentSky's MCP endpoint scoped to its tools (/mcp?plugin=<id>) " +
      "with the key from AGENTSKY_API_KEY, and carries agentsky-plugin.json (tools with allow / ask / deny defaults), AGENTS.md and, for codex, codex-config.toml. " +
      "grok adds xai-remote-mcp.json (xAI Responses API mcp tools, only allow tools); mcp writes mcp.json, cursor-mcp.json and acp-mcp-servers.json. codex: a Codex portable package — root plugin.json, skills/<name>/ " +
      "and mcp.json (streamable-http servers that need no key or sign in with OAuth; an API-key server goes in an api-key-setup skill). claude and grok: " +
      "a Claude Code plugin folder Grok also installs — .claude-plugin/plugin.json, skills/<name>/ and .mcp.json, an API-key server reading its key " +
      "from the <SERVER>_API_KEY environment variable, which Claude Code and Grok expand when they start it. No token is ever included. Each file is {path, encoding: utf-8 | base64, content, " +
      "executable?}. A bundle keeps its skills and remote MCP servers, a skill is one plugin, a custom MCP server one plugin; apps, tools, chat " +
      "apps, Mac features and browser logins export the AgentSky plugin (AgentSky's MCP server, reached with an API key). Write each file under " +
      "one folder for Codex to install. 404 not_found for a bundle or MCP server the workspace has not added; 409 skill_empty for a skill with no version.",
  clients: ["web", "mac"],
});

const marketplaceFileOperation = operation({
  id: "plugin.marketplace.file",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/marketplace.json", query: { format: text, target: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "export_plugin_marketplace", title: "Export the workspace's plugins as a marketplace for Codex, Claude Code or Grok", input: { format: EXPORT_FORMAT, target: EXPORT_TARGET }, request: (a: Args): ToolRequest => ({ method: "GET", path: "/plugins/marketplace.json", workspace: a.workspace, query: a.target ? { target: a.target } : { format: a.format ?? "codex" } }) },
    openapi: {
      summary: "The workspace's plugins as a marketplace for Codex, Claude Code or Grok [read]",
      description: "`format=claude` or `grok` (the same folder): `.claude-plugin/marketplace.json` and Grok's `.grok-plugin/marketplace.json` and " +
            "`plugin-index.json`, every package as GET /plugins/{id}/export?format=claude writes it under `plugins/<name>/`; add it with " +
            "`claude plugin marketplace add <folder>` or `grok plugin marketplace add <folder>` (name the folder after `name`: Grok names a folder's " +
            "marketplace after it). `sky setup plugins` writes it and installs every plugin in each agent on the computer. " +
            "`format=codex`: a Codex marketplace root, `.agents/plugins/marketplace.json` listing each plugin with a local source (`./plugins/<name>`, policy AVAILABLE / " +
            "ON_INSTALL) and every plugin's package under `plugins/<name>/`, as GET /plugins/{id}/export writes it. It holds the AgentSky plugin, every " +
            "switched-on, unblocked bundle, every skill attached to new chats (not a bundle's) and every custom MCP server; `skipped` names what was " +
            "left out and why. Write the files under one folder and run `codex plugin marketplace add <folder>`. 400 invalid_request without " +
            "`format=codex|claude|grok` (or `target=claude-code|codex|grok`; `target=mcp` is 400, MCP clients have no marketplace); 413 export_too_large past 64 MB.",
      parameters: [{ name: "format", in: "query", required: false, schema: { type: "string", enum: ["codex", "claude", "grok"] } }, { name: "target", in: "query", required: false, schema: { type: "string", enum: ["claude-code", "codex", "grok"] } }],
      responses: {
            "200": jsonResponse("The marketplace", { type: "object", required: ["format", "target", "name", "files", "plugins", "skipped"], properties: {
              format: { type: "string", enum: ["codex", "claude", "grok"] },
              target: { type: "string", enum: ["claude-code", "codex", "grok"] },
              name: { type: "string", description: "The marketplace's name, agentsky-<workspace>" },
              files: { $ref: "#/components/schemas/ExportFiles" },
              plugins: { type: "array", items: { type: "object", properties: { plugin_id: { type: "string" }, name: { type: "string" } } } },
              skipped: { type: "array", items: { type: "object", properties: { plugin_id: { type: "string" }, reason: { type: "string" } } } },
            } }),
          },
    },
  },
  agent: true,
  teach: "The workspace's plugins as a marketplace root (GET /plugins/marketplace.json?format=codex|claude|grok): every package under plugins/<name>/ — " +
      "the AgentSky plugin, switched-on bundles, skills attached to new chats and custom MCP servers — with an index each agent reads " +
      "(codex: .agents/plugins/marketplace.json; claude and grok: .claude-plugin/marketplace.json and .grok-plugin/marketplace.json in one folder) " +
      "and what was left out in skipped. Write the files under a folder named after `name`, then add it: `codex plugin marketplace add <folder>` " +
      "and `codex plugin add <plugin>@<name>`, `claude plugin marketplace add <folder>` and `claude plugin install <plugin>@<name>`, or `grok plugin " +
      "marketplace add <folder>` and `grok plugin install <plugin> --trust`. On a computer with sky, `sky setup plugins` does all of it for every agent " +
      "installed. 413 export_too_large past 64 MB (export plugins one at a time with export_plugin).",
  clients: ["web", "mac"],
});

const agentTemplatesOperation = operation({
  id: "plugin.agent_template.list",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/{name}/agent-templates" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_agent_templates", title: "List a plugin's agent templates", input: { plugin_id: id("A plugin pack's id from list_plugins, e.g. bundle:review-kit") }, request: (a: Args): ToolRequest => ({ method: "GET", path: `/plugins/${seg(a.plugin_id)}/agent-templates`, workspace: a.workspace }) },
    sky: "plugins templates",
    openapi: {
      summary: "A plugin pack's agent templates [read]",
      description: "The agents a plugin pack ships (its agents/*.md), from its active revision, each as the agentsky/v1 manifest an agent is created from " +
        "with POST /agents/manifest?template=<ref>. Only for a pack the caller may use here: 404 not_found when it is not installed, 403 plugin_blocked, 409 plugin_off when switched off.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" }, description: "Plugin pack id, e.g. bundle:review-kit" }],
      responses: { "200": jsonResponse("OK", {
        type: "object",
        required: ["plugin_id", "revision", "templates"],
        properties: {
          plugin_id: { type: "string" },
          revision: { type: ["string", "null"], description: "The active revision the templates are read from" },
          templates: { type: "array", items: {
            type: "object",
            required: ["ref", "plugin_id", "name", "revision", "version", "description", "manifest"],
            properties: {
              ref: { type: "string", description: "bundle:<plugin>/<agent>@<revision>: pass as template to POST /agents/manifest" },
              plugin_id: { type: "string" },
              name: { type: "string" },
              revision: { type: "string" },
              version: { type: ["string", "null"], description: "The plugin's own version at that revision" },
              description: { type: "string" },
              manifest: ref("AgentManifest"),
            },
          } },
        },
      }) },
    },
  },
  agent: true,
  teach: "The agents a plugin pack ships (GET /plugins/{id}/agent-templates), from its active revision, each with a ref and the manifest an agent would be created from. " +
    "Create one with create_agent_from_manifest and template set to its ref; it is then an ordinary agent the person edits. Only for a pack added and switched on in the workspace.",
  clients: [],
});

const CATALOG_HIT = {
  type: "object",
  required: ["plugin_id", "name", "description", "ships", "tier", "price", "permission", "install", "installed", "enabled", "status"],
  properties: {
    plugin_id: { type: "string" }, name: { type: "string" }, description: { type: "string", description: "What it does, in one line" },
    ships: { type: "string", enum: ["core", "preinstalled", "optional"], description: "How it ships: core and preinstalled are installed and on; optional is installed by the workspace" },
    tier: { type: "string", enum: ["read", "write", "device", "trust"], description: "How much authority it needs, lowest first: read reads, write changes the person's own work, device acts on their device, trust moves money, shows a secret or changes access" },
    price: { type: "object", description: "What using it is metered at", properties: { display: { type: "string" }, unit: { type: ["string", "null"] }, amount: { type: ["number", "null"] }, kind: { type: "string", enum: ["free", "credits", "plan", "provider"] } } },
    permission: { type: "string", enum: ["allow", "ask", "deny"], description: "What an agent may do with it without a person, from its tier: allow runs, ask waits for the person's confirmation. A workspace or a person may set their own (GET /permissions?plugin=<id>)" },
    install: { type: "string", enum: ["allow", "ask"], description: "What having it here needs: allow when the workspace already has it, ask when it must be added, which is a person's answer" },
    installed: { type: "boolean" }, enabled: { type: "boolean" },
    status: { type: "string", enum: ["added", "needs_you", "off", "available"] },
  },
};

const catalogSearchOperation = operation({
  id: "plugin.catalog.search",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/catalog/search", query: { q: z.string().trim().min(1, "q says what you want to do").max(500), limit: z.string().regex(/^\d{1,2}$/, "limit is 1 to 50").optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "search_plugin_catalog", title: "Find a plugin for what you want to do", input: {
      query: z.string().trim().min(1).max(500).describe("What you want to do, in plain words: \"send an invoice\", \"read my calendar\", \"transcribe a call\""),
      limit: z.number().int().min(1).max(50).optional().describe("Default 10."),
      workspace: WORKSPACE,
    }, args: { query: "q" } },
    sky: "plugins search",
    openapi: {
      summary: "Search the whole plugin catalog by what you want to do [read]",
      description: "Every plugin the workspace could use, installed or not, ranked by how well its name and purpose fit `q`: its id, what it does, how it ships, its tier and the permission that follows from it, its price, and whether it is installed and enabled here. Nothing is installed or switched on by searching. A plugin a workspace admin blocked is left out. Add one with POST /plugins/{id}/add; an agent asks the person with POST /plugins/{id}/request.",
      tags: ["plugins"],
      parameters: [
        { name: "q", in: "query", required: true, schema: { type: "string", maxLength: 500 }, description: "What you want to do, in plain words" },
        { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50, default: 10 } },
      ],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["data", "unavailable"], properties: { data: { type: "array", items: CATALOG_HIT }, unavailable: { type: "array", description: "Sources that could not be read, so their absence is not mistaken for no match", items: { type: "object", properties: { source: { type: "string" }, message: { type: "string" } } } } } }) },
    },
  },
  agent: true,
  teach: "Find a plugin for what you want to do (GET /plugins/catalog/search): the whole catalog, installed or not, ranked by fit. Each hit has its id, what it does, how it ships (core, preinstalled or optional), its tier (read, write, device or trust) and permission (allow or ask), its price, and whether it is installed and enabled. Searching installs nothing and is always allowed. " +
    "When the task would go better with a plugin that is not installed or not enabled, tell the person which one and why, then ask for it with request_plugin: they get a card to confirm, and nothing is added until they do. Never work around a plugin that is off, and do not ask for one the search does not list: a workspace admin may have blocked it.",
  clients: [],
});

const checkOperation = operation({
  id: "plugin.check",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/check", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "check_plugin", title: "Check a plugin's MCP servers again", input: { plugin_id: id("Installed bundle id from list_plugins (bundle:<name>)") }, idempotent: true,
      request: (a: Args): ToolRequest => ({ method: "POST", path: `/plugins/${seg(a.plugin_id)}/check`, workspace: a.workspace }) },
    sky: "plugins check",
    openapi: {
      summary: "Probe an installed pack's remote MCP servers again [write]",
      description: "For bundle:<name>: each remote MCP server the install keeps is probed now with its bearer (initialize, then tools/list), and the result is saved " +
        "while that version is still active. Answers mcp_servers with check (ok, token_refused, needs_token, unverified, unreachable) and needs_you. " +
        "Use it after a token was fixed or a server came back. 404 when the pack is not installed here.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", { type: "object", properties: { name: { type: "string" }, mcp_servers: { type: "array", items: { type: "object", properties: { name: { type: "string" }, url: { type: "string" }, has_token: { type: "boolean" }, token_supplied_by: { type: ["string", "null"] }, check: { type: ["string", "null"] }, needs_you: { type: "boolean" } } } } } }) },
    },
  },
  agent: true,
  teach: "Probe an installed plugin pack's remote MCP servers again (POST /plugins/{id}/check), after the person fixed a token or a server came back; answers each server's check and whether it needs them.",
  clients: ["web", "mac"],
});

const viewReadOperation = operation({
  id: "plugin.view_read",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/{name}/views/{view}/read", invalid: "Send { session_id, capability }." },
  scope: "read",
  effect: "read",
  input: z.object({ session_id: z.string().trim().min(1).max(200), capability: z.enum(["session.read", "session.events.read"]) }).strict(),
  surfaces: {
    openapi: {
      summary: "One read for a scripted Plugin view, authorized on every read [read]",
      description: "The platform's half of a scripted view's bridge (F65). For bundle:<name>: the pack is installed in this workspace, switched on and not " +
        "blocked, and its active version has view `{view}`, scripted, declaring `capability`; the Session is in this workspace, the caller may view it, and " +
        "the pack is on for it. `session.read` answers the Session's id, title, lifecycle, archived and agent type; `session.events.read` its last 50 people's " +
        "and agent's messages, newest first, text only (2000 characters each; a listed viewer reads them as a listed viewer does). At most 64000 bytes. " +
        "403 capability_not_declared, plugin_disabled, plugin_blocked or plugin_off; 404 when the pack, view or Session is not one the caller may reach.",
      parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }, { name: "view", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", { type: "object", required: ["capability", "value"], properties: { capability: { type: "string" }, value: {} } }) },
    },
  },
  agent: false,
  teach: "One authorized read for a scripted Plugin view: the Session's record or its recent messages, for the view's own host.",
  clients: ["web", "mac"],
});

const devicePackageOperation = operation({
  id: "plugin.device_package.read",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/{name}/device-package", query: { platform: text, arch: text, contract: text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Describe a device plugin's signed package [read]",
      description: "The release of a closed device plugin (computer-use, browser-use, meetings) for this Mac's platform, arch and device-plugin contract: its version, the SHA-256 of its package, the release key id and Ed25519 signature over `agentsky-device-plugin\\n<id>\\n<version>\\n<sha256>\\n`, and a short-lived address to download the package from. The Mac installs it only after the digest and the signature check out against the keys it pins. 409 plugin_off while the workspace has the plugin switched off or uninstalled; 404 when no release fits; every answer is recorded as one metered download of the workspace.",
      parameters: [
        { name: "name", in: "path", required: true, schema: { type: "string" }, description: "The device plugin id: computer-use, browser-use or meetings" },
        { name: "platform", in: "query", required: true, schema: { type: "string", enum: ["darwin"] } },
        { name: "arch", in: "query", required: true, schema: { type: "string", enum: ["arm64", "x64"] } },
        { name: "contract", in: "query", required: true, schema: { type: "string" }, description: "The device-plugin contract version the app speaks" },
      ],
      responses: { "200": jsonResponse("The signed release", { type: "object", required: ["id", "version", "sha256", "key_id", "signature", "url"], properties: {
        id: { type: "string" }, version: { type: "string" }, sha256: { type: "string" }, key_id: { type: "string" }, signature: { type: "string", description: "Base64 Ed25519 signature" },
        url: { type: "string", description: "A short-lived download address for package.zip" }, size: { type: "integer", nullable: true },
      } }) },
    },
  },
  agent: false,
  teach: "The Mac app's own download of a closed device plugin's signed package (GET /plugins/{name}/device-package); an agent never installs code into a person's app.",
  clients: ["mac"],
});

const DRAFT_PROBLEM = { type: "object", properties: { path: { type: "string" }, message: { type: "string" } } };
const DRAFT_ANSWER = { type: "object", required: ["id", "task_id", "path", "revision", "problems", "effects"], properties: {
  id: { type: "string", description: "draft:<id>" }, task_id: { type: "string" }, path: { type: "string", description: "plugins/<name> in the task's files" },
  name: { type: "string", nullable: true }, status: { type: "string", enum: ["draft", "tested", "proposed", "installed"] },
  revision: { type: "string", description: "sha256:<hex> of the normalized content: the revision a test, a proposal and an install name" },
  problems: { type: "array", items: DRAFT_PROBLEM, description: "What to fix before it can be tested; empty when none" },
  effects: { type: "object", additionalProperties: { type: "string", enum: ["read", "write"] }, description: "Each tool's effect, derived from its operations" },
  created: { type: "boolean", description: "true when this call recorded a new revision" },
} };

const draftOperation = operation({
  id: "plugin.draft.create",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/drafts", invalid: "Send { task_id, path }." },
  scope: "write",
  effect: "create",
  input: z.object({ task_id: z.string().trim().min(1).max(200), path: z.string().trim().min(1).max(300) }).strict(),
  surfaces: {
    mcp: { name: "plugin_draft", title: "Draft a plugin from a folder in your task's files", input: {
      task_id: id("Task id (or a session id of the task) whose files hold the folder"),
      path: z.string().trim().min(1).max(300).describe("The folder: plugins/<name>") }, scope: "write", request: (a: Args): ToolRequest => ({ method: "POST", path: "/plugins/drafts", workspace: a.workspace, body: { task_id: a.task_id, path: a.path } }) },
    sky: "plugins draft",
    openapi: {
      summary: "Draft a plugin from a folder in a task's files [write]",
      description: "Reads the folder `path` (plugins/<name>) of the task's files, in the Claude Code plugin layout: `.claude-plugin/plugin.json` " +
            "(name, description, and `extensions[\"dev.agentsky\"].permissions.operations`), `skills/<name>/SKILL.md`, function-composition tools " +
            "`tools/<name>.json` (steps that call `METHOD /path` of this API or `app:<app>/<action>`, each listed in permissions.operations; " +
            "templates read only input, context and earlier steps) and `tests/samples.json`. Validates it and records a revision named by the " +
            "SHA-256 of its normalized content: drafting an unchanged folder answers the same revision. Problems are answered, not thrown; " +
            "fix them and draft again. Shell hooks (`hooks/hooks.json`) are refused; hook rules and sandbox-script tools are not accepted yet. " +
            "A draft is private to the person whose task it is: no session gets it and no plugin list shows it. Only a person installs a plugin.",
      body: { type: "object", required: ["task_id", "path"], properties: { task_id: { type: "string" }, path: { type: "string" } } },
      responses: { "200": jsonResponse("The draft and its current revision", DRAFT_ANSWER) },
    },
  },
  agent: true,
  teach: "Draft a plugin from a folder in your task's files (POST /plugins/drafts {task_id, path: plugins/<name>}): .claude-plugin/plugin.json " +
      "with name, description and extensions[\"dev.agentsky\"].permissions.operations; skills/<name>/SKILL.md; tools/<name>.json whose steps " +
      "call METHOD /path or app:<app>/<action>, each listed in permissions.operations. Answers the revision (sha256) and problems[] to fix, " +
      "then draft again. When a fix needs a tool or a permission, draft a plugin instead of saving a skill. You never install it: a person does.",
  clients: [],
});

const readDraftOperation = operation({
  id: "plugin.draft.read",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/drafts/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "plugin_draft_show", title: "Read one of your plugin drafts", input: { draft_id: id("Draft id (draft:<id>)") }, scope: "read", request: (a: Args): ToolRequest => ({ method: "GET", path: `/plugins/drafts/${seg(a.draft_id)}`, workspace: a.workspace }) },
    sky: "plugins draft show",
    openapi: {
      summary: "Read a plugin draft [read]",
      description: "The caller's own draft: its latest revision in full (definition, effects, problems) and every revision's digest. Any other draft is 404.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "draft:<id>" }],
      responses: { "200": jsonResponse("The draft", { type: "object", properties: {
        id: { type: "string" }, task_id: { type: "string" }, path: { type: "string" }, name: { type: "string" }, status: { type: "string" },
        revision: { type: "object", nullable: true, properties: { digest: { type: "string" }, definition: { type: "object" }, effects: { type: "object" }, problems: { type: "array", items: DRAFT_PROBLEM }, created_at: { type: "string" } } },
        revisions: { type: "array", items: { type: "object", properties: { digest: { type: "string" }, problems: { type: "integer" }, created_at: { type: "string" } } } },
        created_at: { type: "string" }, updated_at: { type: "string" },
      } }) },
    },
  },
  agent: true,
  teach: "Read one of your plugin drafts (GET /plugins/drafts/{id}): its latest revision, effects, problems and every revision's digest.",
  clients: [],
});

const TEST_RUN = { type: "object", properties: {
  id: { type: "string" }, draft_id: { type: "string" }, revision: { type: "string" },
  status: { type: "string", enum: ["running", "passed", "failed", "incomplete"], description: "passed only when every sample ran and passed" },
  results: { type: "array", items: { type: "object", properties: { sample: { type: "string" }, passed: { type: "boolean" }, skipped: { type: "string" }, reason: { type: "string" } } } },
  evidence: { type: "object", description: "Each sample's requests with resolved arguments (secrets redacted), the rehearsed writes, and sample problems" },
  created_at: { type: "string" }, finished_at: { type: "string", nullable: true },
} };

const testDraftOperation = operation({
  id: "plugin.draft.test",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/drafts/{id}/test", invalid: "Send { revision }." },
  scope: "write",
  effect: "create",
  input: z.object({ revision: z.string().trim().regex(/^sha256:[0-9a-f]{64}$/, "revision is the sha256:<hex> drafting answered") }).strict(),
  surfaces: {
    mcp: { name: "plugin_test", title: "Test one revision of your plugin draft", input: { draft_id: id("Draft id (draft:<id>)"), revision: z.string().trim().describe("The revision drafting answered (sha256:<hex>)") }, scope: "write", request: (a: Args): ToolRequest => ({ method: "POST", path: `/plugins/drafts/${seg(a.draft_id)}/test`, workspace: a.workspace, body: { revision: a.revision } }) },
    sky: "plugins test",
    openapi: {
      summary: "Test a plugin draft revision [write]",
      description: "Runs the samples of `tests/samples.json` against one revision of the caller's draft and keeps the run as evidence. A tool sample " +
            "(`{name, tool, input, expect}`) runs that tool as the caller: reads run under the caller's own grants, every write is resolved and " +
            "recorded with its final arguments and not sent. `expect` takes `contains` (text in the result), `calls` (operations it must call) and " +
            "`schema` (`type`, `required` keys). A prompt sample is recorded as skipped until the throwaway session is built, so a draft with one " +
            "tests `incomplete`. A revision with problems is 409 has_problems.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "draft:<id>" }],
      body: { type: "object", required: ["revision"], properties: { revision: { type: "string" } } },
      responses: { "200": jsonResponse("The test run", TEST_RUN) },
    },
  },
  agent: true,
  teach: "Test one revision of your plugin draft (POST /plugins/drafts/{id}/test {revision}): each tool sample runs that tool with writes " +
      "rehearsed, never sent. status passed only when every sample ran and passed; read failures in results[].reason, fix, draft again and test the new revision.",
  clients: [],
});

const readTestOperation = operation({
  id: "plugin.draft.test.read",
  host: "asteroids",
  http: { method: "GET", path: "/plugins/drafts/{id}/tests/{run}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "plugin_test_show", title: "Read a test run of your plugin draft", input: { draft_id: id("Draft id (draft:<id>)"), run_id: id("Test run id") }, scope: "read", request: (a: Args): ToolRequest => ({ method: "GET", path: `/plugins/drafts/${seg(a.draft_id)}/tests/${seg(a.run_id)}`, workspace: a.workspace }) },
    sky: "plugins test show",
    openapi: {
      summary: "Read a plugin draft's test run [read]",
      description: "One test run of the caller's draft: its revision, status, each sample's outcome and the evidence.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "run", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("The test run", TEST_RUN) },
    },
  },
  agent: true,
  teach: "Read a test run of your plugin draft (GET /plugins/drafts/{id}/tests/{run}).",
  clients: [],
});

const proposeDraftOperation = operation({
  id: "plugin.draft.propose",
  host: "asteroids",
  http: { method: "POST", path: "/plugins/drafts/{id}/propose", invalid: "Send { revision, target, note? }." },
  scope: "write",
  effect: "create",
  input: z.object({ revision: z.string().trim().regex(/^sha256:[0-9a-f]{64}$/, "revision is the sha256:<hex> drafting answered"), target: z.enum(["me", "workspace", "marketplace"]).default("me"), note: z.string().trim().max(500).optional() }).strict(),
  surfaces: {
    mcp: { name: "plugin_propose", title: "Propose a tested revision of your plugin draft to its person", input: { draft_id: id("Draft id (draft:<id>)"), revision: z.string().trim().describe("A revision with a passing test run (sha256:<hex>)"), target: z.enum(["me", "workspace", "marketplace"]).optional().describe("me: install for the person; the others are not available yet"), note: z.string().trim().max(500).optional().describe("One line for the card: why it helps") }, scope: "write", request: (a: Args): ToolRequest => ({ method: "POST", path: `/plugins/drafts/${seg(a.draft_id)}/propose`, workspace: a.workspace, body: { revision: a.revision, target: a.target ?? "me", ...(a.note ? { note: a.note } : {}) } }) },
    sky: "plugins propose",
    openapi: {
      summary: "Propose a plugin draft revision to its person [write]",
      description: "Asks the person whose task drafted it, with one question card in that task's chat and in Needs you: the name and description, " +
            "its skills, what each tool does (changes first), the latest passing test run, and for an update the permissions it adds. Buttons: " +
            "Install and Not now. Only the person answers. A repeat call answers the same card; after Install, the call that sees the answer " +
            "installs the revision as that person, once (`status: installed`), through the same activation transaction as any bundle. A revision " +
            "with no passing run is 409 untested. Only `target: me` is available; `workspace` and `marketplace` are 422 target_not_available. " +
            "No key installs an authored plugin directly: `POST /plugins/{id}/add` with a draft is 403 person_only.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "draft:<id>" }],
      body: { type: "object", required: ["revision"], properties: { revision: { type: "string" }, target: { type: "string", enum: ["me", "workspace", "marketplace"] }, note: { type: "string" } } },
      responses: { "200": jsonResponse("Where the proposal stands", { type: "object", required: ["draft_id", "revision", "target", "status"], properties: {
        draft_id: { type: "string" }, revision: { type: "string" }, target: { type: "string" },
        status: { type: "string", enum: ["proposed", "installed", "declined"], description: "proposed: the card waits for the person; end your turn" },
        call_id: { type: "string" }, plugin: { type: "object", properties: { name: { type: "string" }, active_revision: { type: "string" } } },
      } }) },
    },
  },
  agent: true,
  teach: "Propose a tested revision of your plugin draft (POST /plugins/drafts/{id}/propose {revision}): the person gets one card with " +
      "Install and Not now. status proposed: end your turn; their answer arrives as a message, then call propose again to finish. " +
      "status installed: it is theirs. You never install it yourself.",
  clients: [],
});

export const plugins = { draft: draftOperation, readDraft: readDraftOperation, testDraft: testDraftOperation, readTest: readTestOperation, proposeDraft: proposeDraftOperation, catalogSearch: catalogSearchOperation, devicePackage: devicePackageOperation, check: checkOperation, viewRead: viewReadOperation, agentTemplates: agentTemplatesOperation, complete: completeOperation, off: offOperation, request: requestOperation, shares: sharesOperation, share: shareOperation, unshare: unshareOperation, call: callOperation, answer: answerOperation, sessions: sessionsOperation, marketplaces: marketplacesOperation, addMarketplace: addMarketplaceOperation, removeMarketplace: removeMarketplaceOperation, export: exportOperation, marketplaceFile: marketplaceFileOperation };

export const PLUGIN_OPERATIONS: AnyOperation[] = [draftOperation, readDraftOperation, testDraftOperation, readTestOperation, proposeDraftOperation, catalogSearchOperation, devicePackageOperation, checkOperation, viewReadOperation, agentTemplatesOperation, completeOperation, offOperation, requestOperation, sharesOperation, shareOperation, unshareOperation, callOperation, answerOperation, sessionsOperation, marketplacesOperation, addMarketplaceOperation, removeMarketplaceOperation, exportOperation, marketplaceFileOperation];

export const PLUGINS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/plugins",
  operations: PLUGIN_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/plugins", reason: "Root and item routes read the request's Authorization header and raw query, mix a multipart upload with JSON, and two tools share one PATCH: the table has one tool per operation." },
    { method: "POST", path: "/plugins", reason: "Root and item routes read the request's Authorization header and raw query, mix a multipart upload with JSON, and two tools share one PATCH: the table has one tool per operation." },
    { method: "GET", path: "/plugins/{name}", reason: "Root and item routes read the request's Authorization header and raw query, mix a multipart upload with JSON, and two tools share one PATCH: the table has one tool per operation." },
    { method: "PATCH", path: "/plugins/{name}", reason: "Root and item routes read the request's Authorization header and raw query, mix a multipart upload with JSON, and two tools share one PATCH: the table has one tool per operation." },
    { method: "DELETE", path: "/plugins/{name}", reason: "Root and item routes read the request's Authorization header and raw query, mix a multipart upload with JSON, and two tools share one PATCH: the table has one tool per operation." },
    { method: "POST", path: "/plugins/{name}/add", reason: "Parses its own raw text body and forwards the caller's Authorization header." },
    { method: "PUT", path: "/plugins/{name}/policy", reason: "Wrapped in the deprecated-bare-name notice and dispatches on the name's form." },
    { method: "GET", path: "/plugins/{name}/revisions", reason: "Reads and writes through the skills surface with its own credential and body handling (the *Answer functions in plugins/legacy)." },
    { method: "POST", path: "/plugins/{name}/revisions", reason: "Reads and writes through the skills surface with its own credential and body handling (the *Answer functions in plugins/legacy)." },
    { method: "GET", path: "/plugins/{name}/revisions/{revisionId}", reason: "Reads and writes through the skills surface with its own credential and body handling (the *Answer functions in plugins/legacy)." },
    { method: "DELETE", path: "/plugins/{name}/revisions/{revisionId}", reason: "Reads and writes through the skills surface with its own credential and body handling (the *Answer functions in plugins/legacy)." },
    { method: "GET", path: "/plugins/{name}/revisions/{revisionId}/content", reason: "Reads and writes through the skills surface with its own credential and body handling (the *Answer functions in plugins/legacy)." },
  ],
});

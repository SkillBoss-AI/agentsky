// Agent specs. Creating one makes a spec only; sessions are created through POST /sessions.
import { z } from "zod";
import { REASONING_EFFORT_VALUES } from "../reasoning-efforts";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse, SECRET_RETENTION } from "./wording";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const seg = encodeURIComponent;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const wrap = (key: string, itemRef: string) => ({
  type: "object",
  required: [key],
  properties: { [key]: ref(itemRef) },
});

const idParam = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string" },
  description: "The agent id (agent_…)",
};

const list = (key: string, itemRef: string, extra: Record<string, object> = {}) => ({
  type: "object",
  required: [key],
  properties: { [key]: { type: "array", items: ref(itemRef) }, ...extra },
});



const listOperation = operation({
  id: "agent.list",
  host: "asteroids",
  http: { method: "GET", path: "/agents" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "agent list",
    openapi: {
      summary: "List agents in the resolved universe [read]",
      responses: { "200": jsonResponse("OK", list("agents", "AgentSummary"))},
    },
  },
  agent: true,
  teach: "The workspace's agent specs (GET /agents).",
  clients: ["web", "mac"],
});

const createOperation = operation({
  id: "agent.create",
  host: "asteroids",
  http: { method: "POST", path: "/agents", body: "optional" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "create_agent", title: "Create an agent", input: {
      name: z.string().trim().min(1).max(200),
      agentType: z.string().trim().min(1).max(100).optional().describe("Engine, e.g. claude_code or codex"),
      llm: z.string().trim().min(1).max(200).optional().describe("Model id"),
      prompt: z.string().max(200_000).optional().describe("The agent's instructions"),
      description: z.string().max(2000).optional(),
      spec: z.record(z.string(), z.unknown()).optional().describe("Any other documented field of POST /agents, such as capabilities or mcpServers") }, scope: "read", request: (a: Args): ToolRequest => ({ method: "POST", path: "/agents", workspace: a.workspace, body: { ...(a.spec as object | undefined), name: a.name, agentType: a.agentType, llm: a.llm, prompt: a.prompt, description: a.description } }) },
    sky: "agent create",
    openapi: {
      summary: "Create an agent [write]",
      description: "An agent is a reusable configuration — engine, prompt, capabilities, secrets. " +
            "Every field is optional: an empty body creates the default pi agent with no " +
            "built-in capabilities (capabilities are explicit opt-in; unknown ids → 400). A field this schema does not list " +
            "→ 400 invalid_request naming it, never silently dropped. " +
            "The response's `id` (agent_…) is the agent's only address. One agent can run " +
            "many sessions; creating the agent provisions nothing — session creation provisions the pod " +
            "by default (POST /v1/sessions supports deferred provisioning). Optional Idempotency-Key safely replays the original " +
            "201 response within the same user and universe; changing the body with the " +
            "same key returns 409 idempotency_conflict. Keys do not expire.",
      parameters: [{
            name: "Idempotency-Key", in: "header", required: false,
            schema: { type: "string", minLength: 1, maxLength: 200, pattern: "^[!-~]+$" },
            description: "A unique key for this creation attempt. Preserve the key and body when retrying.",
          }],
      body: { $ref: "#/components/schemas/CreateAgent" },
      responses: { "201": jsonResponse("Created", wrap("agent", "AgentDetail"))},
    },
  },
  agent: true,
  teach: "Create a saved agent (POST /agents) that start_session can then start. describe_api lists the remaining optional fields; put them in spec.",
  clients: ["web", "mac"],
});

const readOperation = operation({
  id: "agent.read",
  host: "asteroids",
  http: { method: "GET", path: "/agents/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "get_agent", title: "Read an agent", input: { agent_id: id("Agent id from list_agents") }, args: { agent_id: "id" } },
    sky: "agent show",
    openapi: {
      summary: "Agent detail [read]",
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", wrap("agent", "AgentDetail"))},
    },
  },
  agent: true,
  teach: "One saved agent's full spec (GET /agents/{id}): engine, model, prompt, capabilities.",
  clients: ["web", "mac"],
});

const updateOperation = operation({
  id: "agent.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/agents/{id}" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "update_agent", title: "Edit an agent", input: {
      agent_id: id("Agent id (agent_…)"),
      name: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(500).optional(),
      prompt: z.string().max(100_000).optional().describe("The agent's instructions to itself (the user prompt layer); saved as a new prompt version"),
      instructions: z.array(z.object({ name: z.string().min(1).max(200), content: z.string() })).optional().describe("Instruction files ({name: \"style.md\", content}) the agent's sessions get from their next start; replaces the list, [] clears; system.md is the platform's and is kept"),
      custom_data: z.array(z.record(z.string(), z.unknown())).optional().describe("Data sources the agent declares ({id, name, kind, scope?, description?, uri?, config?}); replaces the list, [] clears"),
      engine: z.string().trim().min(1).max(64).optional().describe("agentType, e.g. CLAUDE_CODE, CODEX, HERMES"),
      model: z.string().trim().min(1).max(256).optional().describe("llm, e.g. anthropic/claude-sonnet-4-5"),
      reasoning_effort: z.enum(REASONING_EFFORT_VALUES as unknown as [string, ...string[]]).nullable().optional().describe("null clears the pin"),
      plugins_off: z.array(z.string().trim().min(3).max(220)).max(200).optional().describe("Plugin ids from list_plugins switched off for this agent, e.g. [\"app:gmail\", \"tool:exa.web\"]"),
    }, scope: "read", noWorkspace: true, request: (a: Args): ToolRequest => ({
      method: "PATCH",
      path: `/agents/${seg(a.agent_id)}`,
      body: {
        ...(a.name !== undefined ? { displayName: a.name } : {}),
        ...(a.description !== undefined ? { description: a.description } : {}),
        ...(a.prompt !== undefined ? { prompt: a.prompt } : {}),
        ...(a.instructions !== undefined ? { instructions: a.instructions } : {}),
        ...(a.custom_data !== undefined ? { customData: a.custom_data } : {}),
        ...(a.engine !== undefined ? { agentType: a.engine } : {}),
        ...(a.model !== undefined ? { llm: a.model } : {}),
        ...(a.reasoning_effort !== undefined ? { reasoningEffort: a.reasoning_effort } : {}),
        ...(a.plugins_off !== undefined ? { pluginsOff: a.plugins_off } : {}),
      },
    }) },
    openapi: {
      summary: "Update the agent's settings [write]",
      description: "Omitted fields preserved; capabilities replaced whole (explicit [] revokes all; " +
            "effective on the next capability call, no restart); metadata key-merged " +
            "(null deletes a key); name, description, prompt, instructions and customData are checked as on create, " +
            "and a changed prompt is saved as a new prompt version; a field this schema does not list → 400 invalid_request " +
            "naming it (never silently dropped); optional expectedVersion → 409 version_conflict on mismatch.",
      parameters: [idParam],
      body: { $ref: "#/components/schemas/PatchAgent" },
      responses: { "200": jsonResponse("OK", wrap("agent", "AgentDetail"))},
    },
  },
  agent: true,
  teach: "Change an agent's name, description, prompt, instruction files, custom data, engine (agentType, e.g. CLAUDE_CODE, CODEX), model (llm), reasoning effort or the plugins switched off for it, as the Library's agent folder does (PATCH /agents/{id}). " +
      "Only the fields you pass change; a model must run on the engine. instructions, custom_data and plugins_off each replace the agent's whole list ([] clears); set_plugin_off switches one plugin. " +
      "An unknown field is refused, naming it. To change many fields at once, or any field update_agent does not take, use export_agent_manifest and apply_agent_manifest. list_agents shows ids.",
  clients: ["web", "mac"],
});

const deleteOperation = operation({
  id: "agent.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/agents/{id}" },
  scope: "admin",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "delete_agent", title: "Delete an agent", input: { agent_id: id("Agent id") }, idempotent: true, args: { agent_id: "id" } },
    sky: "agent destroy",
    openapi: {
      summary: "Delete the agent — only with zero live sessions (409 agent_has_sessions) [admin]",
      description: "An agent that never had a session is deleted (outcome deleted). One whose sessions were all deleted is archived " +
            "instead (outcome archived), so their history keeps naming it: it stays readable, is listed with archived: true, " +
            "and starts no new sessions — the same state POST /agents/{id}/archive leaves.",
      parameters: [idParam],
      responses: {
            "200": jsonResponse("OK", {
              type: "object",
              required: ["ok", "outcome"],
              properties: { ok: { type: "boolean", enum: [true] }, outcome: { type: "string", enum: ["deleted", "archived"] } },
            }),
          },
    },
  },
  agent: true,
  teach: "Delete a saved agent, as the agent's Delete button does (DELETE /agents/{id}). Only with no live sessions (409 agent_has_sessions). One whose sessions were all deleted is archived instead so their history keeps naming it. Only when the person asked.",
  clients: ["web", "mac"],
});

const archiveOperation = operation({
  id: "agent.archive",
  host: "asteroids",
  http: { method: "POST", path: "/agents/{id}/archive", body: "ignored" },
  scope: "admin",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "archive_agent", title: "Archive an agent", input: { agent_id: id("Agent id (agent_…)") }, scope: "read", noWorkspace: true, args: { agent_id: "id" } },
    sky: "agent archive",
    openapi: {
      summary: "Archive the agent — read-only, sessions keep running, new sessions rejected [admin]",
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", wrap("agent", "AgentDetail"))},
    },
  },
  agent: true,
  teach: "Archive an agent: its chats stay readable and it starts no new ones, as the Library's ⋯ menu does (POST /agents/{id}/archive).",
  clients: ["web", "mac"],
});

const putPromptOperation = operation({
  id: "agent.prompt.put",
  host: "asteroids",
  http: { method: "PUT", path: "/agents/{id}/prompt" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    openapi: {
      summary: "Save the user prompt layer; applies to sessions started after the save [write]",
      description: "Pass expectedVersion from the agent promptVersion to reject a stale save with 409 version_conflict. Null expects no saved prompt. Omit for legacy unconditional saves.",
      parameters: [idParam],
      body: { $ref: "#/components/schemas/PutPrompt" },
      responses: { "200": jsonResponse("OK", ref("PromptUpdateResult"))},
    },
  },
  agent: true,
  teach: "Replace an agent's prompt, as a new version (PUT /agents/{id}/prompt).",
  clients: ["web", "mac"],
});

const versionsOperation = operation({
  id: "agent.prompt.versions",
  host: "asteroids",
  http: { method: "GET", path: "/agents/{id}/prompt/versions" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Prompt version history [read]",
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", list("versions", "PromptVersion"))},
    },
  },
  agent: true,
  teach: "An agent's prompt versions (GET /agents/{id}/prompt/versions).",
  clients: ["web", "mac"],
});

const secretsOperation = operation({
  id: "agent.secret.list",
  host: "asteroids",
  http: { method: "GET", path: "/agents/{id}/secrets" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    sky: "secrets list",
    openapi: {
      summary: "Declared secret keys + set/unset — never values [read]",
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", list("secrets", "SecretKey"))},
    },
  },
  agent: true,
  teach: "An agent's secret names and whether each is set, never values (GET /agents/{id}/secrets).",
  clients: ["web", "mac"],
});

const setSecretOperation = operation({
  id: "agent.secret.set", tier: "trust",
  host: "asteroids",
  http: { method: "PUT", path: "/agents/{id}/secrets/{key}" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: { name: "set_agent_secret", title: "Set an agent's secret", input: { agent_id: id("Agent id"), key: id("Declared secret name"), value: z.string().min(1).max(10000), description: z.string().max(500).optional() }, strict: true, idempotent: true, noWorkspace: true, args: { agent_id: "id" } },
    sky: "secrets set",
    openapi: {
      summary: "Set a declared secret's value (write-only) [write]",
      parameters: [idParam, { name: "key", in: "path", required: true, schema: { type: "string" } }],
      body: { $ref: "#/components/schemas/PutSecret" },
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: `Set the value of a secret the agent declares, as the agent's Accounts form does (PUT /agents/{id}/secrets/{key}). Write-only: it is never read back. Only with a value the person gave you. ${SECRET_RETENTION("value")}`,
  clients: ["web", "mac"],
});

const unsetSecretOperation = operation({
  id: "agent.secret.unset",
  host: "asteroids",
  http: { method: "DELETE", path: "/agents/{id}/secrets/{key}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: {
    mcp: { name: "unset_agent_secret", title: "Unset an agent's secret", input: { agent_id: id("Agent id"), key: id("Declared secret name") }, idempotent: true, noWorkspace: true, args: { agent_id: "id" } },
    sky: "secrets unset",
    openapi: {
      summary: "Unset a secret [write]",
      parameters: [idParam, { name: "key", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": jsonResponse("OK", ref("Ok"))},
    },
  },
  agent: true,
  teach: "Clear a secret's value on an agent, as the agent's Accounts form does (DELETE /agents/{id}/secrets/{key}).",
  clients: ["web", "mac"],
});

const MANIFEST_DOC = "An agentsky/v1 manifest is the agent's whole definition: apiVersion \"agentsky/v1\", name, and one key per POST /agents field " +
  "(metadata aside), validated the same way. A key left out is that field's default, so start from GET /agents/{id}/manifest. " +
  "An unknown key is refused with 400 invalid_request naming it; error.issues lists every wrong field with its path (e.g. mcpServers.0.url).";
const manifestResult = jsonResponse("OK", {
  type: "object",
  required: ["agent", "manifest", "version", "changes", "applied"],
  properties: {
    agent: ref("AgentDetail"),
    manifest: ref("AgentManifest"),
    version: { type: "integer", description: "The agent version after the call; pass it as expected_version to the next apply." },
    changes: {
      type: "array",
      description: "Each field whose value the call changed (or would change, on a dry run), with its value before and after; [] when the agent already is what the manifest declares.",
      items: { type: "object", required: ["field", "before", "after"], properties: { field: { type: "string" }, before: {}, after: {} } },
    },
    applied: { type: "boolean", description: "false on a dry run and when nothing changed." },
  },
});

const exportManifestOperation = operation({
  id: "agent.manifest.read",
  host: "asteroids",
  http: { method: "GET", path: "/agents/{id}/manifest" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "export_agent_manifest", title: "Read an agent as a manifest", input: { agent_id: id("Agent id (agent_…)") }, args: { agent_id: "id" } },
    sky: "agent export",
    openapi: {
      summary: "Export an agent as a manifest [read]",
      description: `${MANIFEST_DOC} The answer holds every field the agent declares, defaults included, and leaves out the ones that are unset; applying it back changes nothing.`,
      parameters: [idParam],
      responses: { "200": jsonResponse("OK", {
        type: "object",
        required: ["manifest", "version"],
        properties: {
          manifest: ref("AgentManifest"),
          version: { type: "integer", description: "The agent version the manifest was read at; pass it as expected_version to apply." },
        },
      }) },
    },
  },
  agent: true,
  teach: "An agent's whole definition as an agentsky/v1 manifest: engine, model, prompt, instruction files, skills, MCP servers, hooks, plugins switched off, policies and identity (GET /agents/{id}/manifest), with the version it was read at. " +
    "Edit it and pass it to apply_agent_manifest to change the agent, or to create_agent_from_manifest to make a new agent like it. list_agents shows ids.",
  clients: [],
});

const applyManifestOperation = operation({
  id: "agent.manifest.apply",
  host: "asteroids",
  http: {
    method: "PUT",
    path: "/agents/{id}/manifest",
    query: {
      dry_run: z.enum(["true", "false"], { message: "dry_run is true or false" }).transform((value) => value === "true").optional(),
      expected_version: z.string().regex(/^[1-9]\d{0,9}$/, "expected_version is the version GET /agents/{id}/manifest answered").transform(Number).optional(),
    },
  },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: {
    mcp: {
      name: "apply_agent_manifest",
      title: "Make an agent what a manifest declares",
      input: {
        agent_id: id("Agent id (agent_…)"),
        manifest: z.record(z.string(), z.unknown()).describe("The whole manifest, with apiVersion \"agentsky/v1\" and name; start from export_agent_manifest"),
        dry_run: z.boolean().optional().describe("true answers the changes without writing them"),
        expected_version: z.number().int().min(1).optional().describe("The version export_agent_manifest answered; refused with version_conflict if the agent changed since"),
      },
      noWorkspace: true,
      request: (a: Args): ToolRequest => ({
        method: "PUT",
        path: `/agents/${seg(a.agent_id)}/manifest`,
        ...(a.dry_run !== undefined || a.expected_version !== undefined ? { query: {
          ...(a.dry_run !== undefined ? { dry_run: a.dry_run ? "true" : "false" } : {}),
          ...(a.expected_version !== undefined ? { expected_version: a.expected_version } : {}),
        } } : {}),
        body: a.manifest,
      }),
    },
    sky: "agent apply",
    openapi: {
      summary: "Apply a manifest to an agent; answers what changed [write]",
      description: `${MANIFEST_DOC} Only the fields that differ are written, in one update through the same function and checks as PATCH /agents/{id} ` +
        "(an engine change included); applying the same manifest again writes nothing and answers changes: []. harness is chosen at create and cannot change here. " +
        "A field the agent already holds unchanged is accepted even where a newer check would refuse it, so an exported manifest always applies back.",
      parameters: [
        idParam,
        { name: "dry_run", in: "query", required: false, schema: { type: "string", enum: ["true", "false"] }, description: "true answers the changes without writing them." },
        { name: "expected_version", in: "query", required: false, schema: { type: "integer", minimum: 1 }, description: "The version GET answered; 409 version_conflict when the agent changed since." },
      ],
      body: ref("AgentManifest"),
      responses: { "200": manifestResult },
    },
  },
  agent: true,
  teach: "Make an agent what an agentsky/v1 manifest declares (PUT /agents/{id}/manifest). The manifest is the whole agent: a field left out goes back to its default, so start from export_agent_manifest. " +
    "Only changed fields are written, under the same checks as update_agent; the answer lists each change with its value before and after, and applying it again changes nothing. " +
    "dry_run: true shows the changes without writing them; expected_version refuses if the agent changed since you read it. Unknown fields are refused, and error.issues names each wrong field.",
  clients: [],
});

const createFromManifestOperation = operation({
  id: "agent.manifest.create",
  host: "asteroids",
  http: {
    method: "POST",
    path: "/agents/manifest",
    body: "optional",
    query: {
      template: z.string().regex(/^(?:bundle:)?[a-z0-9-]{1,64}\/[a-z0-9-]{1,64}(?:@[A-Za-z0-9_-]{1,64})?$/, "template is bundle:<plugin>/<agent>[@<revision>], as GET /plugins/{id}/agent-templates lists it").optional(),
    },
  },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: {
    mcp: {
      name: "create_agent_from_manifest",
      title: "Create an agent from a manifest or a plugin's agent template",
      input: {
        manifest: z.record(z.string(), z.unknown()).optional().describe("The manifest, with apiVersion \"agentsky/v1\" and name; with template, only the fields to set over the template's"),
        template: z.string().optional().describe("A plugin's agent template, bundle:<plugin>/<agent>[@<revision>] from list_agent_templates; without @revision, the plugin's active revision"),
      },
      idempotent: false,
      request: (a: Args): ToolRequest => ({ method: "POST", path: "/agents/manifest", workspace: a.workspace, ...(a.template ? { query: { template: a.template } } : {}), body: a.manifest ?? {} }),
    },
    sky: "agent apply",
    openapi: {
      summary: "Create an agent from a manifest [write]",
      description: `${MANIFEST_DOC} Creates the agent through the same function and checks as POST /agents and answers with the fields the manifest set. ` +
        "With ?template=bundle:<plugin>/<agent>[@<revision>] the agent is made from that plugin's agent template (GET /plugins/{id}/agent-templates): " +
        "only someone who may use the plugin in the workspace may (404 not_found when it is not installed, 403 plugin_blocked, 409 plugin_off when switched off, " +
        "404 template_not_found); the body is optional and sets fields over the template's; the agent records the plugin, template name and revision as `template`, " +
        "returned by GET /agents/{id} and the export, and its first change afterwards marks `template.modified`. A later plugin revision never changes the agent. " +
        "An optional Idempotency-Key replays the first agent for the same body (and template revision).",
      parameters: [{
        name: "Idempotency-Key", in: "header", required: false,
        schema: { type: "string", minLength: 1, maxLength: 200, pattern: "^[!-~]+$" },
        description: "A unique key for this creation attempt. Preserve the key and body when retrying.",
      }, {
        name: "template", in: "query", required: false, schema: { type: "string" },
        description: "A plugin's agent template, bundle:<plugin>/<agent>[@<revision>]; without @revision, the plugin's active revision.",
      }],
      bodyRequired: false,
      body: ref("AgentManifest"),
      responses: { "201": { ...manifestResult, description: "Created" } },
    },
  },
  agent: true,
  teach: "Create the agent an agentsky/v1 manifest declares (POST /agents/manifest). Only apiVersion and name are required; every other field has its default. " +
    "To make an agent like another, read it with export_agent_manifest, change the name and what differs, and create from that. " +
    "To make one from a plugin's agent template, pass template (bundle:<plugin>/<agent>[@<revision>] from list_agent_templates) and, in manifest, only the fields to change; " +
    "the agent records where it came from as template. The answer is the agent, its manifest and the fields the manifest set.",
  clients: [],
});

export const agents = { list: listOperation, create: createOperation, read: readOperation, update: updateOperation, delete: deleteOperation, archive: archiveOperation, putPrompt: putPromptOperation, versions: versionsOperation, secrets: secretsOperation, setSecret: setSecretOperation, unsetSecret: unsetSecretOperation, exportManifest: exportManifestOperation, applyManifest: applyManifestOperation, createFromManifest: createFromManifestOperation };

export const AGENT_OPERATIONS: AnyOperation[] = [listOperation, createOperation, readOperation, updateOperation, deleteOperation, archiveOperation, putPromptOperation, versionsOperation, secretsOperation, setSecretOperation, unsetSecretOperation, exportManifestOperation, applyManifestOperation, createFromManifestOperation];

export const AGENTS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/agents",
  operations: AGENT_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/agents/{id}/avatar.png", reason: "Binary: answers image bytes, with no caller for route() to resolve on a public avatar." },
    { method: "PUT", path: "/agents/{id}/avatar", reason: "Binary: reads an image upload from the request's form or stream, not a JSON input." },
    { method: "DELETE", path: "/agents/{id}/avatar", reason: "Shares its file and credential rule with the binary PUT on the same route." },
    { method: "POST", path: "/agents/{id}/invite", reason: "Builds the install URL from the request's own origin, and a route() handler has no request." },
    { method: "GET", path: "/agents/{id}/messages", reason: "Permanently gone: answers 410 and points at /sessions/{id}/events; nothing to project." },
    { method: "POST", path: "/agents/{id}/messages", reason: "Permanently gone: answers 410 and points at /sessions/{id}/events; nothing to project." },
    { method: "POST", path: "/agents/{id}/publish", reason: "Reads a size-limited stream with readProductBody, which needs the request." },
    { method: "DELETE", path: "/agents/{id}/publish", reason: "Part of the product surface in openapi-products, moved with POST on the same route." },
  ],
});

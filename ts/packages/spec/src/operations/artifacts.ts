// Artifacts. Only the plain JSON routes an MCP tool forwards to are here; every other route under /artifacts is recorded below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";
import { artifactBundle, BUNDLE_TEACH } from "./portable-bundles";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};
const ARTIFACT = { id: "The artifact id" };

const pageBackendSchema = { type: "object", required: ["spends_owner_credits", "confirmed", "spend", "collections"], properties: {
  spends_owner_credits: { type: "boolean" },
  notice: { type: ["string", "null"] },
  confirmed: { type: "boolean" },
  run_cost: { type: ["object", "null"], properties: { max_cents_per_message: { type: "integer" }, agents: { type: "array", items: { type: "string" } }, apis: { type: "array", items: { type: "string" } } } },
  spend: { type: "object", properties: { limit_cents: { type: "integer" }, spent_cents: { type: "integer" }, paused: { type: "boolean" } } },
  collections: { type: "array", items: { type: "string" } },
  visitor_sessions: { type: "array", items: { type: "object", properties: { session_id: { type: "string" }, agent: { type: "string" }, created_at: { type: "string" }, last_used_at: { type: "string" }, spent_cents: { type: "integer" } } } },
} } as const;

/** The body of POST /artifacts/{id}/comments. */
export const artifactCommentInput = z.object({
  text: z.string().trim().min(1).max(4000),
  base_version: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  parent_id: z.string().min(1).max(200).nullable().default(null),
  target: z.string().trim().min(1).max(500).optional(),
}).strict();

/** The body of PUT /artifacts/{id}/comments/{commentId}/resolution. */
export const artifactResolutionInput = z.object({
  resolved: z.boolean(),
  base_version: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  base_resolution_version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).max(Number.MAX_SAFE_INTEGER - 1),
}).strict();

const listQuery = z.string().optional();

const list = operation({
  id: "artifact.list",
  host: "asteroids",
  http: { method: "GET", path: "/artifacts", query: { task_id: listQuery, origin: listQuery, limit: listQuery, cursor: listQuery, q: listQuery, visibility: listQuery, scope: listQuery, folder: listQuery, kind: listQuery, include: listQuery } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: {
      name: "list_adopted_artifacts", title: "List canonical owner files",
      input: { origin: z.enum(["consumer_adopted", "execution"]).optional(), limit: z.number().int().min(1).max(50).optional(), cursor: z.string().optional(), q: z.string().max(120).optional(), visibility: z.enum(["all", "only_me", "public"]).optional(), scope: z.string().regex(/^(all|mine|workspace:[a-f0-9]{64})$/).optional(), folder: z.enum(["artifacts", "meetings"]).optional(), kind: z.literal("design_system").optional() },
      noWorkspace: true, strict: true,
      request: (a) => ({ method: "GET", path: "/artifacts", query: { origin: "consumer_adopted", ...a } as Record<string, string | number | boolean | undefined> }),
    },
    openapi: {
      summary: "List the workspace's artifacts [read]",
      description: "Without origin, the existing task/workspace list and wire shape stay unchanged. Explicit origin=consumer_adopted selects active adopted owner files; origin=execution selects private service-generated meeting notes with can_edit=false. Both use current policy/credential grants and bounded SQL pagination. Sort updated_at/source.id descending; opaque cursor binds actor, ceiling and filters, not limit. Each row cursor supports consuming a prefix. No URL shared-token discovery. Answers 503 not_migrated until the platform artifact tables exist.",
      tags: ["artifacts"],
      parameters: [
        { name: "task_id", in: "query", required: false, schema: { type: "string" } },
        { name: "origin", in: "query", required: false, schema: { enum: ["consumer_adopted", "execution"] } },
        { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 50, default: 50 } },
        { name: "cursor", in: "query", required: false, schema: { type: "string" } },
        { name: "q", in: "query", required: false, schema: { type: "string", maxLength: 120 } },
        { name: "visibility", in: "query", required: false, schema: { enum: ["all", "only_me", "public"] } },
        { name: "scope", in: "query", required: false, schema: { type: "string", pattern: "^(all|mine|workspace:[a-f0-9]{64})$" } },
        { name: "folder", in: "query", required: false, schema: { enum: ["artifacts", "meetings"] } },
        { name: "kind", in: "query", required: false, schema: { type: "string", enum: ["design_system"] } },
        { name: "include", in: "query", required: false, description: "todos adds each artifact's to-dos from its entry file, and owned: whether the caller owns its task.", schema: { type: "string", enum: ["todos"] } },
      ],
      responses: {
        "200": jsonResponse("Unchanged task list, explicitly requested adopted owner list or private execution-note list", { oneOf: [{ type: "object", required: ["artifacts"], properties: { artifacts: { type: "array", items: ref("Artifact") } } }, { type: "object", required: ["artifacts", "total", "next_cursor"], properties: { artifacts: { type: "array", items: { oneOf: [ref("AdoptedArtifactSummary"), ref("ExecutionArtifactSummary")] } }, total: { type: "integer", minimum: 0 }, next_cursor: { type: ["string", "null"] } } }] }),
        default: ERROR_RESPONSE,
      },
    },
  },
  agent: true,
  teach: "List canonical private files through the existing origin filter: consumer_adopted (default) selects explicitly adopted active owner resources; execution selects service-generated meeting notes with task_id=null, run_id and can_edit=false. Generated body edits and public sharing are unavailable; existing private readers/history, comments, policy and delete use current authority. Uses real current credential ceilings and policy grants, with SQL pagination and live total. Task listing stays separate. Cursor binds actor/ceiling/filters and each row carries a cursor for prefix consumption; shared URL capabilities never expand discovery. scope workspace uses the original 64-hex workspace key, not a display name.",
  clients: ["web", "mac"],
});

const comments = operation({
  id: "artifact.comments.list",
  host: "asteroids",
  http: { method: "GET", path: "/artifacts/{id}/comments" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_artifact_comments", title: "Read private artifact discussion", input: { artifact_id: id("Artifact id") }, args: { artifact_id: "id" }, noWorkspace: true },
    openapi: {
      summary: "Read an artifact's private threaded discussion [read]", tags: ["artifacts"], params: ARTIFACT,
      description: "Returns entries in append order, with parent_id null for roots (including historical flat entries). Replies reference an entry in the same artifact and viewed revision. Reading does not publish or start an agent. Public share links do not grant discussion access.",
      responses: { "200": jsonResponse("OK", { type: "object", properties: { comments: { type: "array", items: ref("ArtifactComment") } } }), default: ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: "Read an artifact's private discussion (GET /artifacts/{id}/comments), in append order. parent_id is null for roots; replies reference a comment in the same artifact and viewed revision. Public share links do not grant discussion access. Does not publish or start an agent.",
  clients: ["web", "mac"],
});

const addComment = operation({
  id: "artifact.comments.add",
  host: "asteroids",
  http: { method: "POST", path: "/artifacts/{id}/comments", invalid: "Expected text, base_version and an optional parent_id." },
  scope: "write",
  effect: "create",
  input: artifactCommentInput,
  surfaces: {
    mcp: {
      name: "add_artifact_comment", title: "Comment on an artifact or reply",
      input: { target: z.string().trim().min(1).max(500).optional().describe("What on the artifact this is about; overview when absent. On a page: element:<CSS selector>, with the words it points at in quotes"), artifact_id: id("Artifact id"), text: z.string().trim().min(1).max(4000), base_version: z.number().int().safe(), parent_id: id("Parent comment id in the same artifact and viewed revision").nullable().optional() },
      idempotent: false, noWorkspace: true,
      // The body keeps its field order: text first, target last.
      request: (a) => ({ method: "POST", path: `/artifacts/${encodeURIComponent(String(a.artifact_id))}/comments`, body: { text: a.text, base_version: a.base_version, ...(a.parent_id !== undefined ? { parent_id: a.parent_id } : {}), ...(a.target !== undefined ? { target: a.target } : {}) } }),
    },
    openapi: {
      summary: "Comment on an artifact or reply to a comment [write]", tags: ["artifacts"], params: ARTIFACT,
      description: "The server binds the authenticated author, current revision and timestamp. parent_id must name a comment in this artifact at base_version. 409 on stale revision or the 1000-entry limit. Appends do not publish or start an agent. This operation is not idempotent: after an uncertain response, read the discussion before deciding whether to resubmit.",
      body: {
        type: "object", additionalProperties: false, required: ["text", "base_version"],
        properties: { text: { type: "string", minLength: 1, maxLength: 4000 }, base_version: { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }, parent_id: { type: ["string", "null"], minLength: 1, maxLength: 200, default: null }, target: { type: "string", minLength: 1, maxLength: 500, description: "What on the artifact this is about; overview when absent. A note on a page element is element:<CSS selector>, with the words it points at in quotes." } },
      },
      responses: { "201": jsonResponse("Created", { type: "object", properties: { comment: ref("ArtifactComment") } }), default: ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: "Append private feedback (POST /artifacts/{id}/comments). base_version is the artifact version you read; optional parent_id replies to a comment in that same artifact and version. Server records the authenticated author. Stale versions or a full discussion return 409. Does not publish or start an agent. Not idempotent: after an uncertain response, list_artifact_comments before deciding whether to resubmit.",
  clients: ["web", "mac"],
});

const setResolution = operation({
  id: "artifact.comments.resolution.set",
  host: "asteroids",
  http: { method: "PUT", path: "/artifacts/{id}/comments/{commentId}/resolution", invalid: "Expected resolved, base_version and base_resolution_version." },
  scope: "write",
  effect: "change",
  input: artifactResolutionInput,
  surfaces: {
    mcp: {
      name: "set_artifact_thread_resolution", title: "Resolve or reopen an artifact thread",
      input: { artifact_id: id("Artifact id"), comment_id: id("Root comment id"), resolved: z.boolean(), base_version: z.number().int().safe(), base_resolution_version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1) },
      args: { artifact_id: "id", comment_id: "commentId" }, noWorkspace: true,
    },
    openapi: {
      summary: "Resolve or reopen an artifact thread [write]", tags: ["artifacts"],
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The artifact id" }, { name: "commentId", in: "path", required: true, schema: { type: "string" }, description: "The root comment id, never a reply" }],
      description: "Set a root thread's desired resolved state. base_version must match the current artifact revision, including when the root was written on an earlier revision. A root without resolution metadata is open at resolution version 0. If already in the requested state, returns the current root without changing its actor, time or state version. Otherwise base_resolution_version must match the root's resolution.version, or 409; a stale retry cannot overwrite another member's intervening reopen. Missing artifact/root is 404; a reply id is 400. Does not publish, create a revision or start an agent. Replies keep their existing version contract and never reopen a thread implicitly.",
      body: {
        type: "object", additionalProperties: false, required: ["resolved", "base_version", "base_resolution_version"],
        properties: { resolved: { type: "boolean" }, base_version: { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }, base_resolution_version: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 } },
      },
      responses: { "200": jsonResponse("OK", { type: "object", required: ["comment"], properties: { comment: ref("ArtifactComment") } }), default: ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: "Set the desired resolved state of a root artifact comment (PUT /artifacts/{id}/comments/{commentId}/resolution). Read list_artifact_comments first: absent resolution means open at version 0. base_version is the current artifact revision, even for an older root; base_resolution_version is the last resolution.version. Same-state requests leave metadata unchanged; state changes require matching state version, otherwise 409. Replies cannot have independent resolution and adding a reply does not reopen. Does not publish or start an agent.",
  clients: ["web", "mac"],
});

const convert = operation({
  id: "artifact.convert",
  host: "asteroids",
  http: { method: "POST", path: "/artifacts/{id}/conversions" },
  scope: "write",
  effect: "create",
  input: z.object({ to: z.literal("page"), base_version: z.number().int().positive().safe(), request_id: z.string().min(8).max(128).optional() }).strict(),
  surfaces: {
    mcp: {
      name: "convert_artifact", title: "Convert an artifact to a page",
      input: { artifact_id: id("Artifact id"), base_version: z.number().int().positive().safe(), request_id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/).optional().describe("Send the same value when retrying") },
      args: { artifact_id: "id" }, defaults: { to: "page" }, idempotent: false, noWorkspace: true,
    },
    openapi: {
      summary: "Convert an artifact to a page, as its next version [write]",
      description: "Makes a Markdown, Word or PDF artifact into a page: a new version that opens to an HTML file, with the source beside it. `loss` says what it gave up (a PDF loses its layout). Restoring the earlier version with PUT /artifacts/{id}/files/{path}?restore_version=N undoes it. 409 `conflict` when `base_version` is no longer current; 400 `not_convertible` for any other file; 422 `conversion_failed` when the stored file cannot be parsed.",
      tags: ["artifacts"],
      params: ARTIFACT,
      body: { type: "object", additionalProperties: false, required: ["to", "base_version"], properties: { to: { const: "page" }, base_version: { type: "integer", minimum: 1 }, request_id: { type: "string", minLength: 8, maxLength: 128 } } },
      responses: { "201": jsonResponse("The new version", { type: "object", required: ["artifact", "loss"], properties: { artifact: ref("Artifact"), loss: { type: ["string", "null"] } } }), default: ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: "Make a Markdown, Word or PDF artifact into a page, as its next version (POST /artifacts/{id}/conversions). conversions on the artifact says whether it applies and what it gives up: a PDF loses its layout. base_version is the version you read; a newer one is refused with 409. The source stays beside the page; restoring the earlier version with save_artifact_file undoes it. The original is never rewritten.",
  clients: ["web", "mac"],
});

const pageBackend = operation({
  id: "artifact.page_backend.read",
  host: "asteroids",
  http: { method: "GET", path: "/artifacts/{id}/page-backend" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_page_backend", title: "Read what a published page can spend", input: { artifact_id: id("The artifact") }, args: { artifact_id: "id" }, noWorkspace: true },
    openapi: {
      summary: "Read what a published page can spend [read]",
      description: "For a result whose current version has an `agentsky.json`: `spends_owner_credits`, the `notice` a person reads before it goes live, whether the payer has `confirmed` this version, `run_cost`, `spend` and its `collections`.",
      tags: ["artifacts"],
      params: ARTIFACT,
      responses: { "200": jsonResponse("The page's facts, and `visitor_sessions`: its newest 100 visitor sessions, which the default session and task lists leave out. Each opens by its `session_id`.", pageBackendSchema), "404": { description: "No such result, or it has no page backend" } },
    },
  },
  agent: true,
  teach: "Whether a published page uses its sharer's credits (spends_owner_credits), what one message can cost, its spending limit, what it has spent and whether it is paused, and its collections (GET /artifacts/{id}/page-backend). 404 not_a_page_backend when the result has no agentsky.json.",
  clients: ["web", "mac"],
});

const updatePageBackend = operation({
  id: "artifact.page_backend.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/artifacts/{id}/page-backend", invalid: "spend_limit_cents: a whole number of cents; confirm_spends_owner_credits: true" },
  scope: "write",
  effect: "change",
  input: z.object({ spend_limit_cents: z.number().int().min(0).max(1_000_000).optional(), confirm_spends_owner_credits: z.literal(true).optional() }).strict().refine((body) => body.spend_limit_cents !== undefined || body.confirm_spends_owner_credits, "nothing to change"),
  surfaces: {
    mcp: {
      name: "update_page_backend", title: "Change what a published page can spend",
      input: { artifact_id: id("The artifact"), spend_limit_cents: z.number().int().min(0).max(1_000_000).optional().describe("The most the page may spend, in US cents"), confirm_spends_owner_credits: z.literal(true).optional().describe("The person agreed that anyone who opens the link uses their credits") },
      args: { artifact_id: "id" }, noWorkspace: true,
    },
    openapi: {
      summary: "Change what a published page can spend [write]",
      description: "`spend_limit_cents` sets the most it may spend; a page at its limit says it is paused and its payer is told once. `confirm_spends_owner_credits` makes the caller the payer for what this version can spend on. A new version that names other agents or APIs pauses the page until this is confirmed again.",
      tags: ["artifacts"],
      params: ARTIFACT,
      body: { type: "object", additionalProperties: false, properties: {
        spend_limit_cents: { type: "integer", minimum: 0, maximum: 1000000 },
        confirm_spends_owner_credits: { type: "boolean", enum: [true] },
      } },
      responses: { "200": jsonResponse("The page's facts", pageBackendSchema), "400": { description: "Nothing to change, or not a whole number of cents" }, "404": { description: "No such result, or it has no page backend" } },
    },
  },
  agent: true,
  teach: "Set a published page's spending limit in cents, or with confirm_spends_owner_credits make the caller the one who pays for what this version can spend on (PATCH /artifacts/{id}/page-backend). Confirm only after the person agreed: anyone who opens the link then uses their credits. A new version that names other agents or APIs pauses the page until this is confirmed again.",
  clients: ["web", "mac"],
});

const exportBundle = operation({
  id: "artifact.bundle.export",
  host: "asteroids",
  http: { method: "GET", path: "/artifacts/{id}/bundle", query: { content: z.enum(["inline", "reference"]).optional(), include_deleted: z.enum(["true", "false"]).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "export_artifact_bundle", title: "Export an artifact with every version", input: { artifact_id: id("The artifact"), content: z.enum(["inline", "reference"]).optional().describe("inline (default) carries each body; reference only its hash, for a copy inside this deployment"), include_deleted: z.enum(["true", "false"]).optional() }, args: { artifact_id: "id" }, noWorkspace: true },
    sky: "artifact bundle",
    openapi: {
      summary: "Export an artifact with every committed version, as a portable bundle [read]",
      description: `agentsky.artifact.v1: the name, each version in order with its entry, files and what it was restored from, the task it belongs to, and what the source shared (public link, sharing policy, listed viewers) as facts only. A deleted artifact is 404 unless include_deleted=true. ${BUNDLE_TEACH}`,
      tags: ["artifacts"],
      params: ARTIFACT,
      parameters: [{ name: "content", in: "query", schema: { type: "string", enum: ["inline", "reference"] } }, { name: "include_deleted", in: "query", schema: { type: "string", enum: ["true", "false"] } }],
      responses: { "200": jsonResponse("The bundle", z.toJSONSchema(artifactBundle)), "404": ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: `Export an artifact with every committed version as an agentsky.artifact.v1 bundle (GET /artifacts/{id}/bundle); import it into a task with POST /tasks/{id}/artifacts/import. ${BUNDLE_TEACH}`,
  clients: [],
});

export const artifacts = { exportBundle, list, comments, addComment, setResolution, convert, pageBackend, updatePageBackend };

export const ARTIFACT_OPERATIONS: AnyOperation[] = [exportBundle, list, comments, addComment, setResolution, convert, pageBackend, updatePageBackend];

export const ARTIFACTS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/artifacts",
  operations: ARTIFACT_OPERATIONS,
  exceptions: [
    { method: "POST", path: "/artifacts", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "DELETE", path: "/artifacts/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "GET", path: "/artifacts/{id}", reason: "The caller is either a key or the Mac publisher read (isArtifactPublisherRead), so there is no plain credential check." },
    { method: "PATCH", path: "/artifacts/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "POST", path: "/artifacts/{id}/copy", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "GET", path: "/artifacts/{id}/design-system", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "GET", path: "/artifacts/{id}/design-system/comments", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "POST", path: "/artifacts/{id}/design-system/comments", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "PUT", path: "/artifacts/{id}/design-system/files/{*}", reason: "Raw bytes: the file is the body, not a JSON input the table can describe." },
    { method: "GET", path: "/artifacts/{id}/design-system/previews/{component}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "PUT", path: "/artifacts/{id}/design-system/tokens", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "GET", path: "/artifacts/{id}/export", reason: "Binary: answers an export's bytes in the chosen format." },
    { method: "GET", path: "/artifacts/{id}/files/{*}", reason: "Raw bytes: the file is the body, not a JSON input the table can describe." },
    { method: "PUT", path: "/artifacts/{id}/files/{*}", reason: "Raw bytes: the file is the body, not a JSON input the table can describe." },
    { method: "POST", path: "/artifacts/{id}/mutations", reason: "The domain authenticates the request itself and reads the body as a size-limited raw stream, so there is no plain credential check." },
    { method: "DELETE", path: "/artifacts/{id}/mutations/{requestId}", reason: "The domain authenticates the request itself and reads the body as a size-limited raw stream, so there is no plain credential check." },
    { method: "GET", path: "/artifacts/{id}/mutations/{requestId}", reason: "The domain authenticates the request itself and reads the body as a size-limited raw stream, so there is no plain credential check." },
    { method: "PUT", path: "/artifacts/{id}/mutations/{requestId}", reason: "The domain authenticates the request itself and reads the body as a size-limited raw stream, so there is no plain credential check." },
    { method: "GET", path: "/artifacts/{id}/original", reason: "Binary: answers the retained bytes with their own type and disposition, and the caller may be the publisher read." },
    { method: "GET", path: "/artifacts/{id}/policy", reason: "The domain authenticates the request itself (owner and credential ceiling), so there is no plain credential check." },
    { method: "POST", path: "/artifacts/{id}/policy", reason: "The domain authenticates the request itself and the body is read as a size-limited raw stream." },
    { method: "GET", path: "/artifacts/{id}/policy/{requestId}/projection", reason: "The domain authenticates the request itself (owner and credential ceiling), so there is no plain credential check." },
    { method: "GET", path: "/artifacts/{id}/public-content", reason: "No credential in the plain sense: a shared token or publisher read picks what it serves. Not a JSON input the table can describe." },
    { method: "GET", path: "/artifacts/{id}/reclamation", reason: "The domain authenticates the request itself, and the body is read as a size-limited raw stream, so there is no plain credential check." },
    { method: "POST", path: "/artifacts/{id}/reclamation", reason: "The domain authenticates the request itself, and the body is read as a size-limited raw stream, so there is no plain credential check." },
    { method: "POST", path: "/artifacts/{id}/share", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "GET", path: "/artifacts/adoptions", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check: an unrestricted owner key or the exact first-party consumer client." },
    { method: "POST", path: "/artifacts/adoptions", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check: an unrestricted owner key or the exact first-party consumer client." },
    { method: "GET", path: "/artifacts/adoptions/{targetId}", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check: an unrestricted owner key or the exact first-party consumer client." },
    { method: "GET", path: "/artifacts/adoptions/{targetId}/activation", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check, and the selector is read by the domain." },
    { method: "POST", path: "/artifacts/adoptions/{targetId}/activation", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check, and the selector is read by the domain." },
    { method: "POST", path: "/artifacts/adoptions/{targetId}/activation/activate", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check, and the selector is read by the domain." },
    { method: "POST", path: "/artifacts/adoptions/{targetId}/activation/cancel", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check, and the selector is read by the domain." },
    { method: "POST", path: "/artifacts/adoptions/{targetId}/activation/import", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check, and the selector is read by the domain." },
    { method: "GET", path: "/artifacts/adoptions/{targetId}/activation/revisions", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check, and the selector is read by the domain." },
    { method: "POST", path: "/artifacts/adoptions/{targetId}/cancel", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check: an unrestricted owner key or the exact first-party consumer client." },
    { method: "POST", path: "/artifacts/adoptions/{targetId}/verify", reason: "The caller is checked by requireAdoptionCaller, which is not the plain scope check: an unrestricted owner key or the exact first-party consumer client." },
    { method: "POST", path: "/artifacts/design-systems", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /artifacts." },
    { method: "POST", path: "/artifacts/imports", reason: "Multipart: a file arrives as multipart/form-data; JSON and multipart are one route." },
  ],
});

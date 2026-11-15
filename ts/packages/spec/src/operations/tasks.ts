// Tasks. The MCP tools forward to the subscription and completion-answer routes; the rest of the prefix is recorded below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";
import { artifactBundle, BUNDLE_TEACH, historyImportResult, importFields, taskFilesBundle } from "./portable-bundles";

const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};
const TASK = { id: "The task id: the id of its root session (sess_…)" };
const artifactImportInput = artifactBundle.extend({ ...importFields, name: z.string().min(1).max(200).optional().describe("Import under this name instead of the bundle's") });
const fileHistoryImportInput = taskFilesBundle.extend(importFields);

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const subscriptions = operation({
  id: "task.subscriptions.list",
  host: "asteroids",
  http: { method: "GET", path: "/tasks/{id}/subscriptions" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_task_subscriptions", title: "List the threads a ticket follows", input: { task_id: id("The task id") }, args: { task_id: "id" } }, openapi: { summary: "The threads a ticket follows [read]", tags: ["tasks"], responses: { "200": jsonResponse("OK", { type: "object", required: ["subscriptions"], properties: { subscriptions: { type: "array", items: ref("ThreadSubscription") } } }) } } },
  agent: true,
  teach: "The chat threads, emails or pull requests attached to a ticket (GET /tasks/{id}/subscriptions).",
  clients: [],
});

const attach = operation({
  id: "task.subscriptions.add",
  host: "asteroids",
  http: { method: "POST", path: "/tasks/{id}/subscriptions", invalid: "Expected surface, thread_key and kind" },
  scope: "write",
  effect: "create",
  input: z.object({ surface: z.string().trim().min(1).max(40), thread_key: z.string().trim().min(1).max(500), kind: z.enum(["work", "context"]), role: z.enum(["origin", "discussion", "evidence"]).default("discussion") }).strict(),
  surfaces: { mcp: { name: "add_task_subscription", title: "Attach a thread to a ticket", input: { task_id: id("The task id"), surface: z.string().min(1).max(40), thread_key: z.string().min(1).max(500), kind: z.enum(["work", "context"]) }, args: { task_id: "id" } }, openapi: { summary: "Attach a thread to a ticket [write]", description: "work lets a person's message reach the ticket; context is information only and lends no authority.", tags: ["tasks"], body: { type: "object", required: ["surface", "thread_key", "kind"], properties: { surface: { type: "string" }, thread_key: { type: "string" }, kind: { type: "string", enum: ["work", "context"] }, role: { type: "string", enum: ["origin", "discussion", "evidence"] } } }, responses: { "201": jsonResponse("Attached", { type: "object", required: ["subscriptions"], properties: { subscriptions: { type: "array", items: ref("ThreadSubscription") } } }) } } },
  agent: true,
  teach: "work lets a person's message there reach the ticket; context is information only (POST /tasks/{id}/subscriptions).",
  clients: [],
});

const detach = operation({
  id: "task.subscriptions.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/tasks/{id}/subscriptions", query: { surface: z.string().optional(), thread_key: z.string().optional() } },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "remove_task_subscription", title: "Detach a thread from a ticket", input: { task_id: id("The task id"), surface: z.string().min(1).max(40), thread_key: z.string().min(1).max(500) }, args: { task_id: "id" } }, openapi: { summary: "Detach a thread from a ticket [write]", tags: ["tasks"], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, { name: "surface", in: "query", required: true, schema: { type: "string" } }, { name: "thread_key", in: "query", required: true, schema: { type: "string" } }], responses: { "204": { description: "Detached" } } } },
  agent: true,
  teach: "Stops a ticket following a thread (DELETE /tasks/{id}/subscriptions).",
  clients: [],
});

const completionAnswer = operation({
  id: "task.completion_answer",
  host: "asteroids",
  http: { method: "PUT", path: "/tasks/{id}/completion_answer", invalid: "Expected { did_the_job: true | false, reason?: string }" },
  scope: "write",
  effect: "change",
  input: z.object({ did_the_job: z.boolean(), reason: z.string().max(2000).optional() }).strict(),
  surfaces: { mcp: { name: "set_task_completion_answer", title: "Say whether a task did the job", input: { task_id: id("Task id"), did_the_job: z.boolean() }, args: { task_id: "id" }, strict: true, noWorkspace: true }, openapi: { summary: "Say whether the task did the job [write]", description: "The caller's own answer for a task that has a result. Each person has one answer per task; sending it again replaces the earlier one. It counts toward `stats.completed_yes` or `stats.completed_no` of the catalog listing the task's agent stands for. 409 `no_result` while no session of the task has replied. 404 for a task the caller cannot see. Answers 503 `not_migrated` until the platform's answer table is in place.", tags: ["tasks"], params: { id: "The task id: the id of its root session (sess_…)" }, body: { type: "object", additionalProperties: false, required: ["did_the_job"], properties: { did_the_job: { type: "boolean" } } }, responses: { "200": jsonResponse("OK", { type: "object", required: ["task"], properties: { task: ref("Task") } }) } } },
  agent: true,
  teach: "The person's answer to whether a task did the job, as the task's Yes / No does (PUT /tasks/{id}/completion_answer); sending again replaces it. 409 no_result while no session of the task has replied.",
  clients: ["web", "mac"],
});

const importArtifact = operation({
  id: "task.artifacts.import",
  host: "asteroids",
  http: { method: "POST", path: "/tasks/{id}/artifacts/import", body: "required" },
  scope: "write",
  effect: "change",
  input: artifactImportInput,
  surfaces: {
    mcp: { name: "import_artifact_bundle", title: "Import an artifact bundle into a task", input: { task_id: id("The task to import into"), ...artifactImportInput.shape }, args: { task_id: "id" } },
    sky: "task import-artifact",
    openapi: {
      summary: "Import an artifact bundle into a task you may change [write]",
      description: `Takes an agentsky.artifact.v1 bundle (GET /artifacts/{id}/bundle) plus request_id. The artifact lands private to this task: no public link, sharing policy or listed viewer comes across. Version numbers, entries, files and restore marks are kept; sessions only through session_map. 409 deleted_in_target when an artifact of that name was deleted in the task (pass name); 409 artifact_storage_limit past the owner's storage limit; a deleted source answers status skipped_deleted. ${BUNDLE_TEACH}`,
      tags: ["tasks"],
      params: TASK,
      body: z.toJSONSchema(artifactImportInput),
      responses: { "200": jsonResponse("What the import did", { type: "object", required: ["request_id", "status"], properties: { request_id: { type: "string" }, status: { type: "string", enum: ["created", "appended", "unchanged", "skipped_deleted"] }, artifact_id: { type: "string" }, versions_added: { type: "integer" }, current_version: { type: "integer" }, sharing_dropped: { type: "object" } } }), "400": ERROR_RESPONSE, "403": ERROR_RESPONSE, "404": ERROR_RESPONSE, "409": ERROR_RESPONSE, "422": ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: `Import an artifact bundle into a task you may change (POST /tasks/{id}/artifacts/import). ${BUNDLE_TEACH}`,
  clients: [],
});

const exportFileHistory = operation({
  id: "task.file_history.export",
  host: "asteroids",
  http: { method: "GET", path: "/tasks/{id}/file-history", query: { prefix: z.string().max(512).optional(), content: z.enum(["inline", "reference"]).optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "export_task_file_history", title: "Export a task's files with their history", input: { task_id: id("The task id"), prefix: z.string().max(512).optional().describe("Only paths starting with this"), content: z.enum(["inline", "reference"]).optional() }, args: { task_id: "id" } },
    sky: "task history-export",
    openapi: {
      summary: "Export a task's files with every version and deletion, as a portable bundle [read]",
      description: `agentsky.task_files.v1: each path's versions oldest first (hash, size, time, conflict mark, session) and whether it is deleted now. For the current files as one zip, GET /tasks/{id}/export. ${BUNDLE_TEACH}`,
      tags: ["tasks"],
      params: TASK,
      parameters: [{ name: "prefix", in: "query", schema: { type: "string" } }, { name: "content", in: "query", schema: { type: "string", enum: ["inline", "reference"] } }],
      responses: { "200": jsonResponse("The bundle", z.toJSONSchema(taskFilesBundle)), "404": ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: `Export a task's files with their whole history (GET /tasks/{id}/file-history); import with POST /tasks/{id}/file-history. ${BUNDLE_TEACH}`,
  clients: [],
});

const importFileHistory = operation({
  id: "task.file_history.import",
  host: "asteroids",
  http: { method: "POST", path: "/tasks/{id}/file-history", body: "required" },
  scope: "write",
  effect: "change",
  input: fileHistoryImportInput,
  surfaces: {
    mcp: { name: "import_task_file_history", title: "Import task files with their history", input: { task_id: id("The task to import into"), ...fileHistoryImportInput.shape }, args: { task_id: "id" } },
    sky: "task history-import",
    openapi: {
      summary: "Import a task-files bundle into a task you may change [write]",
      description: `Each path in its own transaction, so an interrupted import keeps the paths it finished and a second run completes the rest. A path deleted in the source ends deleted here with its history kept. ${BUNDLE_TEACH}`,
      tags: ["tasks"],
      params: TASK,
      body: z.toJSONSchema(fileHistoryImportInput),
      responses: { "200": jsonResponse("What the import did", historyImportResult), "400": ERROR_RESPONSE, "403": ERROR_RESPONSE, "404": ERROR_RESPONSE, "409": ERROR_RESPONSE, "422": ERROR_RESPONSE },
    },
  },
  agent: true,
  teach: `Import a task-files bundle into a task you may change (POST /tasks/{id}/file-history). ${BUNDLE_TEACH}`,
  clients: [],
});

export const tasks = { importArtifact, exportFileHistory, importFileHistory, subscriptions: subscriptions, attach: attach, detach: detach, completionAnswer: completionAnswer };

export const TASK_OPERATIONS: AnyOperation[] = [importArtifact, exportFileHistory, importFileHistory, subscriptions, attach, detach, completionAnswer];

export const TASKS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/tasks",
  aliasOf: "/sessions",
  operations: TASK_OPERATIONS,
  exceptions: [
    { method: "DELETE", path: "/tasks/{id}/files/{*}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}/email-threads", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}/export", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}/files", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}/files/{*}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}/graph", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "GET", path: "/tasks/{id}/story", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "POST", path: "/tasks/{id}/agent-fee/dispute", reason: "A money path: it settles and disputes a paid agent's fee. Stays hand-written until it moves with its own domain tests, as the billing and wallet paths do." },
    { method: "POST", path: "/tasks/{id}/callback", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "POST", path: "/tasks/{id}/email-threads", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "POST", path: "/tasks/{id}/graph/edges", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "POST", path: "/tasks/{id}/requests/{requestId}/answer", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "POST", path: "/tasks/{id}/seen", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
    { method: "PUT", path: "/tasks/{id}/files/{*}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /tasks." },
  ],
});

// Routines. The MCP tools forward to the item routes; the rest of the prefix is recorded below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse } from "./wording";
import { ROUTINE_SETTING_OPERATIONS } from "./routine-settings";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const seg = encodeURIComponent;

const read = operation({
  id: "routine.read",
  host: "asteroids",
  http: { method: "GET", path: "/routines/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_routine", title: "Read a routine", input: { routine_id: id("Routine id from list_routines") }, args: { routine_id: "id" }, noWorkspace: true }, openapi: { summary: "Routine detail [read]", params: { id: "The routine id (rtn_…)" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["routine"], properties: { routine: ref("Routine") } }) } } },
  agent: true,
  teach: "Routine detail (GET /routines/{id}).",
  clients: ["web", "mac"],
});

const update = operation({
  id: "routine.update",
  host: "asteroids",
  http: { method: "PATCH", path: "/routines/{id}" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "update_routine", title: "Change a routine", input: { routine_id: id("Routine id from list_routines"), name: z.string().trim().min(1).max(256).optional(), description: z.string().max(2048).nullable().optional(), target: z.record(z.string(), z.unknown()).optional(), initial_events: z.array(z.unknown()).optional(), schedule: z.record(z.string(), z.unknown()).nullable().optional(), budget: z.record(z.string(), z.unknown()).nullable().optional() }, args: { routine_id: "id" } }, openapi: { summary: "Update a routine — omit preserves; null clears schedule/budget [write]", description: "initial_events is a full replacement; metadata is key-patched (null deletes a key); name and target cannot be cleared. Archived routines are immutable (409).", params: { id: "The routine id (rtn_…)" }, body: ref("PatchRoutine"), responses: { "200": jsonResponse("OK", { type: "object", required: ["routine"], properties: { routine: ref("Routine") } }) } } },
  agent: true,
  teach: "Change a routine (PATCH /routines/{id}): an omitted field keeps its value; null clears schedule or budget.",
  clients: ["web", "mac"],
});

const remove = operation({
  id: "routine.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/routines/{id}", query: { permanent: z.string().optional() } },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: { summary: "Delete a routine: archived by default, removed for good only with permanent=true [write]", description: "Without `permanent` the routine is archived, as POST /routines/{id}/archive does: no schedule, inbound URL or chat trigger fires it, and it stays listed as deleted. With `permanent=true` it is removed for good, and every read of it, its runs included, answers 404 from then on; only the routine's creator or a workspace owner or admin may do that (403 `forbidden`). The sessions its runs started are kept either way.", params: { id: "The routine id (rtn_…)" }, parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The routine id (rtn_…)" }, { name: "permanent", in: "query", required: false, schema: { type: "string", enum: ["true"] }, description: "Remove the routine for good instead of archiving it." }], responses: { "204": { description: "Deleted" } } } },
  agent: true,
  teach: "Delete a routine (DELETE /routines/{id}): archived by default; permanent=true removes it for good (its creator or a workspace owner or admin only).",
  clients: ["web", "mac"],
});

const pause = operation({
  id: "routine.pause",
  host: "asteroids",
  http: { method: "POST", path: "/routines/{id}/pause", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "set_routine_paused", title: "Pause or resume a routine", input: { routine_id: id("Routine id from list_routines"), paused: z.boolean() }, request: (a) => ({ method: "POST", path: `/routines/${seg(String(a.routine_id))}/${a.paused ? "pause" : "unpause"}`, workspace: a.workspace as string | undefined }) }, openapi: { summary: "Pause — suppress scheduled fires; manual runs still work [write]", params: { id: "The routine id (rtn_…)" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["routine"], properties: { routine: ref("Routine") } }) } } },
  agent: true,
  teach: "paused true stops scheduled fires while manual runs still work; false resumes from the next occurrence, and missed fires are never run (POST /routines/{id}/pause, /unpause).",
  clients: ["web", "mac"],
});

const unpause = operation({
  id: "routine.unpause",
  host: "asteroids",
  http: { method: "POST", path: "/routines/{id}/unpause", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Unpause — resumes from the NEXT occurrence; missed fires are never backfilled [write]", params: { id: "The routine id (rtn_…)" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["routine"], properties: { routine: ref("Routine") } }) } } },
  agent: true,
  teach: "Resume a paused routine from its next occurrence (POST /routines/{id}/unpause).",
  clients: ["web", "mac"],
});

export const routines = { read: read, update: update, remove: remove, pause: pause, unpause: unpause };

export const ROUTINE_OPERATIONS: AnyOperation[] = [read, update, remove, pause, unpause];

export const ROUTINES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/routines",
  operations: [...ROUTINE_OPERATIONS, ...ROUTINE_SETTING_OPERATIONS],
  exceptions: [
    { method: "GET", path: "/routines", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /routines." },
    { method: "POST", path: "/routines", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /routines." },
    { method: "POST", path: "/routines/inbound/{token}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /routines." },
    { method: "POST", path: "/routines/{id}/run", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /routines." },
  ],
});

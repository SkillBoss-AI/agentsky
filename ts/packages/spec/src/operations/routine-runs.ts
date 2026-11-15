// Every fire attempt of a routine.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const text = z.string().optional();
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const wrap = (key: string, itemRef: string) => ({
  type: "object",
  required: [key],
  properties: { [key]: ref(itemRef) },
});

const list = (key: string, itemRef: string, extra: Record<string, object> = {}) => ({
  type: "object",
  required: [key],
  properties: { [key]: { type: "array", items: ref(itemRef) }, ...extra },
});



const listOperation = operation({
  id: "routine_run.list",
  host: "asteroids",
  http: { method: "GET", path: "/routine-runs", query: { routine: text, has_error: text, cursor: text, limit: text, trigger_type: text, "created_at[gt]": text, "created_at[gte]": text, "created_at[lt]": text, "created_at[lte]": text } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_routine_runs", title: "List routine runs", input: {
      routine_id: id("Only this routine").optional(),
      has_error: z.boolean().optional(),
      cursor: z.string().max(500).optional(),
      limit: z.number().int().min(1).max(100).optional() }, args: { routine_id: "routine" } },
    sky: "routine runs",
    openapi: {
      summary: "List routine runs — every fire attempt [read]",
      parameters: [
            { name: "routine", in: "query", schema: { type: "string" }, description: "Filter to one routine (rtn_…)" },
            { name: "has_error", in: "query", schema: { type: "boolean" }, description: "true = failed runs, false = runs with a session" },
            { name: "trigger_type", in: "query", schema: { type: "string", enum: ["schedule", "manual"] } },
            { name: "created_at[gte]", in: "query", schema: { type: "string" }, description: "Also gt / lt / lte" },
            { name: "cursor", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer" } },
          ],
      responses: { "200": jsonResponse("OK", list("items", "RoutineRun", { cursor: { type: ["string", "null"] }, hasMore: { type: "boolean" } }))},
    },
  },
  agent: true,
  teach: "Every fire attempt of the workspace's routines, newest first (GET /routine-runs). Each run has status: running, succeeded, failed or unknown, with finished_at; a failed run says why in error (it did not start) or turn_error (its turn failed). Use it to tell whether a run finished after run_routine.",
  clients: ["web", "mac"],
});

const readOperation = operation({
  id: "routine_run.read",
  host: "asteroids",
  http: { method: "GET", path: "/routine-runs/{id}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Routine run detail [read]",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "The run id (rrun_…)" }],
      responses: { "200": jsonResponse("OK", wrap("run", "RoutineRun"))},
    },
  },
  agent: true,
  teach: "One fire attempt of a routine (GET /routine-runs/{id}).",
  clients: ["web", "mac"],
});

export const routineRuns = { list: listOperation, read: readOperation };

export const ROUTINE_RUN_OPERATIONS: AnyOperation[] = [listOperation, readOperation];

export const ROUTINE_RUNS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/routine-runs",
  operations: ROUTINE_RUN_OPERATIONS,
  exceptions: [],
});

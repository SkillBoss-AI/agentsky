import { z } from "zod";
import { createRunSchema, publicRunSchema, runEventsSchema } from "../products";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

const ref = z.string().min(1).max(200);
const key = ref.describe("A stable key for retries of the same request");
const idParameter = { name: "id", in: "path", required: true, schema: { type: "string" } };
const keyParameter = { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 200 }, description: "Reuse for retries of the same input and target." };
const response = { description: "Execution state and billing references", content: { "application/json": { schema: {
  type: "object", properties: { run: z.toJSONSchema(publicRunSchema) },
} } } };

const list = operation({
  id: "run.list", host: "asteroids", http: { method: "GET", path: "/runs", query: {
    session_id: ref.optional(), cursor: ref.optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
  } },
  scope: "read", effect: "read", input: noInput,
  surfaces: {
    sky: "api",
    mcp: { name: "list_runs", title: "List executions", strict: true, input: { session_id: ref.optional(), cursor: ref.optional(), limit: z.number().int().min(1).max(100).optional() } },
    openapi: { summary: "List executions visible in a Session or started by you [read]", parameters: [
      { name: "session_id", in: "query", schema: { type: "string" } },
      { name: "cursor", in: "query", schema: { type: "string" } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
    ], responses: { "200": { description: "Newest first with a cursor and has_more", content: { "application/json": { schema: {
      type: "object", required: ["data", "cursor", "has_more"], properties: {
        data: { type: "array", items: z.toJSONSchema(publicRunSchema) }, cursor: { type: ["string", "null"] }, has_more: { type: "boolean" },
      },
    } } } } } },
  },
  agent: true, clients: ["web", "mac"],
  teach: "List executions in a Session you can read. Omit session_id to list your own executions in this workspace. Use the returned cursor for the next page.",
});

const create = operation({
  id: "run.create", host: "asteroids", http: { method: "POST", path: "/runs" },
  scope: "write", effect: "create", input: createRunSchema,
  surfaces: {
    sky: "api",
    mcp: { name: "run_product", title: "Start execution", strict: true,
      input: { product: createRunSchema.shape.product, input: createRunSchema.shape.input,
        session_id: ref.optional(), agent_id: ref.optional(), addons: createRunSchema.shape.addons,
        metadata: createRunSchema.shape.metadata, idempotency_key: key },
      request: ({ workspace, idempotency_key, ...body }) => ({ method: "POST", path: "/runs", workspace, idempotencyKey: idempotency_key, body }),
    },
    openapi: { summary: "Run a product [write]", parameters: [keyParameter], description: "Name session_id to work in an existing shared Session. agent_id selects an authorized Agent and pins its configuration for this execution. Reuse the same idempotency key when retrying.", responses: { "200": response, "202": response } },
  },
  agent: true, clients: ["web", "mac"],
  teach: "Start work and keep its execution ID to read progress or stop it. session_id keeps the work in an existing Session. agent_id selects an Agent within that Session.",
});

const read = operation({
  id: "run.read", host: "asteroids", http: { method: "GET", path: "/runs/{id}" },
  scope: "read", effect: "read", input: noInput,
  surfaces: { sky: "api",
    mcp: { name: "get_run", title: "Read execution", input: { id: ref }, strict: true },
    openapi: { summary: "Read an execution [read]", responses: { "200": response } },
  },
  agent: true, clients: ["web", "mac"], teach: "Read the status, output and billing references of an execution you can access.",
});

const events = operation({
  id: "run.events", host: "asteroids", http: { method: "GET", path: "/runs/{id}/events", query: { cursor: z.string().max(1024).optional() } },
  scope: "read", effect: "read", input: noInput,
  surfaces: { sky: "api",
    mcp: { name: "read_run_events", title: "Read execution events", input: { id: ref, cursor: z.string().max(1024).optional() }, strict: true },
    openapi: { summary: "Read durable execution events [read]", parameters: [idParameter,
      { name: "cursor", in: "query", schema: { type: "string" } },
      { name: "Last-Event-ID", in: "header", schema: { type: "string" } },
    ], description: "Use Accept text/event-stream to observe live events.", responses: { "200": { description: "Execution events with a resumable cursor" } } },
  },
  agent: true, clients: ["web", "mac"], teach: "Read durable events for one execution. Use its cursor to resume reading.",
});

const control = operation({
  id: "run.control", host: "asteroids", http: { method: "POST", path: "/runs/{id}/events" },
  scope: "write", effect: "change", input: runEventsSchema,
  surfaces: { sky: "api",
    mcp: { name: "control_run", title: "Steer or stop execution", input: { id: ref, events: runEventsSchema.shape.events, idempotency_key: key }, strict: true,
      request: ({ id, events, workspace, idempotency_key }) => ({ method: "POST", path: `/runs/${encodeURIComponent(id)}/events`, workspace, idempotencyKey: idempotency_key, body: { events } }),
    },
    openapi: { summary: "Steer or stop one execution [write]", parameters: [idParameter, keyParameter], responses: { "202": { description: "Control accepted for the named execution" } } },
  },
  agent: true, clients: ["web", "mac"], teach: "Send a user.message to steer this execution or one user.interrupt to stop it. Stopping is for the person who started it, the Session owner or a workspace owner or admin (403 stop_forbidden otherwise). Steering also requires the execution's original personal authority. Start another execution to work as a different participant. Other executions continue independently.",
});

const retry = operation({
  id: "run.retry", host: "asteroids", http: { method: "POST", path: "/runs/{id}/retry", body: "optional" },
  scope: "write", effect: "create", input: noInput,
  surfaces: { sky: "api",
    mcp: { name: "retry_run", title: "Retry execution", strict: true, input: { id: ref, idempotency_key: key },
      request: ({ id, workspace, idempotency_key }) => ({ method: "POST", path: `/runs/${encodeURIComponent(id)}/retry`, workspace, idempotencyKey: idempotency_key, body: {} }),
    },
    openapi: { summary: "Retry a failed or stopped execution [write]", parameters: [idParameter, keyParameter],
      description: "Starts a new execution linked to the original (`retry_of`) under its original person and admitted payer. Only the person who started it may retry it. It is admitted again through the current access, credential, budget and spend checks. Reuse the same idempotency key when retrying the request.",
      responses: { "200": response, "202": response } },
  },
  agent: true, clients: ["web", "mac"],
  teach: "Re-run an execution that failed or was stopped. The new execution keeps the original person and payer and names the original in retry_of. Only the person who started it may retry it; anyone else starts their own execution.",
});

export const runs = { list, create, read, events, control, retry };
export const RUN_OPERATIONS: AnyOperation[] = [list, create, read, events, control, retry];
export const RUNS_GROUP = operationGroup({ host: "asteroids", prefix: "/runs", operations: RUN_OPERATIONS, exceptions: [] });

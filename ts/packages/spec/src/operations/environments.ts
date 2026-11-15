// Environments. The MCP tool creates one; the rest of the prefix is recorded below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};

const list = operation({
  id: "environment.list",
  host: "asteroids",
  http: { method: "GET", path: "/environments" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List the universe's environments, oldest first [read]", tags: ["environments"], responses: { "200": jsonResponse("OK", ref("EnvironmentList")) } } },
  agent: true,
  teach: "The workspace's reusable environments (GET /environments).",
  clients: ["web", "mac"],
});

const create = operation({
  id: "environment.create",
  host: "asteroids",
  http: { method: "POST", path: "/environments", body: "optional" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { mcp: { name: "create_environment", title: "Create an environment", input: { name: z.string().trim().min(1).max(200), config: z.record(z.string(), z.unknown()), extends: z.string().trim().min(1).max(200).optional().describe("Environment to extend") } }, openapi: { summary: "Create an environment [write]", description: "The image build starts immediately; the environment is usable as `environment_id` on POST /sessions as soon as it exists, and a session created against a still-building environment waits for the build. Supplying `extends` (an `env_…` id in the same workspace) composes packages, tools.disabled and networking from the parent at write time and records the lineage. `extends` is immutable after create; chain depth is capped at 16.", tags: ["environments"], body: ref("CreateEnvironment"), responses: { "201": jsonResponse("Created", { type: "object", required: ["environment"], properties: { environment: ref("Environment") } }) } } },
  agent: true,
  teach: "Create a reusable environment for sessions (POST /environments): config, optionally extending another.",
  clients: ["web", "mac"],
});

export const environments = { list: list, create: create };

export const ENVIRONMENT_OPERATIONS: AnyOperation[] = [list, create];

export const ENVIRONMENTS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/environments",
  operations: ENVIRONMENT_OPERATIONS,
  exceptions: [
    { method: "DELETE", path: "/environments/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "DELETE", path: "/environments/{id}/listing", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "DELETE", path: "/environments/{id}/listing/publication", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "DELETE", path: "/environments/{id}/listing/submission", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "GET", path: "/environments/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "GET", path: "/environments/{id}/listing/submission", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "PATCH", path: "/environments/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "POST", path: "/environments/{id}/listing/submission", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
    { method: "PUT", path: "/environments/{id}/listing", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /environments." },
  ],
});

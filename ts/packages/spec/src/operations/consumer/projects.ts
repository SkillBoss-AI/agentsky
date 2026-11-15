// The repositories a new thread can start on, served by agent-use.
import { z } from "zod";
import { operation, operationGroup, type AnyOperation, noInput } from "../define";
import { jsonObjectBody } from "./input";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;

const list = operation({
  id: "projects.list",
  host: "agent-use",
  http: { method: "GET", path: "/projects" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_projects", title: "List projects", input: {}, noWorkspace: true, request: () => ({ method: "GET", path: "/projects" }) }, openapi: {"operationId":"listProjects","summary":"List projects","description":"The GitHub repositories a new thread can start on, as the project picker lists them, with the caller's remembered choice (`last`). Without a list, `unavailable` says why.","security":[{"bearerAuth":[]}],"parameters":[],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "The GitHub repositories a new thread can start on, as the project picker lists them, with the remembered choice last (GET /projects). Without a list, unavailable says why.",
  clients: ["web","mac"],
});

const remember = operation({
  id: "projects.remember",
  host: "agent-use",
  http: { method: "PUT", path: "/projects" },
  scope: "write",
  effect: "change",
  input: jsonObjectBody({ project: z.unknown().optional() }),
  surfaces: { mcp: { name: "remember_project", title: "Remember a project", input: { project: z.object({ repo_full_name: z.string().min(1).max(300), branch: z.string().min(1).max(300) }).nullable() }, strict: true, idempotent: true, scope: "write", noWorkspace: true, request: (a: Args) => ({ method: "PUT", path: "/projects", body: { project: a.project ? { repoFullName: a.project.repo_full_name, branch: a.project.branch } : null } }) }, openapi: {"operationId":"rememberProject","summary":"Remember a project","description":"Remember the repository (`project`: `{{repoFullName, branch}}`, or null for none) for the caller's next new thread, on the web as well.","security":[{"bearerAuth":[]}],"parameters":[],"body":{"type":"object","properties":{"project":{"type":"object","nullable":true}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"403":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Remember the repository and branch the person's next new thread starts on, or null for none, as the project picker does (PUT /projects); the web uses it too.",
  clients: ["web","mac"],
});

export const consumerProjects = { list, remember };

export const CONSUMER_PROJECTS_OPERATIONS: AnyOperation[] = [list, remember];

export const CONSUMER_PROJECTS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/projects",
  operations: CONSUMER_PROJECTS_OPERATIONS,
  exceptions: [

  ],
});

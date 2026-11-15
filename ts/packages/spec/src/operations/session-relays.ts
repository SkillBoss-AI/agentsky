// Session interrupt and ports: served by chat-proxy, not asteroids, so they stand apart from the /sessions group.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const seg = (value: unknown) => encodeURIComponent(String(value));

const runId = z.string().trim().min(1).max(200).describe("The run to stop (from list_runs or a run's id)");
const stopAll = z.boolean().describe("Stop every active run in the Session: the Session owner and workspace owners/admins only");
/** Which run a stop is for. Neither field stops your own active run, else the Session's turn. */
export const interruptSessionInputSchema = z.object({ run_id: runId.optional(), all: stopAll.optional() }).strict()
  .refine(value => !(value.run_id && value.all), "Name one run_id or all, not both.");

const interrupt = operation({
  id: "session.interrupt.session",
  host: "chat-proxy",
  http: { method: "POST", path: "/sessions/{id}/interrupt" },
  scope: "write",
  effect: "change",
  input: interruptSessionInputSchema,
  surfaces: { mcp: { name: "interrupt_session", title: "Interrupt a session's turn", input: { session_id: id("Session id"), run_id: runId.optional(), all: stopAll.optional() }, noWorkspace: true, request: (a: Args) => ({ method: "POST", path: `/sessions/${seg(a.session_id)}/interrupt`, ...(a.run_id || a.all ? { body: { ...(a.run_id ? { run_id: a.run_id } : {}), ...(a.all ? { all: true } : {}) } } : {}) }) }, openapi: {"summary":"Abort the in-flight turn, one run, or every run [write]","description":"Stops by run id. `run_id` stops that run; `all: true` stops every active run in the Session. With neither, it stops your own active run, else the Session's turn. A run may be stopped by the person who started it, the Session owner, or a workspace owner or admin; anyone else gets 403 stop_forbidden. Only the Session owner and workspace owners/admins may stop all.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"The session id"}],"bodyRequired":false,"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"$ref":"#/components/schemas/InterruptResult"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Abort the session's in-flight turn, as the Stop button does (POST /sessions/{id}/interrupt). Pass run_id to stop one run when several people's Agents run in the Session, or all: true to stop every run (Session owner and workspace owners/admins only); the run's starter, the Session owner and workspace owners/admins may stop a run, anyone else gets 403 stop_forbidden. The session stays and can take the next message. On a chat that runs on your Mac it stops the run there: the answer has placement.machine, and only a key that Mac allowed may do it (403 controller_not_paired while it runs; pair_mac_controller); no_turn when nothing runs.",
  clients: ["web", "mac"],
});

const ports = operation({
  id: "session.list.session.ports",
  host: "chat-proxy",
  http: { method: "GET", path: "/sessions/{id}/ports", query: { run_id: z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_session_ports", title: "List a session's exposed ports", input: { session_id: id("Session id"), run_id: z.string().min(1).max(200).optional().describe("One of your own executions in this session: address its own pod instead of the session's") }, noWorkspace: true, request: (a: Args) => ({ ...(a.run_id ? { query: { run_id: a.run_id } } : {}), method: "GET", path: `/sessions/${seg(a.session_id)}/ports` }) }, openapi: {"summary":"The session's exposed ports, oldest first [read]","description":"Every local server the agent runs inside the pod that has been exposed on an origin of its own.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"The session id"},{"name":"run_id","in":"query","required":false,"schema":{"type":"string"},"description":"One of the caller's own executions in this session. Addresses that execution's own pod and only its ports; another person's run, or a finished or rotated one, answers 404."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"$ref":"#/components/schemas/SessionPortList"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Every local server the session's agent runs that has been exposed on an origin of its own, oldest first, as the session's Ports panel lists them (GET /sessions/{id}/ports).",
  clients: ["web", "mac"],
});

const expose = operation({
  id: "session.expose.session.port",
  host: "chat-proxy",
  http: { method: "PUT", path: "/sessions/{id}/ports/{port}", query: { run_id: z.string().optional() } },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "expose_session_port", title: "Expose a session's port", input: { session_id: id("Session id"), run_id: z.string().min(1).max(200).optional().describe("One of your own executions in this session: address its own pod instead of the session's"), port: z.number().int().min(1024).max(65535), visibility: z.enum(["private", "public"]).optional() }, noWorkspace: true, strict: true, request: (a: Args) => ({ ...(a.run_id ? { query: { run_id: a.run_id } } : {}), method: "PUT", path: `/sessions/${seg(a.session_id)}/ports/${a.port}`, body: { visibility: a.visibility } }) }, openapi: {"summary":"Expose a port the agent's local server listens on [write]","description":"Create-or-get: the port gets a stable origin `https://app-<id>.agentsky.dev/` relayed to the pod (HTTP and WebSocket) while the pod runs; calling again returns the same record, and a `visibility` in the body replaces the stored one in place. `port` is 1024–65535 and never the pod's own (400 invalid_request). A private port (the default) admits a browser only through an entry link from `POST …/grants`; a public port admits anyone with the address. The answer's `state` says what the address does now: `live` relays to the running pod, `parked` wakes it for an admitted visitor behind the spend and budget gates, `stopped` has no pod to wake and answers a paused page until the agent runs again, `closed` belongs to an archived session and answers 410. A live app is not a persistent publish: share an artifact for a result that outlives the sandbox. An archived session answers 400 session_archived.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"The session id"},{"name":"port","in":"path","required":true,"schema":{"type":"integer","minimum":1024,"maximum":65535},"description":"The port the app listens on inside the pod"},{"name":"run_id","in":"query","required":false,"schema":{"type":"string"},"description":"One of the caller's own executions in this session. Addresses that execution's own pod and only its ports; another person's run, or a finished or rotated one, answers 404."}],"body":{"$ref":"#/components/schemas/SessionPortRequest"},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"$ref":"#/components/schemas/SessionPort"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Expose a port the session's local server listens on at a stable origin of its own, as the Ports panel's Share does (PUT /sessions/{id}/ports/{port}). Calling again returns the same record; visibility replaces the stored one. A private port (default) admits a browser only through open_session_port; a public one admits anyone with the address. port is 1024-65535; 400 session_archived for an archived session.",
  clients: ["web", "mac"],
});

const grant = operation({
  id: "session.open.session.port",
  host: "chat-proxy",
  http: { method: "POST", path: "/sessions/{id}/ports/{port}/grants", query: { run_id: z.string().optional() } },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "open_session_port", title: "Get an entry link for an exposed port", input: { session_id: id("Session id"), run_id: z.string().min(1).max(200).optional().describe("One of your own executions in this session: address its own pod instead of the session's"), port: z.number().int().min(1024).max(65535), path: z.string().max(2048).optional().describe("Where on the app to land; default /") }, noWorkspace: true, idempotent: false, strict: true, request: (a: Args) => ({ ...(a.run_id ? { query: { run_id: a.run_id } } : {}), method: "POST", path: `/sessions/${seg(a.session_id)}/ports/${a.port}/grants`, body: { path: a.path } }) }, openapi: {"summary":"An entry link for an exposed port [write]","description":"For a private port: a single-use link, good for a minute, that signs the browser opening it in to the port's origin (a cookie that lives twelve hours) and lands on `path`; minting again supersedes the previous unused link. For a public port: the plain address. An archived session answers 400 session_archived.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"The session id"},{"name":"port","in":"path","required":true,"schema":{"type":"integer","minimum":1024,"maximum":65535},"description":"The port the app listens on inside the pod"},{"name":"run_id","in":"query","required":false,"schema":{"type":"string"},"description":"One of the caller's own executions in this session. Addresses that execution's own pod and only its ports; another person's run, or a finished or rotated one, answers 404."}],"body":{"$ref":"#/components/schemas/SessionPortGrantRequest"},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"$ref":"#/components/schemas/SessionPortGrant"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "An entry link for an exposed port, as the Ports panel's Open does (POST /sessions/{id}/ports/{port}/grants): for a private port a single-use link good for a minute that lands the browser on path; for a public port the plain address. Expose it first with expose_session_port.",
  clients: ["web", "mac"],
});

export const sessionRelays = { interrupt, ports, expose, grant };

export const SESSION_RELAY_OPERATIONS: AnyOperation[] = [interrupt, ports, expose, grant];

export const SESSION_INTERRUPT_GROUP = operationGroup({
  host: "chat-proxy",
  prefix: "/sessions/{id}/interrupt",
  operations: [interrupt],
  exceptions: [],
});

export const SESSION_PORTS_GROUP = operationGroup({
  host: "chat-proxy",
  prefix: "/sessions/{id}/ports",
  operations: [ports, expose, grant],
  exceptions: [
    { method: "GET", path: "/sessions/{id}/ports/{port}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of the ports routes." },
    { method: "DELETE", path: "/sessions/{id}/ports/{port}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of the ports routes." },
  ],
});

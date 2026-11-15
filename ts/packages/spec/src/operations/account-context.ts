// Who a connection is, and what a session loads from the workspace's files: the two reads every caller starts from.
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const CONTEXT_ERROR = {
  description: "Error — { error: { code, message } }",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: { code: { type: "string" }, message: { type: "string" } },
          },
        },
      },
    },
  },
};

const whoamiOperation = operation({
  id: "whoami",
  host: "asteroids",
  http: { method: "GET", path: "/whoami" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "whoami", title: "Who this connection is", input: { } },
    sky: "auth whoami",
    openapi: {
      summary: "Caller identity, resolved universe, effective scopes [read]",
      responses: { "200": jsonResponse("OK", ref("Whoami"))},
    },
  },
  agent: true,
  teach: "The caller, the workspace this connection resolves to and its effective scopes (GET /whoami).",
  clients: ["web", "mac"],
});

const contextOperation = operation({
  id: "workspace_context.read",
  host: "asteroids",
  http: { method: "GET", path: "/workspace-context" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_workspace_context", title: "Read the workspace context files", input: { } },
    sky: "workspace context",
    openapi: {
      operationId: "getWorkspaceContext",
      summary: "What a session loads from the workspace's files [read]",
      description: "The workspace's context store, the files every session the caller starts loads (AGENTS.md, MEMORY.md, people/INDEX.md, projects/INDEX.md and the caller's own members/<handle>.md) with their sizes and limits, and the folders read on demand. What one session actually loaded is its `contextFiles`.",
      responses: {
        "200": jsonResponse("The workspace context", {
          type: "object",
          required: ["workspace_context"],
          properties: { workspace_context: ref("WorkspaceContext") },
        }),
        "401": CONTEXT_ERROR,
      },
    },
  },
  agent: true,
  teach: "What every session in the workspace loads at start (AGENTS.md, MEMORY.md, the indexes and your member page), with sizes and limits (GET /workspace-context).",
  clients: [],
});

export const whoamiOp = whoamiOperation;
export const workspaceContextOp = contextOperation;

export const WHOAMI_OPERATIONS: AnyOperation[] = [whoamiOperation];
export const WORKSPACE_CONTEXT_OPERATIONS: AnyOperation[] = [contextOperation];

export const WHOAMI_GROUP = operationGroup({ host: "asteroids", prefix: "/whoami", operations: WHOAMI_OPERATIONS, exceptions: [] });
export const WORKSPACE_CONTEXT_GROUP = operationGroup({ host: "asteroids", prefix: "/workspace-context", operations: WORKSPACE_CONTEXT_OPERATIONS, exceptions: [] });

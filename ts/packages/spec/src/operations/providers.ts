// A workspace's own providers for the replaceable namespaces (RFC-0183 section 15, docs/asteroids/architecture/providers.md).
// The contract each namespace's provider implements is `@agent/spec/namespace-providers`; these operations bind one.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const NAMESPACE = z.string().trim().min(1).max(40).describe("The namespace, e.g. meetings, schedules, browser or files");

/** One namespace as it resolves for the workspace. The secret's value is never part of it. */
export const NAMESPACE_PROVIDER_SCHEMA = {
  type: "object",
  required: ["namespace", "title", "routing", "source", "url", "secret_id", "bound_by", "updated_at"],
  properties: {
    namespace: { type: "string" },
    title: { type: "string" },
    routing: { type: "string", enum: ["implemented", "contract", "pending"], description: "Whether calls can be routed to a provider for this namespace yet" },
    source: { type: "string", enum: ["workspace", "deployment", "platform"], description: "Who serves it: the workspace's own binding, the deployment's, or the platform" },
    url: { type: ["string", "null"], description: "The provider's address; null on the platform" },
    secret_id: { type: ["string", "null"], description: "The vault secret (vsec_…) sent as the provider's bearer; its value is never returned" },
    bound_by: { type: ["string", "null"], description: "Who bound the workspace's provider" },
    updated_at: { type: ["string", "null"], format: "date-time" },
  },
} as const;

const listOperation = operation({
  id: "namespace_provider.list",
  host: "asteroids",
  http: { method: "GET", path: "/providers" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "list_namespace_providers", title: "List who serves each namespace", input: {} },
    sky: "providers list",
    openapi: {
      summary: "Who serves each replaceable namespace for this workspace [read]",
      description: "Every namespace with its source: the workspace's own provider, the deployment's, or the platform. Any member can read it; a binding's secret is named by id, never returned.",
      responses: { "200": jsonResponse("OK", { type: "object", required: ["providers"], properties: { providers: { type: "array", items: NAMESPACE_PROVIDER_SCHEMA } } }) },
    },
  },
  agent: true,
  teach: "Who serves each replaceable namespace (meetings, schedules, browser, files, …) for the workspace: its own provider, the deployment's, or the platform (GET /providers). A call to an own provider is audited and never charged.",
  clients: [],
});

const bindOperation = operation({
  id: "namespace_provider.bind",
  host: "asteroids",
  http: { method: "PUT", path: "/providers/{namespace}", fromPath: { namespace: "namespace" } },
  scope: "write",
  effect: "change",
  input: z.object({
    namespace: NAMESPACE,
    url: z.string().trim().min(1).max(2000).describe("The provider's address: https, or http on a loopback address"),
    secret_id: z.string().trim().min(1).max(200).nullable().optional().describe("A static-bearer vault secret (vsec_…) whose server URL is on the provider's host"),
  }).strict(),
  surfaces: {
    mcp: { name: "bind_namespace_provider", title: "Serve a namespace from your own provider", input: { namespace: NAMESPACE, url: z.string().trim().min(1).max(2000), secret_id: z.string().trim().min(1).max(200).nullable().optional() } },
    sky: "providers bind",
    openapi: {
      summary: "Serve a namespace from the workspace's own provider (owners and admins) [write]",
      description: "Reads the provider's descriptor first and refuses one that does not implement every operation of the namespace's contract (502 `provider_contract_mismatch`), or cannot be reached. From the next call every operation of the namespace goes to the provider; nothing falls back to the platform, and nothing is charged. 403 `forbidden` for a member; 400 for a namespace that cannot be bound yet.",
      params: { namespace: "The namespace" },
      responses: { "200": jsonResponse("OK", { type: "object", required: ["provider"], properties: { provider: NAMESPACE_PROVIDER_SCHEMA } }) },
    },
  },
  agent: true,
  teach: "Bind a namespace to the workspace's own provider (PUT /providers/{namespace} {url, secret_id?}); owners and admins only. The provider's descriptor is checked against the namespace's contract first. Calls then go to the provider, are audited, and are never charged.",
  clients: [],
});

const unbindOperation = operation({
  id: "namespace_provider.unbind",
  host: "asteroids",
  http: { method: "DELETE", path: "/providers/{namespace}" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "unbind_namespace_provider", title: "Serve a namespace from the platform again", input: { namespace: NAMESPACE } },
    sky: "providers unbind",
    openapi: {
      summary: "Stop serving a namespace from the workspace's own provider (owners and admins) [write]",
      description: "The next call goes to the deployment's provider, or the platform. Unbinding a namespace with no binding answers its current resolution.",
      params: { namespace: "The namespace" },
      responses: { "200": jsonResponse("OK", { type: "object", required: ["provider"], properties: { provider: NAMESPACE_PROVIDER_SCHEMA } }) },
    },
  },
  agent: true,
  teach: "Unbind the workspace's own provider for a namespace (DELETE /providers/{namespace}); owners and admins only. The next call goes back to the deployment's provider or the platform.",
  clients: [],
});

export const namespaceProviders = { list: listOperation, bind: bindOperation, unbind: unbindOperation };

export const NAMESPACE_PROVIDER_OPERATIONS: AnyOperation[] = [listOperation, bindOperation, unbindOperation];

export const NAMESPACE_PROVIDERS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/providers",
  operations: NAMESPACE_PROVIDER_OPERATIONS,
  exceptions: [],
});

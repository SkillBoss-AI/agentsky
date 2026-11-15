// The catalog. The MCP tools forward to the listing routes; the rest of the prefix is recorded below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation, type ToolRequest } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};
const seg = encodeURIComponent;
const LINES = z.array(z.string().min(1).max(300)).max(10).optional();
const TOOL_LINES = z.array(z.string().max(300)).max(10).optional();

const publish = operation({
  id: "catalog.listing.publish",
  host: "asteroids",
  http: { method: "POST", path: "/catalog/listings" },
  scope: "write",
  effect: "create",
  input: z.object({ agent_id: z.string().min(1), handle: z.string().min(2).max(41), tagline: z.string().min(1).max(140), description: z.string().max(4000).optional(), categories: z.array(z.string().min(1)).min(1).max(6).optional(), does: LINES, does_not: LINES, examples: LINES }).strict(),
  surfaces: { mcp: { name: "publish_catalog_listing", title: "List an agent under a handle", input: { agent_id: id("Agent id"), handle: z.string().regex(/^@?[a-z0-9_]{2,40}$/), tagline: z.string().trim().min(1).max(140), description: z.string().max(4000).optional(), categories: z.array(z.enum(["websites", "content", "video", "code", "research", "general"])).optional(), does: TOOL_LINES, does_not: TOOL_LINES, examples: TOOL_LINES }, strict: true }, openapi: { summary: "List one of your own agents under a handle [write]", description: "The listing is visible to your workspace only, and `agent: \"@handle\"` then starts a session with that agent. A handle is unique across the platform, engines included; a taken one is 409 `handle_taken`. Listing the same agent again replaces its listing and frees the old handle. A listing whose agent is archived or deleted stops being offered.", tags: ["catalog"], body: { type: "object", additionalProperties: false, required: ["agent_id", "handle", "tagline"], properties: { agent_id: { type: "string" }, handle: { type: "string", description: "2 to 40 lower-case letters, digits or underscores; a leading @ is accepted" }, tagline: { type: "string", maxLength: 140 }, description: { type: "string", maxLength: 4000 }, categories: { type: "array", items: { type: "string", enum: ["websites", "content", "video", "code", "research", "general"] }, description: "Defaults to general" }, does: { type: "array", maxItems: 10, items: { type: "string", maxLength: 300 } }, does_not: { type: "array", maxItems: 10, items: { type: "string", maxLength: 300 } }, examples: { type: "array", maxItems: 10, items: { type: "string", maxLength: 300 } } } }, responses: { "201": jsonResponse("Created", { type: "object", required: ["agent"], properties: { agent: ref("CatalogAgent") } }) } } },
  agent: true,
  teach: "List one of the workspace's own agents under a handle, as Publish does (POST /catalog/listings); visible to the workspace only, and agent @handle then starts it. A taken handle is 409 handle_taken; listing the same agent again replaces its listing and frees the old handle.",
  clients: ["web", "mac"],
});

const unpublish = operation({
  id: "catalog.listing.unpublish",
  host: "asteroids",
  http: { method: "DELETE", path: "/catalog/listings/{handle}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "unpublish_catalog_listing", title: "Take a listing down", input: { handle: id("Handle, without the @") }, request: (a) => ({ method: "DELETE", path: `/catalog/listings/${seg(String(a.handle).replace(/^@/, ""))}`, workspace: a.workspace as string | undefined }) }, openapi: { summary: "Take one of your own listings down [write]", description: "The agent itself is untouched. 404 for a handle that is not one of this workspace's listings.", tags: ["catalog"], params: { handle: "The agent's handle; a leading @ is accepted" }, responses: { "200": jsonResponse("OK", { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } }) } } },
  agent: true,
  teach: "Take one of the workspace's own catalog listings down, as Unpublish does (DELETE /catalog/listings/{handle}). The agent itself is untouched; 404 for a handle that is not this workspace's.",
  clients: ["web", "mac"],
});

export const catalog = { publish: publish, unpublish: unpublish };

export const CATALOG_OPERATIONS: AnyOperation[] = [publish, unpublish];

export const CATALOG_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/catalog",
  operations: CATALOG_OPERATIONS,
  exceptions: [
    { method: "DELETE", path: "/catalog/listings/{handle}/hosting", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "DELETE", path: "/catalog/listings/{handle}/publication", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "DELETE", path: "/catalog/listings/{handle}/submission", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/agents", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/agents/{handle}", reason: "An optional credential: the route reads the caller from the request with catalogViewer, and neither route() nor publicRoute serves that. get_catalog_agent stays hand-written with it." },
    { method: "GET", path: "/catalog/categories", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/engines", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/environments", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/environments/{handle}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/gateway-invites/{code}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/listings/{handle}/conformance", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/listings/{handle}/hosting", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "GET", path: "/catalog/listings/{handle}/submission", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "PATCH", path: "/catalog/engines/{engine}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "POST", path: "/catalog/environments/{handle}/install", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "POST", path: "/catalog/listings/{handle}/conformance", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "POST", path: "/catalog/listings/{handle}/hosting/secret", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "POST", path: "/catalog/listings/{handle}/submission", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "PUT", path: "/catalog/comparison_counts", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
    { method: "PUT", path: "/catalog/listings/{handle}/hosting", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /catalog." },
  ],
});

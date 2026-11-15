// Saved browser profiles. The MCP tool signs a site out; the rest of the prefix is recorded below.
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

const removeSite = operation({
  id: "browser_profile.site.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/browser_profiles/{scope}/sites/{site}", query: { by: z.string().optional() } },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "remove_browser_site", title: "Sign your browser out of a site", input: { site: id("Site domain, or its site_id with by_id"), by_id: z.boolean().optional(), browser: z.enum(["mine"]).optional().describe("mine, your browser: the only one you can sign out") }, noWorkspace: true, request: (a) => ({ method: "DELETE", path: `/browser_profiles/${seg(String(a.browser ?? "mine"))}/sites/${seg(String(a.site))}`, query: { by: a.by_id ? "id" : undefined } }) }, openapi: { summary: "Sign your browser out of a site [write]", description: "Signs the site out of running sessions that use your browser, yours and the ones it is shared into. Only the browser's owner can. Cleanup failure retains the listed site as removing, so it can be retried after a refresh. New removals return 503 during the compatibility rollout; existing removing sites remain retryable.", tags: ["browser_profiles"], parameters: [{ name: "scope", in: "path", required: true, schema: { type: "string", enum: ["mine"] }, description: "mine: your browser" }, { name: "site", in: "path", required: true, schema: { type: "string" }, description: "The site domain, or its listed site_id when by=id" }, { name: "by", in: "query", required: false, schema: { type: "string", enum: ["id"] }, description: "Use the listed site_id to address a specific saved site, including legacy names that cannot be used in a URL. The identifier must belong to this scope." }], responses: { "204": { description: "Removed — no body" } } } },
  agent: true,
  teach: "Sign your saved browser out of one site, as the browser's site list does (DELETE /browser_profiles/{scope}/sites/{site}); running sessions using it, yours and the ones it is shared into, are signed out too. With by_id, site is the listed site_id. A failed cleanup leaves the site removing, to retry.",
  clients: ["web", "mac"],
});

export const browserProfiles = { removeSite: removeSite };

export const BROWSER_PROFILE_OPERATIONS: AnyOperation[] = [removeSite];

export const BROWSER_PROFILES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/browser_profiles",
  operations: BROWSER_PROFILE_OPERATIONS,
  exceptions: [
    { method: "DELETE", path: "/browser_profiles/{scope}/shares/{share}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /browser_profiles." },
    { method: "GET", path: "/browser_profiles", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /browser_profiles." },
    { method: "GET", path: "/browser_profiles/{scope}/export", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /browser_profiles." },
    { method: "POST", path: "/browser_profiles/{scope}/device-export", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /browser_profiles." },
    { method: "POST", path: "/browser_profiles/{scope}/imports", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /browser_profiles." },
    { method: "POST", path: "/browser_profiles/{scope}/shares", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /browser_profiles." },
  ],
});

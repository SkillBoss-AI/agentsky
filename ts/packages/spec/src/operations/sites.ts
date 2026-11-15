// Sites: a stable public address in a workspace for a shared artifact (RFC-0183 section 4, hosting.*; F53), or a
// deployed app: a frontend the workspace built (a fork of the web starter, a vibe-coded app), served from its own
// origin and calling the API as an app it registered itself. A session's port is a live app with its own address and
// state (GET /sessions/{id}/ports), never a site.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const name = z.string().min(1).max(40).describe("1 to 40 lowercase letters, digits or dashes; the last part of the address");
const DEPLOY = { type: "object", required: ["id", "file_count", "bytes", "entry", "spa", "created_at"], properties: { id: { type: "string" }, file_count: { type: "integer" }, bytes: { type: "integer" }, entry: { type: "string" }, spa: { type: "boolean" }, created_at: { type: "string", format: "date-time" } } };
const SITE = { type: "object", required: ["name", "url", "kind", "artifact_id", "created_at", "updated_at"], properties: { name: { type: "string" }, url: { type: "string", format: "uri", description: "The stable address; it never changes while the site exists" }, kind: { type: "string", enum: ["published", "app"], description: "published: a shared artifact's address. app: a deployed frontend on its own origin" }, artifact_id: { type: ["string", "null"], description: "The shared artifact a published site serves; null for an app" }, deploy: { oneOf: [DEPLOY, { type: "null" }], description: "An app's current deploy; null before its first. Absent on a published site" }, app_origin: { type: ["string", "null"], description: "An app's own origin, to register as its sign-in redirect; null while the platform has no app domain (the app then answers only at its path address, sandboxed)" }, domains: { type: "array", items: { type: "string" }, description: "An app's active custom domains (GET /sites/{name}/domains for all, with their status)" }, created_at: { type: "string", format: "date-time" }, updated_at: { type: "string", format: "date-time" } } };
const RULE = "A site serves only an artifact already shared publicly (409 artifact_not_public otherwise) and never makes anything public; when the artifact stops being shared the address answers 404 until it is shared again. Republishing the artifact keeps the address.";

const list = operation({
  id: "site.list",
  host: "asteroids",
  http: { method: "GET", path: "/sites" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_sites", title: "List the workspace's sites", input: {} }, sky: "site ls", openapi: { summary: "The workspace's sites, newest first [read]", description: `Every persistent publish of the workspace with its stable address. ${RULE}`, responses: { "200": jsonResponse("OK", { type: "object", properties: { sites: { type: "array", items: SITE } } }) } } },
  agent: true,
  teach: "The workspace's sites: stable public addresses of shared artifacts (GET /sites).",
  clients: [],
});

const read = operation({
  id: "site.read",
  host: "asteroids",
  http: { method: "GET", path: "/sites/{name}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "read_site", title: "Read a site", input: { name }, args: { name: "name" } }, sky: "site get", openapi: { summary: "One site [read]", description: RULE, params: { name: "The site's name" }, responses: { "200": jsonResponse("OK", SITE) } } },
  agent: true,
  teach: "One site and its stable address (GET /sites/{name}).",
  clients: [],
});

const create = operation({
  id: "site.create",
  host: "asteroids",
  http: { method: "POST", path: "/sites" },
  scope: "write",
  effect: "create",
  input: z.object({ name: z.string(), artifact_id: z.string().min(1).max(200) }).strict(),
  surfaces: { mcp: { name: "create_site", title: "Give a shared artifact a stable address", input: { name, artifact_id: z.string().min(1).max(200) } }, sky: "site create", openapi: { summary: "Give a shared artifact a stable address [write]", description: `409 name_taken when the workspace already has a site by that name; 409 sites_full at 50. Needs the right to edit the artifact. ${RULE}`, body: { type: "object", required: ["name", "artifact_id"], properties: { name: { type: "string" }, artifact_id: { type: "string" } } }, responses: { "201": jsonResponse("Created", SITE) } } },
  agent: true,
  teach: "Give an artifact that is already shared a stable public address in the workspace (POST /sites).",
  clients: [],
});

const point = operation({
  id: "site.point",
  host: "asteroids",
  http: { method: "PATCH", path: "/sites/{name}" },
  scope: "write",
  effect: "change",
  input: z.object({ artifact_id: z.string().min(1).max(200) }).strict(),
  surfaces: { mcp: { name: "point_site", title: "Point a site at another shared artifact", input: { name, artifact_id: z.string().min(1).max(200) }, args: { name: "name" } }, sky: "site point", openapi: { summary: "Point a site at another shared artifact; its address stays [write]", description: RULE, params: { name: "The site's name" }, body: { type: "object", required: ["artifact_id"], properties: { artifact_id: { type: "string" } } }, responses: { "200": jsonResponse("OK", SITE) } } },
  agent: true,
  teach: "Point a site at another shared artifact; the address does not change (PATCH /sites/{name}).",
  clients: [],
});

const remove = operation({
  id: "site.delete",
  host: "asteroids",
  http: { method: "DELETE", path: "/sites/{name}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "delete_site", title: "Remove a site", input: { name }, args: { name: "name" } }, sky: "site rm", openapi: { summary: "Remove a site; its address answers 404 from then on [write]", description: "What it served is unchanged.", params: { name: "The site's name" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { deleted: { type: "boolean" } } }) } } },
  agent: true,
  teach: "Remove a site; the artifact it served is unchanged (DELETE /sites/{name}).",
  clients: [],
});

const deployFile = z.object({ path: z.string().min(1).max(512).describe("The file's path in the build, such as index.html or assets/app.js"), content_base64: z.string().describe("The file's bytes, base64") }).strict();
const deployInput = {
  files: z.array(deployFile).min(1).max(2000).describe("Every file of the build (a static site or a single-page app); at most 2000 files, 10 MiB each, 50 MiB in all"),
  entry: z.string().min(1).max(512).optional().describe("The file the bare address answers with; index.html when left out"),
  spa: z.boolean().optional().describe("Answer every unknown page path (one with no extension) with the entry, for client-side routes; true when left out"),
};
const APP_RULE = "An app site is served from its own origin (app_origin), which shares no cookie with the platform; until the platform has an app domain it answers only at its path address, sandboxed. A hosted app never carries a key: register it as an app (POST /oauth_clients with client_type public and app_origin plus a callback path as its redirect) and sign people in with PKCE; a deploy holding a live API key is refused (422 secret_in_bundle). Its files are the workspace's stored files, billed by the storage meter, and the bytes it serves are billed per day as hosting, both at cost times two.";

const deploy = operation({
  id: "site.deploy",
  host: "asteroids",
  http: { method: "POST", path: "/sites/{name}/deploys" },
  scope: "write",
  effect: "change",
  input: z.object(deployInput).strict(),
  surfaces: { mcp: { name: "deploy_site", title: "Deploy a built frontend as an app site", input: { name, ...deployInput }, args: { name: "name" } }, sky: "site deploy", openapi: { summary: "Deploy a built frontend as the workspace's app site; its address stays [write]", description: `Makes the app site on the first deploy and serves the new deploy at once; the three latest deploys are kept. 409 site_kind when the name is a published site's; 400 invalid_path or entry_missing; 413 deploy_too_large; 409 artifact_storage_limit. ${APP_RULE}`, params: { name: "The site's name" }, body: { type: "object", required: ["files"], properties: { files: { type: "array", items: { type: "object", required: ["path", "content_base64"], properties: { path: { type: "string" }, content_base64: { type: "string" } } } }, entry: { type: "string" }, spa: { type: "boolean" } } }, responses: { "201": jsonResponse("Deployed", SITE) } } },
  agent: true,
  teach: "Deploy a built static site or single-page app (a fork of the web starter, a vibe-coded app) to the workspace's app site, on its own stable origin (POST /sites/{name}/deploys). It signs people in as an app it registered (POST /oauth_clients, client_type public), never with a key.",
  clients: [],
});

const hostname = z.string().min(4).max(253).describe("A hostname you control, such as app.example.com");
const DOMAIN = { type: "object", required: ["hostname", "status", "records"], properties: { hostname: { type: "string" }, status: { type: "string", enum: ["awaiting_dns", "awaiting_certificate", "active"] }, records: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["TXT", "CNAME"] }, name: { type: "string" }, value: { type: "string" } } }, description: "What to add at the domain's DNS: the TXT ownership record and the CNAME to the platform" }, verified_at: { type: ["string", "null"], format: "date-time" }, active_at: { type: ["string", "null"], format: "date-time" }, created_at: { type: "string", format: "date-time" } } };
const DOMAIN_RULE = "A custom domain serves an app site once its TXT ownership record is verified and the edge's certificate for it is issued (status active). A hostname is held by one site on the platform (409 domain_taken); the platform's own names are refused (400 invalid_hostname); at most 5 per site.";

const domainAdd = operation({
  id: "site.domain.add",
  host: "asteroids",
  http: { method: "POST", path: "/sites/{name}/domains" },
  scope: "write",
  effect: "create",
  input: z.object({ hostname: z.string().min(4).max(253) }).strict(),
  surfaces: { mcp: { name: "add_site_domain", title: "Give an app site a custom domain", input: { name, hostname }, args: { name: "name" } }, sky: "site domain add", openapi: { summary: "Give an app site a custom domain; answers the DNS records to add [write]", description: `Add the TXT and CNAME records the answer names, then verify (POST /sites/{name}/domains/{hostname}/verify). ${DOMAIN_RULE}`, params: { name: "The site's name" }, body: { type: "object", required: ["hostname"], properties: { hostname: { type: "string" } } }, responses: { "201": jsonResponse("Created", DOMAIN) } } },
  agent: true,
  teach: "Give a deployed app site a custom domain; answers the TXT and CNAME records to add (POST /sites/{name}/domains).",
  clients: [],
});

const domainList = operation({
  id: "site.domain.list",
  host: "asteroids",
  http: { method: "GET", path: "/sites/{name}/domains" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_site_domains", title: "List an app site's custom domains", input: { name }, args: { name: "name" } }, sky: "site domain ls", openapi: { summary: "An app site's custom domains and where each stands [read]", description: DOMAIN_RULE, params: { name: "The site's name" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { domains: { type: "array", items: DOMAIN } } }) } } },
  agent: true,
  teach: "An app site's custom domains and their status (GET /sites/{name}/domains).",
  clients: [],
});

const domainVerify = operation({
  id: "site.domain.verify",
  host: "asteroids",
  http: { method: "POST", path: "/sites/{name}/domains/{hostname}/verify" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { mcp: { name: "verify_site_domain", title: "Check a custom domain's DNS ownership record", input: { name, hostname }, args: { name: "name", hostname: "hostname" } }, sky: "site domain verify", openapi: { summary: "Check the TXT ownership record now [write]", description: `409 dns_not_ready names what was found. Once verified, the edge certificate is issued within minutes and the status becomes active. ${DOMAIN_RULE}`, params: { name: "The site's name", hostname: "The domain" }, responses: { "200": jsonResponse("OK", DOMAIN) } } },
  agent: true,
  teach: "Check a custom domain's TXT ownership record now (POST /sites/{name}/domains/{hostname}/verify).",
  clients: [],
});

const domainRemove = operation({
  id: "site.domain.remove",
  host: "asteroids",
  http: { method: "DELETE", path: "/sites/{name}/domains/{hostname}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { mcp: { name: "remove_site_domain", title: "Remove an app site's custom domain", input: { name, hostname }, args: { name: "name", hostname: "hostname" } }, sky: "site domain rm", openapi: { summary: "Remove a custom domain; the edge stops routing it [write]", params: { name: "The site's name", hostname: "The domain" }, responses: { "200": jsonResponse("OK", { type: "object", properties: { deleted: { type: "boolean" } } }) } } },
  agent: true,
  teach: "Remove a custom domain from an app site (DELETE /sites/{name}/domains/{hostname}).",
  clients: [],
});

export const sites = { list, read, create, point, delete: remove, deploy, domainAdd, domainList, domainVerify, domainRemove };
export const SITE_OPERATIONS: AnyOperation[] = [list, read, create, point, remove, deploy, domainAdd, domainList, domainVerify, domainRemove];

export const SITES_GROUP = operationGroup({ host: "asteroids", prefix: "/sites", operations: SITE_OPERATIONS, exceptions: [] });

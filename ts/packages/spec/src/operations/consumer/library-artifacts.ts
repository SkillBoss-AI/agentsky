// The person's Library outputs, served by agent-use. The bodies these routes take are read by the artifact domain, so the input is the domain's to check.
import { z } from "zod";
import { operation, operationGroup, type AnyOperation, noInput } from "../define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const CURSOR = z.string().max(4096).optional().describe("The cursor of the previous page.");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const seg = (value: unknown) => encodeURIComponent(String(value));

const list = operation({
  id: "library.artifacts.list",
  host: "agent-use",
  http: { method: "GET", path: "/library/artifacts", query: { "q": z.string().optional(), "visibility": z.string().optional(), "scope": z.string().optional(), "cursor": z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "list_library_artifacts", title: "List Library outputs", input: { search: z.string().max(200).optional(), cursor: CURSOR }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: "/library/artifacts", query: { q: a.search, cursor: a.cursor } }) }, openapi: {"operationId":"listLibraryArtifacts","summary":"List Library artifacts","description":"The caller's artifact Library, as the web Library lists it, newest first; each of their own rows names the thread (`threadId`) whose agent saved it.","security":[{"bearerAuth":[]}],"parameters":[{"name":"q","in":"query","schema":{"type":"string"},"description":"Search the names."},{"name":"visibility","in":"query","schema":{"type":"string"}},{"name":"scope","in":"query","schema":{"type":"string"}},{"name":"cursor","in":"query","schema":{"type":"string"}}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"artifacts":{"type":"array","items":{"type":"object"}},"nextCursor":{"type":"string","nullable":true}}}}}},"400":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "The person's Library outputs (artifacts their agents saved or they uploaded), newest first (GET /library/artifacts).",
  clients: ["web","mac"],
});

const readShare = operation({
  id: "library.artifacts.readShare",
  host: "agent-use",
  http: { method: "GET", path: "/library/artifacts/{id}/share" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { mcp: { name: "get_library_artifact_share", title: "Read a Library output's sharing", input: { artifact_id: id("Library artifact id") }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: `/library/artifacts/${seg(a.artifact_id)}/share` }) }, openapi: {"operationId":"getLibraryArtifactShare","summary":"Read a Library artifact's sharing","description":"Whether the artifact's public link is on, the link, and the version it serves.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Artifact id."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"404":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Whether a Library output's public link is on, the link, and the version it serves, as the Share dialog shows (GET /library/artifacts/{id}/share).",
  clients: ["web","mac"],
});

const changeShare = operation({
  id: "library.artifacts.changeShare",
  host: "agent-use",
  http: { method: "PATCH", path: "/library/artifacts/{id}/share" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "set_library_artifact_share", title: "Share or unshare a Library output", input: { artifact_id: id("Library artifact id"), enabled: z.boolean(), revision: z.number().int(), public_version: z.number().int().nullable().optional(), sharing_revision: z.string().regex(/^[a-f0-9]{64}$/).optional(), revoke_all: z.literal(true).optional() }, strict: true, idempotent: true, scope: "write", noWorkspace: true, request: (a: Args) => ({ method: "PATCH", path: `/library/artifacts/${seg(a.artifact_id)}/share`, body: { enabled: a.enabled, revision: a.revision, publicVersion: a.public_version, sharingRevision: a.sharing_revision, revokeAll: a.revoke_all } }) }, openapi: {"operationId":"shareLibraryArtifact","summary":"Share or unshare a Library artifact","description":"Turn the public link on or off, as the web share dialog does. `revision` is the current version; `publicVersion` pins the version every public alias serves. Disabling revokes every public alias but keeps authenticated grants. Optional sharingRevision compares the whole access state; revokeAll=true with enabled=false also stops workspace/member grants and placement atomically. A fixed-workspace credential cannot read or change whole-artifact sharing if any audience grant is outside its credential ceiling.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Artifact id."}],"body":{"type":"object","required":["enabled","revision"],"properties":{"enabled":{"type":"boolean"},"revision":{"type":"integer"},"publicVersion":{"type":"integer","nullable":true},"fromPublicVersion":{"type":"integer","nullable":true},"sharingRevision":{"type":"string","pattern":"^[a-f0-9]{64}$"},"revokeAll":{"type":"boolean","enum":[true]}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"403":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"404":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"409":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"503":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Turn a Library output's public link on or off, as the Share dialog does (PATCH /library/artifacts/{id}/share). revision is the current version (a stale one is refused); public_version pins the version public links serve. Turning it off revokes every public link but keeps workspace and member grants, unless revoke_all. Only when the person asked.",
  clients: ["web","mac"],
});

const place = operation({
  id: "library.artifacts.place",
  host: "agent-use",
  http: { method: "PATCH", path: "/library/artifacts/{id}/workspace" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { mcp: { name: "place_library_artifact", title: "Place a Library output in a workspace", input: { artifact_id: id("Library artifact id"), workspace: z.string().min(1).max(200).nullable().describe("Workspace slug, or null for only you"), sharing_revision: z.string().regex(/^[a-f0-9]{64}$/).optional() }, strict: true, idempotent: true, scope: "write", noWorkspace: true, request: (a: Args) => ({ method: "PATCH", path: `/library/artifacts/${seg(a.artifact_id)}/workspace`, body: { workspace: a.workspace, sharingRevision: a.sharing_revision } }) }, openapi: {"operationId":"placeLibraryArtifact","summary":"Place a Library artifact in a workspace","description":"Place the caller's own artifact in a workspace they belong to (by its key), or with null take it back to them alone.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Artifact id."}],"body":{"type":"object","required":["workspace"],"properties":{"workspace":{"type":"string","nullable":true},"sharingRevision":{"type":"string","pattern":"^[a-f0-9]{64}$"}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"403":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"404":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Place the person's own Library output in a workspace they belong to, or with null take it back to them alone, as the output's Move to menu does (PATCH /library/artifacts/{id}/workspace).",
  clients: ["web","mac"],
});

const remove = operation({
  id: "library.artifacts.delete",
  host: "agent-use",
  http: { method: "DELETE", path: "/library/artifacts/{id}" },
  scope: "write",
  effect: "destructive",
  input: z.unknown(),
  surfaces: { mcp: { name: "delete_library_artifact", title: "Delete a Library output", input: { artifact_id: id("Library artifact id"), revision: z.number().int() }, idempotent: true, scope: "write", noWorkspace: true, request: (a: Args) => ({ method: "DELETE", path: `/library/artifacts/${seg(a.artifact_id)}`, body: { revision: a.revision } }) }, openapi: {"operationId":"deleteLibraryArtifact","summary":"Delete a Library artifact","description":"Delete the caller's own artifact with all its versions. `revision` names the version they were looking at, so a stale delete is refused.","security":[{"bearerAuth":[]}],"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Artifact id."}],"body":{"type":"object","required":["revision"],"properties":{"revision":{"type":"integer"}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"deleted":{"type":"boolean"}}}}}},"400":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"401":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"403":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"404":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"409":{"description":"Error — { error: { code, message } }","content":{"application/json":{"schema":{"type":"object","properties":{"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}},"headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}}},"default":{"description":"Error — { error: { code, message, request_id } }","headers":{"Request-Id":{"description":"This request's id (req_…), also in error.request_id.","schema":{"type":"string"}}},"content":{"application/json":{"schema":{"type":"object","required":["error"],"properties":{"error":{"type":"object","required":["code","message"],"properties":{"code":{"type":"string","description":"Stable machine-readable condition; branch on this, never on message."},"message":{"type":"string","description":"What went wrong and how to fix it, for people. May change."},"request_id":{"type":"string","description":"This request's id (req_…), the same value as the Request-Id header. Quote it when asking for support."}}}}}}}}}} },
  agent: true,
  teach: "Delete the person's own Library output with all its versions, as its Delete does (DELETE /library/artifacts/{id}). revision is the version they were looking at, so a stale delete is refused. Only when the person asked.",
  clients: ["web","mac"],
});

const thumbnail = operation({
  id: "library.artifacts.thumbnail",
  host: "agent-use",
  http: { method: "GET", path: "/library/artifacts/{id}/thumbnail", query: { "version": z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { operationId: "readLibraryArtifactThumbnail", summary: "A Library artifact's preview picture", description: "The picture the Library grid shows for one saved version. 404 `thumbnail_unavailable` when that version has none; the artifact itself is `GET /library/artifacts/{id}/download`.", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "Artifact id." }, { name: "version", in: "query", schema: { type: "integer" }, description: "A saved version; the current one when omitted." }], responses: { "200": { description: "OK", content: { "image/*": { schema: { type: "string", format: "binary" } } } } } } },
  agent: false,
  teach: "The preview picture the Library grid shows for one saved version of an artifact (GET /library/artifacts/{id}/thumbnail).",
  clients: ["mac"],
});

export const libraryArtifacts = { list, readShare, changeShare, place, remove, thumbnail };

export const LIBRARY_ARTIFACTS_OPERATIONS: AnyOperation[] = [list, readShare, changeShare, place, remove, thumbnail];

export const LIBRARY_ARTIFACTS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/library/artifacts",
  operations: LIBRARY_ARTIFACTS_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/library/artifacts/{id}/download", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/library/artifacts/{id}/export", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/library/artifacts/{id}", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "GET", path: "/library/artifacts/{id}/source", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "PATCH", path: "/library/artifacts/{id}/source", reason: "Not yet pinned; no MCP tool forwards to it." },
    { method: "POST", path: "/library/artifacts", reason: "Not yet pinned; no MCP tool forwards to it." },
  ],
});

const upgrades = operation({
  id: "library.upgrades.list",
  host: "agent-use",
  http: { method: "GET", path: "/library/upgrades" },
  scope: "write",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { operationId: "listLibraryUpgrades", summary: "Your Library files with an upgrade underway", description: "Whether a file's upgrade can start (`new_starts_enabled`), and your own files whose upgrade has started and not finished, by id and name. Each is read, advanced and cancelled through `/consumer/artifact-adoptions/{sourceId}/upgrade`. Needs a write key that is not fixed to one workspace.", responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", properties: { new_starts_enabled: { type: "boolean" }, open: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } } } } } } } } } } },
  agent: false,
  teach: "Whether a Library file's upgrade can start, and the person's files whose upgrade is underway (GET /library/upgrades).",
  clients: ["mac"],
});

export const libraryUpgrades = { upgrades };

export const LIBRARY_UPGRADES_OPERATIONS: AnyOperation[] = [upgrades];

export const LIBRARY_UPGRADES_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/library/upgrades",
  operations: LIBRARY_UPGRADES_OPERATIONS,
  exceptions: [

  ],
});

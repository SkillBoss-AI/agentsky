// MCP tools that forward to `/v1` but are not one route's plain forward: they share a route with other tools, choose between
// routes, or add a check of the MCP server around the call. Their route stays recorded where it is (`artifacts.ts`, or the
// host's own file); the table holds the tool's definition. See `toolOperation`.
import { z } from "zod";
import { browserDownloadArguments } from "../browser-downloads";
import { LIBRARY_FILE_REF, LIBRARY_LINK_ACCESS, LIBRARY_LINK_REVISION, LIBRARY_LINK_WORKSPACE, SHARED_LIBRARY_SAVE_FIELDS, SHARED_LIBRARY_TOKEN } from "../operation-schemas";
import { toolOperation, WORKSPACE, type ToolRequest } from "./define";

type Shape = Record<string, z.ZodType>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
export type ForwardSpec = { title: string; description: string; input: Shape; readOnly: boolean; scope?: "admin" | "write"; strictInput?: boolean; idempotent?: boolean; destructive?: boolean; request: (args: Args) => ToolRequest };
export const fromSpec = (spec: ForwardSpec) => ({ scope: spec.scope ?? (spec.readOnly ? ("read" as const) : ("write" as const)), effect: spec.destructive ? ("destructive" as const) : spec.readOnly ? ("read" as const) : ("change" as const), teach: spec.description });
export const mcpOf = (spec: ForwardSpec) => ({ title: spec.title, input: spec.input, noWorkspace: true, ...(spec.scope ? { scope: spec.scope } : {}), ...(spec.strictInput ? { strict: true } : {}), ...(spec.idempotent !== undefined ? { idempotent: spec.idempotent } : {}), request: spec.request });
const seg = encodeURIComponent;
const id = (what: string) => z.string().trim().min(1).max(200).describe(what);

function canonicalAdoptionSpec(op: "read" | "verify" | "cancel"): ForwardSpec {
  return {
    title: `${op} inactive artifact adoption`,
    description: `${op === "read" ? "Read your immutable owner intent" : op === "verify" ? "Verify the prepared source provenance; target remains inactive" : "Retire your canonical intent before cancel_source_artifact_adoption"}. ${op === "read" ? "GET" : "POST"} /artifacts/adoptions/{target_id}${op === "read" ? "" : `/${op}`}. Every operation requires your unrestricted owner write bearer. No content transfer or writer activation. Retired requests cannot be resurrected; use a new request_id after cancellation.`,
    input: { target_id: id("Canonical inactive target id"), ...(op === "cancel" ? { request_id: z.string().min(16).max(120) } : {}) }, readOnly: op === "read", scope: "write", strictInput: true,
    request: a => ({ method: op === "read" ? "GET" : "POST", path: `/artifacts/adoptions/${seg(a.target_id)}${op === "read" ? "" : `/${op}`}`, ...(op === "cancel" ? { body: { request_id: a.request_id } } : {}) }),
  };
}

function sourceAdoptionSpec(op: "prepare" | "proof" | "cancel_source"): ForwardSpec {
  return {
    title: `${op.replaceAll("_", " ")} source artifact adoption`,
    description: `${op === "prepare" ? "Bind an inactive source provenance snapshot to your concrete canonical intent" : op === "proof" ? "Read a prepared source proof" : "Clear a source binding only after canonical retirement"}. ${op === "proof" ? "GET" : "POST"} /consumer/artifact-adoptions/{source_id}${op === "prepare" ? "" : op === "proof" ? "/proof" : "/cancel"}. Requires the actual source owner's unrestricted write bearer, including for proof. Collaborator access is insufficient. Content or sharing changes invalidate the snapshot; cancel canonical intent then source binding and start a new intent. No content transfer or activation.`,
    input: { source_id: z.string().min(1).max(128), target_id: id("Canonical inactive target id"), request_id: z.string().min(16).max(120) }, readOnly: op === "proof", scope: "write", strictInput: true,
    ...(op === "cancel_source" ? { idempotent: false } : {}),
    request: a => ({ method: op === "proof" ? "GET" : "POST", path: `/consumer/artifact-adoptions/${seg(a.source_id)}${op === "prepare" ? "" : op === "proof" ? "/proof" : "/cancel"}`, ...(op === "proof" ? { query: { target_id: a.target_id, request_id: a.request_id } } : { body: { target_id: a.target_id, request_id: a.request_id } }) }),
  };
}


const MAC_WORKSPACE = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).nullable().optional().describe("Operation workspace slug; null explicitly selects your default workspace. Omit to use the key-bound workspace or Mac enrollment. Transport scope is checked against membership, key and task binding; this is not a tool argument.");
const macBrowserSpec = (name: keyof typeof browserDownloadArguments): ForwardSpec => ({
  title: `Mac browser ${name.replaceAll("_", " ")}`,
  description: `Call ${name} on an owned browser reach through POST /desktop/mounts/{mount}/tools/${name}. Download accepts only the current document's read_page AX ref and an authorized file_path, never a supplied URL. Requires current workspace/site/folder authorization; no additional prompt with that authorization. Downloads and status include only this reach. Human downloads cannot be cancelled or taken over. Cancel returns saving while an admitted native commit awaits its receipt; poll download_status for the final receipt. This REST relay requires a personal write key for all four POST calls, including list/status; readOnly describes behavior, not credential scope. Completion returns full bytes/hash metadata, not image base64. Reuse request_id when retrying.`,
  input: { mount: z.string().trim().min(1).max(200).describe("Owned browser mount id"), workspace: MAC_WORKSPACE, ...browserDownloadArguments[name].shape, request_id: z.string().regex(/^[a-zA-Z0-9_-]{16,200}$/) },
  readOnly: name === "downloads" || name === "download_status",
  idempotent: true,
  request: (a) => ({ method: "POST", path: `/desktop/mounts/${seg(a.mount)}/tools/${name}`, ...(a.workspace !== undefined ? { query: { workspace: a.workspace ?? "" } } : {}), body: { arguments: browserDownloadArguments[name].parse(Object.fromEntries(Object.keys(browserDownloadArguments[name].shape).filter(key => a[key] !== undefined).map(key => [key, a[key]]))), request_id: a.request_id } }),
});
export const macBrowserDownload = toolOperation({ id: "tool.mac_browser_download", ...fromSpec(macBrowserSpec("download")), surfaces: { mcp: { name: "mac_browser_download", ...mcpOf(macBrowserSpec("download")) } }, routes: ["POST /desktop/mounts/{mount}/tools/{tool}"] });
export const macBrowserDownloads = toolOperation({ id: "tool.mac_browser_downloads", ...fromSpec(macBrowserSpec("downloads")), surfaces: { mcp: { name: "mac_browser_downloads", ...mcpOf(macBrowserSpec("downloads")) } }, routes: ["POST /desktop/mounts/{mount}/tools/{tool}"] });
export const macBrowserDownloadStatus = toolOperation({ id: "tool.mac_browser_download_status", ...fromSpec(macBrowserSpec("download_status")), surfaces: { mcp: { name: "mac_browser_download_status", ...mcpOf(macBrowserSpec("download_status")) } }, routes: ["POST /desktop/mounts/{mount}/tools/{tool}"] });
export const macBrowserCancelDownload = toolOperation({ id: "tool.mac_browser_cancel_download", ...fromSpec(macBrowserSpec("cancel_download")), surfaces: { mcp: { name: "mac_browser_cancel_download", ...mcpOf(macBrowserSpec("cancel_download")) } }, routes: ["POST /desktop/mounts/{mount}/tools/{tool}"] });

export const requestArtifactAdoption = toolOperation({
  id: "tool.request_artifact_adoption", scope: "write", effect: "change",
  teach: "Create an inactive owner intent (POST /artifacts/adoptions). Requires your unrestricted personal write bearer or the exact first-party consumer client; no workspace, task, app or restricted keys. Reuse request_id on retry. This does not reserve the source, transfer content or activate a writer. Prepare the source next.",
  surfaces: { mcp: { name: "request_artifact_adoption", title: "Request inactive artifact adoption", noWorkspace: true, input: { source_id: z.string().min(1).max(128), request_id: z.string().min(16).max(120) }, scope: "write", strict: true, request: a => ({ method: "POST", path: "/artifacts/adoptions", body: { source_namespace: "agent-use", source_id: a.source_id, request_id: a.request_id } }) } },
  routes: ["POST /artifacts/adoptions"],
});

export const readArtifactAdoption = toolOperation({ id: "tool.read_artifact_adoption", ...fromSpec(canonicalAdoptionSpec("read")), surfaces: { mcp: { name: "read_artifact_adoption", ...mcpOf(canonicalAdoptionSpec("read")) } }, routes: ["GET /artifacts/adoptions/{target_id}"] });

export const verifyArtifactAdoption = toolOperation({ id: "tool.verify_artifact_adoption", ...fromSpec(canonicalAdoptionSpec("verify")), surfaces: { mcp: { name: "verify_artifact_adoption", ...mcpOf(canonicalAdoptionSpec("verify")) } }, routes: ["POST /artifacts/adoptions/{target_id}/verify"] });

export const cancelArtifactAdoption = toolOperation({ id: "tool.cancel_artifact_adoption", ...fromSpec(canonicalAdoptionSpec("cancel")), surfaces: { mcp: { name: "cancel_artifact_adoption", ...mcpOf(canonicalAdoptionSpec("cancel")) } }, routes: ["POST /artifacts/adoptions/{target_id}/cancel"] });

export const prepareArtifactAdoption = toolOperation({ id: "tool.prepare_artifact_adoption", ...fromSpec(sourceAdoptionSpec("prepare")), surfaces: { mcp: { name: "prepare_artifact_adoption", ...mcpOf(sourceAdoptionSpec("prepare")) } }, routes: ["POST /consumer/artifact-adoptions/{source_id}"] });

export const proofArtifactAdoption = toolOperation({ id: "tool.proof_artifact_adoption", ...fromSpec(sourceAdoptionSpec("proof")), surfaces: { mcp: { name: "proof_artifact_adoption", ...mcpOf(sourceAdoptionSpec("proof")) } }, routes: ["GET /consumer/artifact-adoptions/{source_id}/proof"] });

export const cancelSourceArtifactAdoption = toolOperation({ id: "tool.cancel_source_artifact_adoption", ...fromSpec(sourceAdoptionSpec("cancel_source")), surfaces: { mcp: { name: "cancel_source_artifact_adoption", ...mcpOf(sourceAdoptionSpec("cancel_source")) } }, routes: ["POST /consumer/artifact-adoptions/{source_id}/cancel"] });

export const listArtifactAdoptions = toolOperation({
  id: "tool.list_artifact_adoptions", scope: "write", effect: "read",
  teach: "Read whether new legacy artifact activations are enabled and which of yours are unfinished (GET /artifacts/adoptions). Check this before starting: a disabled gate returns 503 not_enabled, while unfinished ones stay recoverable. Requires your unrestricted personal write bearer.",
  surfaces: { mcp: { name: "list_artifact_adoptions", title: "Read whether artifact upgrades can start", noWorkspace: true, input: {}, scope: "write", strict: true, request: () => ({ method: "GET", path: "/artifacts/adoptions" }) } },
  routes: ["GET /artifacts/adoptions"],
});

export const readArtifactUpgrade = toolOperation({
  id: "tool.read_artifact_upgrade", scope: "write", effect: "read",
  teach: "Read where the upgrade of one older consumer file stands (GET /consumer/artifact-adoptions/{source_id}/upgrade), from durable state. Requires the source owner's unrestricted personal write bearer.",
  surfaces: { mcp: { name: "read_artifact_upgrade", title: "Read one file's upgrade", noWorkspace: true, input: { source_id: z.string().min(1).max(200) }, scope: "write", strict: true, request: a => ({ method: "GET", path: `/consumer/artifact-adoptions/${seg(a.source_id)}/upgrade` }) } },
  routes: ["GET /consumer/artifact-adoptions/{source_id}/upgrade"],
});

export const advanceArtifactUpgrade = toolOperation({
  id: "tool.advance_artifact_upgrade", scope: "write", effect: "change",
  teach: "Run one idempotent step of upgrading an older consumer file (POST /consumer/artifact-adoptions/{source_id}/upgrade); repeat until stage is active. It freezes the file's old writer and copies every saved version: tell the owner a complete copy cannot be undone, then pass accept_one_way true. Prefer this to driving the separate adoption and activation tools. Stage stale means the file changed: cancel_artifact_upgrade, then start again.",
  surfaces: { mcp: { name: "advance_artifact_upgrade", title: "Run the next step of one file's upgrade", noWorkspace: true, input: { source_id: z.string().min(1).max(200), accept_one_way: z.boolean().optional() }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "POST", path: `/consumer/artifact-adoptions/${seg(a.source_id)}/upgrade`, body: a.accept_one_way === undefined ? {} : { accept_one_way: a.accept_one_way } }) } },
  routes: ["POST /consumer/artifact-adoptions/{source_id}/upgrade"],
});

export const cancelArtifactUpgrade = toolOperation({
  id: "tool.cancel_artifact_upgrade", scope: "write", effect: "change",
  teach: "Cancel an older consumer file's upgrade before copying finishes (POST /consumer/artifact-adoptions/{source_id}/upgrade/cancel), resuming an earlier interrupted cancel. A complete copy returns 409 and must be finished with advance_artifact_upgrade.",
  surfaces: { mcp: { name: "cancel_artifact_upgrade", title: "Cancel one file's upgrade", noWorkspace: true, input: { source_id: z.string().min(1).max(200) }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "POST", path: `/consumer/artifact-adoptions/${seg(a.source_id)}/upgrade/cancel` }) } },
  routes: ["POST /consumer/artifact-adoptions/{source_id}/upgrade/cancel"],
});

export const importArtifact = toolOperation({
  id: "tool.import_artifact", scope: "write", effect: "change",
  teach: "Bring a file or a public web page in as a new artifact (POST /artifacts/imports). Send url for a snapshot of a public https page, or file_name with content_base64 for a file up to 16 MiB. Private and link-local addresses and redirects are refused, and the page's script does not run. The original is version 1's file in a task's folder, where agents read it; with no task_id it goes in the person's own imports folder. A zip holding a web page is unpacked with its paths checked. Reuse request_id when retrying. The answer's export_formats and conversions say what it can become next.",
  surfaces: { mcp: { name: "import_artifact", title: "Import a file or a public page as an artifact", noWorkspace: true, input: { url: z.string().min(1).max(2048).optional().describe("A public https page to snapshot"), file_name: z.string().min(1).max(1024).optional().describe("The file's name, which decides its format"), content_base64: z.string().min(1).optional().describe("The file's bytes, base64"), name: z.string().min(1).max(120).optional().describe("The artifact's name; defaults to the file's name or the page's title"), task_id: id("The task whose folder holds it; required with a workspace key").optional(), request_id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/).optional().describe("Send the same value when retrying") }, idempotent: false, request: (a) => ({ method: "POST", path: "/artifacts/imports", body: { ...(a.url !== undefined ? { url: a.url } : {}), ...(a.file_name !== undefined ? { file_name: a.file_name } : {}), ...(a.content_base64 !== undefined ? { content_base64: a.content_base64 } : {}), ...(a.name !== undefined ? { name: a.name } : {}), ...(a.task_id !== undefined ? { task_id: a.task_id } : {}), ...(a.request_id !== undefined ? { request_id: a.request_id } : {}) } }) } },
  routes: ["POST /artifacts/imports"],
});

export const readSharedLibraryFile = toolOperation({
  id: "tool.read_shared_library_file", scope: "read", effect: "read",
  teach: "Read a native document snapshot directly from its shared URL token (GET /library/shared/{token}), or public true for a view-only public URL (GET /library/public/{token}). Returns editable, opaque source revision, native text/HTML/Office and supported history. Uses this connection's own key for recipient access; no connection workspace is substituted. Public links have no writer. For original binary bytes use sky library links read --output.",
  surfaces: { mcp: { name: "read_shared_library_file", title: "Read a shared Library document", noWorkspace: true, input: { token: SHARED_LIBRARY_TOKEN, public: z.boolean().optional() }, request: (a) => ({ method: "GET", path: `/library/${a.public ? "public" : "shared"}/${seg(a.token)}` }) } },
  routes: ["GET /library/public/{token}","GET /library/shared/{token}"],
});

export const saveSharedLibraryFile = toolOperation({
  id: "tool.save_shared_library_file", scope: "write", effect: "change",
  teach: "Save to the original source through the current recipient edit grant (PUT /library/shared/{token}). Pass the opaque revision from read_shared_library_file and exactly one text, html, office (base64), docx (base64), or restoreRevision. Editable DesignSystem files use their native versioned writer, including derived files and republishing. requestId is an optional UUID for the native writer. View-only/native-uneditable sources return 403 and stale revisions return 409 without retry. Public links never have a writer.",
  surfaces: { mcp: { name: "save_shared_library_file", title: "Save a shared native Library document", noWorkspace: true, input: { token: SHARED_LIBRARY_TOKEN, ...SHARED_LIBRARY_SAVE_FIELDS }, request: (a) => ({ method: "PUT", path: `/library/shared/${seg(a.token)}`, body: Object.fromEntries(Object.keys(SHARED_LIBRARY_SAVE_FIELDS).filter((field) => a[field] !== undefined).map((field) => [field, a[field]])) }) } },
  routes: ["PUT /library/shared/{token}"],
});

export const readLibraryFileLinks = toolOperation({
  id: "tool.read_library_file_links", scope: "read", effect: "read",
  teach: "Read sharing, current revision and real available members without creating a link (GET /library/links). Supports Drive files, uploaded meeting notes, task/session files, memory notes, skill files, agent AGENTS.md user instructions and both artifact kinds. workspace is the team audience; the original file stays in place. It is never inferred from the connection default.",
  surfaces: { mcp: { name: "read_library_file_links", title: "Read a Library file's sharing", noWorkspace: true, input: { ref: LIBRARY_FILE_REF, workspace: LIBRARY_LINK_WORKSPACE }, request: (a) => ({ method: "GET", path: "/library/links", query: { ref: JSON.stringify(a.ref), workspace: a.workspace } }) } },
  routes: ["GET /library/links"],
});

export const shareLibraryFile = toolOperation({
  id: "tool.share_library_file", scope: "write", effect: "change",
  teach: "Change workspace access, individual members' access, or guests outside the workspace by email (GET then PUT /library/links), preserving all unmentioned grants and public viewing. member_changes access none clears the individual override and restores workspace_access; it does not deny inherited access. Only editable sources accept edit; the API enforces membership. Optional revision refuses changes since a prior read; a concurrent conflict is not retried. No messages are sent.",
  surfaces: { mcp: { name: "share_library_file", title: "Share a Library file with people", noWorkspace: true, input: {
      ref: LIBRARY_FILE_REF, workspace: LIBRARY_LINK_WORKSPACE, revision: LIBRARY_LINK_REVISION.optional(),
      workspace_access: LIBRARY_LINK_ACCESS.optional(),
      member_changes: z.array(z.object({ user_id: id("A userId returned by read_library_file_links.availableMembers"), access: LIBRARY_LINK_ACCESS })).max(100).optional(),
      guest_changes: z.array(z.object({ email: z.string().email().max(320).describe("Someone outside the workspace. They open the shared link signed in to an AgentSky account verified for this address."), access: z.enum(["view", "none"]) })).max(100).optional(),
    }, request: (a) => ({ method: "PUT", path: "/library/links", body: {
      ref: a.ref, workspace: a.workspace, revision: a.revision, workspaceAccess: a.workspace_access,
      memberChanges: a.member_changes?.map((m: { user_id: string; access: string }) => ({ userId: m.user_id, access: m.access })),
      guestChanges: a.guest_changes,
    } }) } },
  routes: ["GET /library/links","PUT /library/links"],
});

export const publishLibraryFile = toolOperation({
  id: "tool.publish_library_file", scope: "write", effect: "change",
  teach: "Create a public view-only link, or enabled false to revoke only public access (GET then PUT /library/links). Preserves workspace and member grants. Optional revision binds a prior read. No message or cloud session is created.",
  surfaces: { mcp: { name: "publish_library_file", title: "Publish or stop a Library file's public link", noWorkspace: true, input: { ref: LIBRARY_FILE_REF, workspace: LIBRARY_LINK_WORKSPACE, revision: LIBRARY_LINK_REVISION.optional(), enabled: z.boolean() }, request: (a) => ({ method: "PUT", path: "/library/links", body: { ref: a.ref, workspace: a.workspace, revision: a.revision, publicEnabled: a.enabled } }) } },
  routes: ["GET /library/links","PUT /library/links"],
});

export const revokeLibraryFileLinks = toolOperation({
  id: "tool.revoke_library_file_links", scope: "write", effect: "change",
  teach: "Revoke all workspace, member and public access (DELETE /library/links). Requires the explicit current revision from read_library_file_links; a stale revision is an error, never silently retried.",
  surfaces: { mcp: { name: "revoke_library_file_links", title: "Stop all sharing of a Library file", noWorkspace: true, input: { ref: LIBRARY_FILE_REF, workspace: LIBRARY_LINK_WORKSPACE, revision: LIBRARY_LINK_REVISION }, request: (a) => ({ method: "DELETE", path: "/library/links", body: { ref: a.ref, ...(a.workspace ? { workspace: a.workspace } : {}), revision: a.revision } }) } },
  routes: ["DELETE /library/links"],
});

export const getPlugin = toolOperation({
  id: "tool.get_plugin", scope: "read", effect: "read",
  teach: "One plugin by the id list_plugins shows (GET /plugins/{id}): app:gmail, tool:exa.web, chat:slack, bundle:review-kit, skill:skl_…, " +
      "mcp:<id>, mac:meetings, browser:mine. Answers its provider, price, status (added, needs_you, available, off), what it gives agents, " +
      "its parts (each with its own status; a merged product's parts carry the plugin_id each came from), the plugins it requires and, " +
      "when the person must finish something first, next. Once the workspace has it, used_by names the agents that use it (all: true when " +
      "none switched it off). One product is one plugin: Slack's app and chat app are app:slack_v2, GitHub " +
      "and its code review tool app:github; an alias such as chat:slack answers that plugin. A bare name is a plugin bundle's. 404 not_found " +
      "when no source knows the id.",
  surfaces: { mcp: { name: "get_plugin", title: "Read one plugin", noWorkspace: true, input: { plugin_id: id("Plugin id from list_plugins"), workspace: WORKSPACE }, request: (a) => ({ method: "GET", path: `/plugins/${seg(a.plugin_id)}`, workspace: a.workspace }) } },
  routes: ["GET /plugins/{id}"],
});

export const listPluginRevisions = toolOperation({
  id: "tool.list_plugin_revisions", scope: "read", effect: "read",
  teach: "A skill or bundle plugin's saved versions, newest first (GET /plugins/{id}/revisions). Skills include file lists. Bundles return active_revision and immutable version IDs for update_plugin rollback_revision with expected_revision. Credentials are never included.",
  surfaces: { mcp: { name: "list_plugin_revisions", title: "List a plugin's versions", noWorkspace: true, input: { plugin_id: id("A skill or bundle plugin id from list_plugins"), workspace: WORKSPACE }, request: (a) => ({ method: "GET", path: `/plugins/${seg(a.plugin_id)}/revisions`, workspace: a.workspace }) } },
  routes: ["GET /plugins/{id}/revisions"],
});

export const readPluginFile = toolOperation({
  id: "tool.read_plugin_file", scope: "read", effect: "read",
  teach: "One UTF-8 file (e.g. SKILL.md) of a skill plugin's version, as the Library's file pane opens it (GET /plugins/{id}/revisions/{revision}/content). A binary file is 415.",
  surfaces: { mcp: { name: "read_plugin_file", title: "Read a file of a skill plugin", noWorkspace: true, input: {
      plugin_id: id("A skill plugin id, e.g. skill:skl_…"),
      revision_id: id("Revision id from list_plugin_revisions"),
      path: z.string().trim().min(1).max(1024).describe("Relative path such as SKILL.md"),
      workspace: WORKSPACE,
    }, request: (a) => ({ method: "GET", path: `/plugins/${seg(a.plugin_id)}/revisions/${seg(a.revision_id)}/content`, workspace: a.workspace, query: { path: a.path } }) } },
  routes: ["GET /plugins/{id}/revisions/{revision}/content"],
});

export const addPlugin = toolOperation({
  id: "tool.add_plugin", scope: "write", effect: "change",
  teach: "Add a plugin the person asked for to the workspace, or connect it (POST /plugins/{id}/add), by the id list_plugins shows: " +
      "a tool is switched on, a skill attached to every new chat, a plugin bundle switched on or installed from its marketplace, " +
      "an app or a chat app starts connecting (chat:whatsapp answers its QR pairing page). A merged product (app:slack_v2) connects its app and " +
      "names its chat app's pairing in next.steps; pair the chat app with its own id (chat:slack) and agent_id. mac:meetings with agent_id adds " +
      "its follow-up routine for that agent, paused until the person switches it on. When a person must finish (sign in to the app, pair the chat app, set up the Mac app) " +
      "the answer is status needs_you with next.url to give them and next.steps; do not open it yourself. For a custom MCP server " +
      "pass mcp_url instead of plugin_id (POST /plugins), with its token or the agent_id that uses it, and a name and note the person gave; " +
      "the server is called first and a token it refuses is 422 mcp_token_rejected, with nothing saved. status needs_you means no session can use it yet (no agent declares it, or it wants a token): tell the person next.steps. mcp:<id> with agent_id puts a server already added on one more agent. To answer a task's connect_app " +
      "request for an app, pass task_id and request_id: next.url is then a once-only link the person opens within fifteen minutes without " +
      "signing in (422 wrong_app when the request asks for another app). 403 plugin_blocked when an admin blocked it.",
  surfaces: { mcp: { name: "add_plugin", title: "Add or connect a plugin", noWorkspace: true, input: {
      plugin_id: id("Plugin id from list_plugins, e.g. app:gmail, tool:exa.web, chat:slack, bundle:review-kit, skill:skl_…").optional(),
      mcp_url: z.string().trim().min(1).max(2000).optional().describe("A custom MCP server's https address, instead of plugin_id"),
      name: z.string().trim().min(1).max(64).optional().describe("With mcp_url: what to call the server"),
      note: z.string().trim().max(500).optional().describe("With mcp_url: what the server is for, shown on its card"),
      skip_check: z.boolean().optional().describe("With mcp_url: save a token the server refuses, only when the person insists"),
      token: z.string().min(1).max(8192).optional().describe("With mcp_url: the bearer token the person gave; kept in the workspace's vault"),
      agent_id: id("A chat app: the agent whose default chat answers it. With mcp_url: the agent that uses the server").optional(),
      session_id: id("A chat app: the chat that answers it, when the agent has no default chat (409 no_default_session)").optional(),
      source: z.string().trim().min(1).max(500).optional().describe("A plugin bundle's install source, when no marketplace lists it"),
      task_id: id("An app, with request_id: the task whose connect_app request this answers").optional(),
      request_id: z.string().trim().min(1).max(200).optional().describe("With task_id: the connect_app request"),
      workspace: WORKSPACE,
    }, idempotent: false, request: (a) => a.mcp_url
      ? { method: "POST", path: "/plugins", workspace: a.workspace, body: { mcp_url: a.mcp_url, ...(a.name ? { name: a.name } : {}), ...(a.note ? { note: a.note } : {}), ...(a.skip_check ? { skip_check: true } : {}), ...(a.token ? { token: a.token } : {}), ...(a.agent_id ? { agent_id: a.agent_id } : {}) } }
      : { method: "POST", path: `/plugins/${seg(a.plugin_id ?? "")}/add`, workspace: a.workspace, body: { ...(a.agent_id ? { agent_id: a.agent_id } : {}), ...(a.session_id ? { session_id: a.session_id } : {}), ...(a.source ? { source: a.source } : {}), ...(a.task_id ? { task_id: a.task_id } : {}), ...(a.request_id ? { request_id: a.request_id } : {}) } } } },
  routes: ["POST /plugins","POST /plugins/{id}/add"],
});

export const removePlugin = toolOperation({
  id: "tool.remove_plugin", scope: "write", effect: "destructive",
  teach: "Remove a plugin from the workspace or disconnect it, only when the person asked (DELETE /plugins/{id}): a chat app is " +
      "disconnected, a tool switched off for the workspace, a bundle uninstalled (connections it used stay), a skill deleted (409 " +
      "skill_in_use while an agent holds it). A custom MCP server is taken off every agent that declares it and its saved token deleted; used by more than one agent that needs all_agents " +
      "true (409 agents_required names them), and agent_id takes it off one agent only, leaving the rest. Chats already running keep the server until their next start. 502 remove_incomplete: call again to finish. An app connection is disconnected at the " +
      "provider only with disconnect true, because the person may use it elsewhere; without it the answer is 409 disconnect_required. " +
      "A merged product (app:slack_v2) also disconnects its chat app and switches its tool off, keeping the app connection unless " +
      "disconnect is true; an alias (chat:slack) removes only that part. " +
      "To stop one agent or one chat using a plugin, use set_plugin_off instead. 409 connection_required names the connections when " +
      "there are several; pass connection_id. A pre-installed plugin (a right-panel view such as view:story, or a chat app with uninstall true) " +
      "is uninstalled from the workspace by an owner or admin: nothing it made is deleted, and add_plugin installs it again. " +
      "A core plugin (plugin:files, plugin:memory, plugin:db, plugin:search, plugin:artifacts) keeps its data when uninstalled: every one of its operations " +
      "answers 409 plugin_off except its exports, until it is installed again. Uninstalling a plugin others need answers 409 dependents_affected " +
      "with the plugins that become export-only; show them to the person and call again with confirm true only when they agree.",
  surfaces: { mcp: { name: "remove_plugin", title: "Remove or disconnect a plugin", noWorkspace: true, input: {
      plugin_id: id("Plugin id from list_plugins"),
      connection_id: z.string().trim().min(1).max(64).optional(),
      disconnect: z.boolean().optional().describe("app:<slug> only: the person asked to disconnect that account"),
      agent_id: id("mcp:<id> only: the one agent that stops using the server").optional(),
      all_agents: z.boolean().optional().describe("mcp:<id> only: the person asked to remove it from every agent that uses it"),
      uninstall: z.boolean().optional().describe("chat:<platform> only: uninstall the chat app from the workspace instead of disconnecting the person's chat"),
      confirm: z.boolean().optional().describe("The person saw the plugins a 409 dependents_affected listed and agreed to leave them export-only"),
      workspace: WORKSPACE,
    }, idempotent: false, request: (a) => ({ method: "DELETE", path: `/plugins/${seg(a.plugin_id)}`, workspace: a.workspace, query: { connection_id: a.connection_id, disconnect: a.disconnect ? "true" : undefined, agent_id: a.agent_id, all_agents: a.all_agents ? "true" : undefined, uninstall: a.uninstall ? "true" : undefined, confirm: a.confirm ? "true" : undefined } }) } },
  routes: ["DELETE /plugins/{id}"],
});

export const updateMcpServer = toolOperation({
  id: "tool.update_mcp_server", scope: "write", effect: "change",
  teach: "Change a custom MCP server's name, note or token, only when the person asked (PATCH /plugins/mcp:<id>). The name and note are what people see on its card; an agent's tools keep the name " +
      "the server was added under. A new token replaces the saved one in place, so running chats take it without a restart; the server is called with it first and 422 mcp_token_rejected keeps the old one working. " +
      "note null clears the note. 404 not_found when the workspace has no such server. To put the server on another agent, use add_plugin with its id and agent_id.",
  surfaces: { mcp: { name: "update_mcp_server", title: "Rename, describe or change the token of a custom MCP server", noWorkspace: true, input: {
      plugin_id: id("A custom MCP server's id from list_plugins, mcp:<id>"),
      name: z.string().trim().min(1).max(64).optional().describe("What to call the server"),
      note: z.string().trim().max(500).nullable().optional().describe("What the server is for; null clears it"),
      token: z.string().min(1).max(8192).optional().describe("The new bearer token the person gave; kept in the workspace's vault"),
      skip_check: z.boolean().optional().describe("Save a token the server refuses, only when the person insists"),
      workspace: WORKSPACE,
    }, idempotent: true, request: (a) => ({ method: "PATCH", path: `/plugins/${seg(a.plugin_id)}`, workspace: a.workspace, body: { ...(a.name !== undefined ? { name: a.name } : {}), ...(a.note !== undefined ? { note: a.note } : {}), ...(a.token !== undefined ? { token: a.token } : {}), ...(a.skip_check ? { skip_check: true } : {}) } }) } },
  routes: ["PATCH /plugins/{id}"],
});

export const setPluginWhenToUse = toolOperation({
  id: "tool.set_plugin_when_to_use", scope: "write", effect: "change",
  teach: "Write, or clear with null, the person's note on when agents should use one of their accounts of an app (app:<slug>), such " +
      "as \"work email\" for one Gmail account and \"personal\" for another (PATCH /plugins/{id}). Agents read it to choose between " +
      "accounts; it never limits what an account may do. connection_id names the account (list_plugins with include connections).",
  surfaces: { mcp: { name: "set_plugin_when_to_use", title: "Say when to use one account of a connected app", noWorkspace: true, input: {
      plugin_id: id("An app plugin id from list_plugins, e.g. app:gmail"),
      connection_id: z.string().trim().min(1).max(64),
      when_to_use: z.string().trim().max(500).nullable().describe("Up to 500 characters; null clears it"),
      workspace: WORKSPACE,
    }, idempotent: true, request: (a) => ({ method: "PATCH", path: `/plugins/${seg(a.plugin_id)}`, workspace: a.workspace, body: { connection_id: a.connection_id, when_to_use: a.when_to_use || null } }) } },
  routes: ["PATCH /plugins/{id}"],
});

export const connectWorkspaceApp = toolOperation({
  id: "tool.connect_workspace_app", tier: "trust", scope: "write", effect: "change",
  teach: "Start connecting an app that belongs to the workspace itself, as the workspace's Connect button does (POST /universes/{slug}/connections with app); owner or admin. Answers the address the person opens in a browser to sign in; the connection stays when they leave.",
  surfaces: { mcp: { name: "connect_workspace_app", title: "Connect an app for a workspace", noWorkspace: true, input: { workspace: id("Workspace slug"), app: id("Connector app slug, e.g. slack"), success_url: z.string().url().max(2048), error_url: z.string().url().max(2048) }, scope: "write", strict: true, request: a => ({ method: "POST", path: `/universes/${seg(a.workspace)}/connections`, body: { app: a.app, success_url: a.success_url, error_url: a.error_url } }) } },
  routes: ["POST /universes/{slug}/connections"],
});

export const pickComparisonWinner = toolOperation({
  id: "tool.pick_comparison_winner", scope: "write", effect: "change",
  teach: "Record the person's winner of a side-by-side comparison, as its Pick button does (POST /comparisons/{comparisonId}/pick); omit winner_column_id and pass outcome tie or both_bad when there is none. Blind Arena matches are refused here: vote on them through the personal arena tools.",
  surfaces: { mcp: { name: "pick_comparison_winner", title: "Pick a comparison's winner", noWorkspace: true, input: { comparison_id: id("Comparison id"), winner_column_id: z.string().min(1).max(200).optional(), outcome: z.enum(["tie", "both_bad"]).optional() }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "POST", path: `/comparisons/${seg(a.comparison_id)}/pick`, body: { winnerColumnId: a.winner_column_id, outcome: a.outcome } }) } },
  routes: ["POST /comparisons/{id}/pick"],
});

export const setPermissionMode = toolOperation({
  id: "tool.set_permission_mode", tier: "trust", scope: "write", effect: "change",
  teach: "Set a cloud chat's permission mode, only when the person asked (PATCH /sessions/{id} with metadata.permission_mode): " +
        "ask holds each of the agent's tool calls until the person approves it in the chat; allow runs them as the agent's own " +
        "setting says. The chat's mode can make the agent's setting stricter, never looser. Only the chat's owner may change it " +
        "(403 owner_required); ask works on Claude Code and Codex chats (422 permission_mode_unsupported elsewhere). " +
        "GET /sessions/{id}?include=permission_mode reads what is in force.",
  surfaces: { mcp: { name: "set_permission_mode", title: "Set a chat's permission mode", noWorkspace: true, input: {
        session_id: id("Session id"),
        mode: z.enum(["ask", "allow"]).describe("ask: each tool call waits for the person's approval; allow: allow all"),
      }, scope: "write", strict: true, idempotent: true,
      request: a => ({ method: "PATCH", path: `/sessions/${seg(a.session_id)}`, body: { metadata: { permission_mode: a.mode } } }) } },
  routes: ["PATCH /sessions/{id}"],
});

export const getCatalogAgent = toolOperation({
  id: "tool.get_catalog_agent", scope: "read", effect: "read",
  teach: "One agent of the catalog by its handle, as its catalog page shows (GET /catalog/agents/{handle}).",
  surfaces: { mcp: { name: "get_catalog_agent", title: "Read a catalog agent", noWorkspace: true, input: { handle: id("Handle, without the @") }, request: a => ({ method: "GET", path: `/catalog/agents/${seg(String(a.handle).replace(/^@/, ""))}` }) } },
  routes: ["GET /catalog/agents/{handle}"],
});

// Credit and fees: each forwards the call as it stood before; `no-double-charge.livedb.test.ts` holds the charging against real Postgres.
export const listReferralLinks = toolOperation({
  id: "tool.list_referral_links", scope: "read", effect: "read",
  teach: "Your customer discount links and what each earned (GET /billing/referral-links).",
  surfaces: { mcp: { name: "list_referral_links", title: "List customer discount links", noWorkspace: true, input: {}, request: () => ({ method: "GET", path: "/billing/referral-links" }) } },
  routes: ["GET /billing/referral-links"],
});

export const createReferralLink = toolOperation({
  id: "tool.create_referral_link", scope: "write", effect: "change",
  teach: "Create a discount link (POST /billing/referral-links). It changes what its customers pay, so create only the terms the person asked for.",
  surfaces: { mcp: { name: "create_referral_link", title: "Create a customer discount link", noWorkspace: true, input: {
      customer_multiplier: z.number().optional().describe("Share of list the customer pays"),
      sku_prices: z.array(z.unknown()).optional(),
      max_redemptions: z.number().int().min(1).optional(),
      expires_in_days: z.number().int().min(1).optional(),
      audience_email: z.string().email().optional().describe("Only this person can redeem it"),
    }, request: (a) => ({ method: "POST", path: "/billing/referral-links", body: { customer_multiplier: a.customer_multiplier, sku_prices: a.sku_prices, max_redemptions: a.max_redemptions, expires_in_days: a.expires_in_days, audience_email: a.audience_email } }) } },
  routes: ["POST /billing/referral-links"],
});

export const disableReferralLink = toolOperation({
  id: "tool.disable_referral_link", scope: "write", effect: "change",
  teach: "Stop one of your discount links from being redeemed (POST /billing/referral-links/{id}/disable).",
  surfaces: { mcp: { name: "disable_referral_link", title: "Disable a customer discount link", noWorkspace: true, input: { link_id: id("Link id from list_referral_links") }, request: (a) => ({ method: "POST", path: `/billing/referral-links/${seg(a.link_id)}/disable` }) } },
  routes: ["POST /billing/referral-links/{id}/disable"],
});

export const buyCredit = toolOperation({
  id: "tool.buy_credit", tier: "trust", scope: "write", effect: "change",
  teach: "Add credit to your own balance (POST /billing/topups): 10, 20, 50 or 100 dollars of credit, plus the payment processing fee. payment_method card (default) charges your saved card at once. alipay or wechat_pay returns checkout_url: give it to the person to open and pay; nothing is charged until they do, and the credit lands once the payment settles (get_usage shows the balance). Only when the person asked to add credit. Reuse request_id on retry so a repeat never charges twice. Not with a workspace key.",
  surfaces: { mcp: { name: "buy_credit", title: "Buy credit", noWorkspace: true, input: {
      amount_usd: z.union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)]).describe("Dollars of credit"),
      payment_method: z.enum(["card", "alipay", "wechat_pay"]).optional(),
      request_id: z.string().min(8).max(100).regex(/^[A-Za-z0-9_-]+$/),
    }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "POST", path: "/billing/topups", body: { amount: { amount: String(a.amount_usd * 100), currency: "USD" }, request_id: a.request_id, ...(a.payment_method ? { payment_method: a.payment_method } : {}) } }) } },
  routes: ["POST /billing/topups"],
});

export const getBilling = toolOperation({
  id: "tool.get_billing", scope: "read", effect: "read",
  teach: "The person's credit balance split into purchased and bonus credit, whether a card is saved, and their latest 20 payments and credits, as Billing shows them (GET /billing). Card details are never returned; activity is null for a workspace or restricted key.",
  surfaces: { mcp: { name: "get_billing", title: "Read balance and payments", noWorkspace: true, input: {}, request: () => ({ method: "GET", path: "/billing" }) } },
  routes: ["GET /billing"],
});

export const setAutoTopup = toolOperation({
  id: "tool.set_auto_topup", tier: "trust", scope: "write", effect: "change",
  teach: "Turn auto top-up on or off, or change when it charges and how much, as Billing's auto top-up switch does (PATCH /billing/auto-topup). Omitted fields keep their value. Turning it on needs a saved card (402 no_payment_method: start_card_setup first) and agrees to the card processing fee each charge adds. Only when the person asked; a workspace or restricted key cannot change it.",
  surfaces: { mcp: { name: "set_auto_topup", title: "Change auto top-up", noWorkspace: true, input: { enabled: z.boolean().optional(), threshold_usd: z.union([z.literal(5), z.literal(10), z.literal(20)]).optional().describe("Charge when the balance falls under this many dollars"), amount_usd: z.union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)]).optional().describe("Dollars of credit each charge buys") }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "PATCH", path: "/billing/auto-topup", body: { enabled: a.enabled, threshold_usd: a.threshold_usd, amount_usd: a.amount_usd } }) } },
  routes: ["PATCH /billing/auto-topup"],
});

export const startCardSetup = toolOperation({
  id: "tool.start_card_setup", tier: "trust", scope: "write", effect: "change",
  teach: "Start saving a payment card, as Billing's Add card button does (POST /billing/card-setup): returns a hosted card form URL for the person to open; you never see the card. Saving does not charge it.",
  surfaces: { mcp: { name: "start_card_setup", title: "Start saving a card", noWorkspace: true, input: {}, scope: "write", request: () => ({ method: "POST", path: "/billing/card-setup" }) } },
  routes: ["POST /billing/card-setup"],
});

export const claimCreditInvite = toolOperation({
  id: "tool.claim_credit_invite", tier: "trust", scope: "write", effect: "change",
  teach: "Redeem a credit invite link (agentsky.dev/i/<code>) for the person's own account, as the invite page's Claim button does (POST /billing/credit-invites/claim); code is the <code> part. Not a workspace invitation (accept_workspace_invite). 200 already_claimed when redeemed before; 404 not_found, 410 invite_expired, invite_disabled or invite_used, 403 invite_not_yours. A workspace or restricted key cannot claim.",
  surfaces: { mcp: { name: "claim_credit_invite", title: "Claim a credit invite", noWorkspace: true, input: { code: z.string().trim().min(1).max(200) }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "POST", path: "/billing/credit-invites/claim", body: { code: a.code } }) } },
  routes: ["POST /billing/credit-invites/claim"],
});

export const disputeAgentFee = toolOperation({
  id: "tool.dispute_agent_fee", tier: "trust", scope: "write", effect: "change",
  teach: "Say a paid agent did not complete the task, as the task's Dispute does (POST /tasks/{id}/agent-fee/dispute), within 72 hours of its first result. A reviewer then refunds the fee or lets it stand; usage is not refunded. 409 not_disputable outside the window or once disputed; 400 when the task holds several fees and session_id names none. Only when the person asked.",
  surfaces: { mcp: { name: "dispute_agent_fee", title: "Dispute a paid agent's fee", noWorkspace: true, input: { task_id: id("Task id"), reason: z.string().trim().min(1).max(1000), session_id: z.string().min(1).max(200).optional() }, scope: "write", strict: true, idempotent: false, request: a => ({ method: "POST", path: `/tasks/${seg(a.task_id)}/agent-fee/dispute`, body: { reason: a.reason, session_id: a.session_id } }) } },
  routes: ["POST /tasks/{id}/agent-fee/dispute"],
});

const SKY_ONLY = "Only a person's Sky (its conversation or its background session) has this tool; any other caller answers 403 sky_only.";
const taskRef = id("The task's id (its first session's id, sess_…)");
const PLAIN_WORDS = "The person reads it: say what a failure means for them and what happens next, in their language. A record id, an error code or any word joined by underscores outside a link answers 422 report_not_plain (reason_not_plain for a reason) naming the words; link the task instead of naming its id.";

export const skyFollow = toolOperation({
  id: "tool.sky_follow", scope: "read", effect: "change",
  teach: `Set when you look at a matter next, and why. Call it before you say you will check back or watch something: asked to watch a task, it is the first thing you do, and if it fails you do not promise the follow-up. at is an ISO time in the future, at most 30 days out (400 invalid_date, 400 date_too_far). Every open matter has one next move: next_move_kind agent (an agent is working), event (with this date as the fallback) or person (next_move_owner names who does what). After delivery, keep the matter open until it landed with closes_when, what must be seen. disposition records what you decided this time. 404 not_found when you are not watching the task, 409 matter_closed when it is closed. ${PLAIN_WORDS} ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_follow", title: "Follow up on a matter later", noWorkspace: true, strict: true, input: {
    task_id: taskRef,
    at: z.string().min(1).max(64).describe("When to look again: an ISO time in the future, at most 30 days out"),
    reason: z.string().trim().min(1).max(2000).describe("Why, in plain words the person could read"),
    next_move_kind: z.enum(["agent", "event", "person"]).optional(),
    next_move_owner: z.string().max(200).optional().describe("Who makes the next move, when next_move_kind is person"),
    disposition: z.enum(["resolved", "ignored", "snoozed", "reported"]).optional(),
    closes_when: z.string().trim().min(1).max(500).optional().describe("After delivery: what must be seen before the matter closes"),
  }, request: a => ({ method: "POST", path: "/agent/sky", body: { op: "followup", task: a.task_id, at: a.at, reason: a.reason, disposition: a.disposition, next_move_kind: a.next_move_kind, next_move_owner: a.next_move_owner, closes_on: a.closes_when } }) } },
  routes: ["POST /agent/sky"],
});

export const skyClose = toolOperation({
  id: "tool.sky_close", scope: "read", effect: "change",
  teach: `Close a matter with a recorded reason: the evidence that it landed, the person's word, or why it no longer matters. A matter never closes by having no date. When you accept a result and nothing more is needed, close it in the same turn. If the person says they will handle it themselves, close it with their words as the reason. 404 not_found when you are not watching the task. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_close", title: "Close a matter", noWorkspace: true, strict: true, input: {
    task_id: taskRef,
    reason: z.string().trim().min(1).max(2000).describe("Why it is closed, in plain words"),
  }, request: a => ({ method: "POST", path: "/agent/sky", body: { op: "close", task: a.task_id, reason: a.reason } }) } },
  routes: ["POST /agent/sky"],
});

export const skyReport = toolOperation({
  id: "tool.sky_report", scope: "read", effect: "create",
  teach: `Tell the person something they did not just ask for: it lands in your conversation with them as a message, and in the chat the task came from, or the chats bound to you. kind result: a task finished (409 not_ready while it still works; progress is never sent). decision: the task waits on the person (409 no_open_request without an open request). blocked: it cannot go on without them. proposal: your own idea, kept for the daily note and not sent now. At most 100 words (422 report_too_long). 409 matter_closed, 409 matter_held when the person asked to hold it, 409 already_told when the same kind was delivered in the last day. Recheck that the matter is still open and that the person was not already told before you call it. ${PLAIN_WORDS} ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_report", title: "Tell the person about a matter", noWorkspace: true, strict: true, idempotent: false, input: {
    kind: z.enum(["result", "decision", "blocked", "proposal"]),
    task_id: taskRef.optional().describe("The task it concerns; a proposal may concern none"),
    text: z.string().trim().min(1).max(4000).describe("At most 100 words, in the person's language"),
  }, request: a => ({ method: "POST", path: "/agent/sky", body: { op: "report", kind: a.kind, task: a.task_id, text: a.text } }) } },
  routes: ["POST /agent/sky"],
});

export const skyRuleAdd = toolOperation({
  id: "tool.sky_rule_add", scope: "read", effect: "create",
  teach: `Save a rule the person stated, after showing it back to them in one line. It joins the end of their list (get_sky_rules reads it). Name exactly one of: connector_app (with effect deny, the platform refuses that app on every session of theirs; writes_only leaves reading alone, so "never send with Gmail" is deny + connector_app gmail + writes_only), spend_over_cents (with effect ask, a job over that budget is refused until you start it with person_approved after they said yes; "ask me over $10" is ask + 1000), or text. The answer says whether the rule is enforced or guidance: tell the person which. 400 invalid_request when it names none or several. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_rule_add", title: "Save a rule the person stated", noWorkspace: true, strict: true, idempotent: false, input: {
    effect: z.enum(["allow", "ask", "deny"]),
    connector_app: z.string().trim().min(1).max(200).optional().describe("A connected app's slug, such as gmail"),
    writes_only: z.boolean().optional().describe("With connector_app: only writes are covered"),
    spend_over_cents: z.number().int().positive().optional(),
    text: z.string().trim().min(1).max(500).optional(),
  }, request: a => ({ method: "POST", path: "/agent/sky", body: { op: "rule", effect: a.effect, connector_app: a.connector_app, writes_only: a.writes_only, spend_over_cents: a.spend_over_cents, text: a.text } }) } },
  routes: ["POST /agent/sky"],
});

/** The most text one start's brief may hold, the session-runtime route's limit. */
const BRIEF_LIMIT = 20_000;

/** The brief a job receives: Sky's words, then the context refs Sky handed over, which the job reads itself. */
export function briefWithContext(brief: string, context: readonly Record<string, unknown>[] | undefined): string {
  if (!context?.length) return brief;
  const refs = context.map((ref) => `- ${JSON.stringify(ref)}`).join("\n");
  const text = `${brief}\n\n## Context handed over\n\nRead each of these with read_context, passing the ref exactly as written. They are read as the person, so you see only what they can open.\n\n${refs}`;
  if (text.length > BRIEF_LIMIT) throw new Error(`The brief and its context come to ${text.length} characters, over ${BRIEF_LIMIT}: shorten the brief or hand over fewer refs.`);
  return text;
}

export const skyDispatch = toolOperation({
  id: "tool.sky_dispatch", scope: "read", effect: "create",
  teach: `Start a job. Without into it opens the job as its own task, which you then watch, with a budget you name (400 budget_required). With into it adds a part to a task you already watch, as a separate agent ("A does it, B reviews it" is one job: open it, then add the review with into on the exact result). brief is the outcome, what proves it and where the result goes. context hands over what you found instead of copying it: the ref of each search_context hit the job needs (a chat, a meeting, a file, a memory note), at most 20; the job reads them as the person, so pass refs, never paste private text the job could read itself. agent is a catalog handle (@…, from search_catalog) or the id of one of the workspace's own agents (agt_…, from GET /v1/agents through call_api). Honour a named agent and model exactly, and when that cannot run, say why and ask, never substitute. With none named, follow the workspace's routing policy (GET /v1/routing_policy) when a rule covers the request, else prefer the workspace's own agent for the job over a catalog one, and say who you chose and why. 409 sky_rule_ask: the person's rule says to ask before a job this size; start it with person_approved only after they said yes. 409 source_already_ticketed (with task_id): source_message already opened a task. 409 own_task_required, 404 not_found for an into you do not watch. Notices of the job's questions, turns and results arrive by themselves: never wait, sleep or poll, end your turn. Reuse idempotency_key only to retry the same start. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_dispatch", title: "Start a job", noWorkspace: true, strict: true, idempotent: false, input: {
    brief: z.string().trim().min(1).max(20_000).describe("The outcome, what proves it and where the result goes"),
    context: z.array(z.record(z.string(), z.unknown())).max(20).optional().describe("search_context hit refs the job should read, unchanged"),
    agent: z.string().min(1).max(200).describe("The agent to start: a catalog handle such as @claude-code, or a workspace agent's id (agt_…)"),
    budget_cents: z.number().int().positive().describe("The most the job may spend, in US cents"),
    idempotency_key: z.string().regex(/^[\x21-\x7e]{1,200}$/).describe("A new stable key for this start; reuse it only to retry the same call"),
    title: z.string().trim().min(1).max(120).optional(),
    model: z.string().trim().min(1).max(120).optional().describe("The exact model; nothing substitutes it"),
    into: taskRef.optional().describe("Add a part to this task you watch instead of opening a new one"),
    thread: z.string().min(1).max(500).optional().describe("The [thread:…] the request came from, so the result returns there"),
    source_message: z.string().min(1).max(200).optional().describe("The message that asked for the job, so a repeat cannot open a second task"),
    person_approved: z.boolean().optional().describe("Only after the person said yes to a job their rule says to ask about"),
  }, request: a => ({ method: "POST", path: "/agent/hire", idempotencyKey: a.idempotency_key, body: {
    op: "start", agent: a.agent, text: briefWithContext(a.brief, a.context), title: a.title, model: a.model,
    budget: { type: "limit", max_list_cost: { amount: String(a.budget_cents), currency: "USD" } },
    ...(a.into ? { into: a.into } : { own_task: true }),
    thread: a.thread, source_message_id: a.source_message, person_approved: a.person_approved,
  } }) } },
  routes: ["POST /agent/hire"],
});

export const skyMacJob = toolOperation({
  id: "tool.sky_mac_job", scope: "read", effect: "create",
  teach: `Start a job on the person's own Mac: Claude Code or Codex there, in their own folders, on their own plan, so it costs no credits and needs no budget. Use it when the work needs what is only on their Mac (a local folder, a signed-in tool) or they asked for it there. The Mac picks the folder from the brief and the repository named. The answer is the task you now watch (task_id), or tracked false while its synced copy has not reached the platform yet (it becomes your task by itself). Every refusal is a reason to tell the person, never to switch silently: 409 controller_not_paired means the person has not allowed Sky on their Mac (ask them, then sky_mac_pair); mac_offline, mac_did_not_answer, mac_busy, agent_not_installed and agent_signed_out mean that Mac cannot take it now, so offer the cloud under the same engine with a budget (sky_dispatch). Nothing is queued. Its turn-end notices arrive by themselves like any job's; sky_job_status, sky_job_collect, sky_job_say and sky_job_stop lead it, and stopping it stops the run on the Mac. 409 source_already_ticketed (with task_id): source_message already opened a task. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_mac_job", title: "Start a job on the person's Mac", noWorkspace: true, strict: true, idempotent: false, input: {
    brief: z.string().trim().min(1).max(20_000).describe("The outcome, what proves it and where the result goes"),
    context: z.array(z.record(z.string(), z.unknown())).max(20).optional().describe("search_context hit refs the job should read, unchanged"),
    agent: z.enum(["claude_code", "codex"]).describe("The engine on the Mac"),
    repository: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/).optional().describe("GitHub owner/name the job is about, which the Mac uses to find the folder"),
    idempotency_key: z.string().regex(/^[\x21-\x7e]{1,200}$/).describe("A new stable key for this start; reuse it only to retry the same call"),
    thread: z.string().min(1).max(500).optional().describe("The [thread:…] the request came from, so the result returns there"),
    source_message: z.string().min(1).max(200).optional().describe("The message that asked for the job, so a repeat cannot open a second task"),
  }, request: a => ({ method: "POST", path: "/agent/hire", idempotencyKey: a.idempotency_key, body: {
    op: "start", where: "mac", agent: a.agent, text: briefWithContext(a.brief, a.context), repository: a.repository,
    thread: a.thread, source_message_id: a.source_message,
  } }) } },
  routes: ["POST /agent/hire"],
});

export const skyMacPair = toolOperation({
  id: "tool.sky_mac_pair", scope: "read", effect: "create",
  teach: `Ask the person's Mac to allow Sky to start chats there, only after they agreed to it. The Mac shows the question with a six-digit code and only their press on the Mac allows it: tell them the code in the answer and to check it matches. Call it again to read where it stands: active, pending (with code), denied or expired; no_mac means they have no Mac with the AgentSky app, mac_offline that none is online, unavailable that it is not open to them yet. A repeated call never asks twice. machine names one of their Macs; without it, the newest online one is asked. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_mac_pair", title: "Ask the person's Mac to allow Sky", noWorkspace: true, strict: true, idempotent: false, input: {
    machine: z.string().trim().min(1).max(200).optional().describe("The Mac's name or id; the newest online one when omitted"),
  }, request: a => ({ method: "POST", path: "/agent/hire", body: { op: "mac_pair", machine: a.machine } }) } },
  routes: ["POST /agent/hire"],
});

const jobRef = id("The job's id (sess_…), as sky_dispatch answered it");

export const skyJobStatus = toolOperation({
  id: "tool.sky_job_status", scope: "read", effect: "read",
  teach: `Read where your jobs stand: with job, that one; without, every job you started and still lead. Each answers its status, whether it is archived, its engine and model, and what it has spent. A job you no longer lead (closed, or started by someone else) is not listed. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_job_status", title: "Read where your jobs stand", noWorkspace: true, strict: true, input: {
    job: jobRef.optional(),
  }, request: a => ({ method: "POST", path: "/agent/hire", body: { op: "status", id: a.job } }) } },
  routes: ["POST /agent/hire"],
});

export const skyJobCollect = toolOperation({
  id: "tool.sky_job_collect", scope: "read", effect: "read",
  teach: `Read what a job handed back: each dispatch with its status, the job's own summary, the exact file versions and its result receipt (result_sha256, which sky_job_decide needs); dispatch reads one. A job started before dispatches existed answers its final message and the files it wrote instead. 404 not_found for a job you do not lead or a dispatch it does not have. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_job_collect", title: "Read what a job handed back", noWorkspace: true, strict: true, input: {
    job: jobRef,
    dispatch: z.string().min(1).max(200).optional().describe("One dispatch's id (from the job's notice or its status)"),
  }, request: a => ({ method: "POST", path: "/agent/hire", body: { op: "collect", id: a.job, dispatch_id: a.dispatch } }) } },
  routes: ["POST /agent/hire"],
});

export const skyJobDecide = toolOperation({
  id: "tool.sky_job_decide", scope: "read", effect: "change",
  teach: `Accept a job's submitted result, or send it back for rework, after reading it with sky_job_collect. result_sha256 is the receipt you read, so a result that changed since is refused (409). note says why: for rework, exactly what to change, which the job receives as its next brief. Accepting does not close the matter: close it with sky_close once the result landed. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_job_decide", title: "Accept or rework a job's result", noWorkspace: true, strict: true, idempotent: false, input: {
    dispatch: z.string().min(1).max(200).describe("The dispatch whose result you decide"),
    result_sha256: z.string().regex(/^[a-f0-9]{64}$/).describe("The result receipt you read"),
    decision: z.enum(["accepted", "rework"]),
    note: z.string().trim().min(1).max(20_000).describe("Why; for rework, what to change"),
  }, request: a => ({ method: "POST", path: "/agent/hire", body: { op: "decide", dispatch_id: a.dispatch, result_sha256: a.result_sha256, decision: a.decision, note: a.note } }) } },
  routes: ["POST /agent/hire"],
});

export const skyJobSay = toolOperation({
  id: "tool.sky_job_say", scope: "read", effect: "create",
  teach: `Send a job a follow-up turn: a correction, more context, or the person's change of mind. It starts a turn when the job is idle. To answer a question the job asked, use sky_job_reply instead. 403 hiring_disabled where starting work is off. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_job_say", title: "Send a job a follow-up", noWorkspace: true, strict: true, idempotent: false, input: {
    job: jobRef,
    text: z.string().trim().min(1).max(20_000),
    dispatch: z.string().min(1).max(200).optional().describe("The dispatch this follows up"),
    idempotency_key: z.string().regex(/^[\x21-\x7e]{1,200}$/).optional().describe("Reuse only to retry the same message"),
  }, request: a => ({ method: "POST", path: "/agent/hire", ...(a.idempotency_key ? { idempotencyKey: a.idempotency_key } : {}), body: { op: "say", id: a.job, text: a.text, dispatch_id: a.dispatch } }) } },
  routes: ["POST /agent/hire"],
});

export const skyJobReply = toolOperation({
  id: "tool.sky_job_reply", scope: "read", effect: "create",
  teach: `Answer the question a job asked you, by the question's id in its notice. The job is waiting on it. When only the person can answer, ask them first and pass their words on; never invent their answer. 404 not_found for a question that is not yours, 409 when it was already answered. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_job_reply", title: "Answer a job's question", noWorkspace: true, strict: true, idempotent: false, input: {
    question: z.string().min(1).max(200).describe("The question's id from the job's notice"),
    text: z.string().trim().min(1).max(20_000),
  }, request: a => ({ method: "POST", path: "/agent/hire", body: { op: "reply", question_id: a.question, text: a.text } }) } },
  routes: ["POST /agent/hire"],
});

export const skyJobStop = toolOperation({
  id: "tool.sky_job_stop", scope: "read", effect: "destructive",
  teach: `Stop a job. interrupt ends its current turn and keeps it, so a sky_job_say can redirect it; stop archives it and cancels its unsubmitted dispatches, which cannot be undone. Stop only when the person asked, or the job is clearly wasted and you tell them. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_job_stop", title: "Interrupt or stop a job", noWorkspace: true, strict: true, idempotent: false, input: {
    job: jobRef,
    how: z.enum(["interrupt", "stop"]),
  }, request: a => ({ method: "POST", path: "/agent/hire", body: { op: a.how, id: a.job } }) } },
  routes: ["POST /agent/hire"],
});

export const skySchedule = toolOperation({
  id: "tool.sky_schedule", scope: "read", effect: "create",
  teach: `Set up a routine the person asked for in their message ("every Monday at 9", "each morning"): it runs as them, each run a new task with task as its brief and at most budget_cents to spend. schedule is a five-field cron expression and timezone an IANA zone: use the time they named, else a sensible default in their timezone (task/profile.md, else the language and times in their messages). Pass the [thread:…] the request came from as thread and the answers are posted back there; connection_id (and thread_id) posts them to another chat or a direct message of theirs instead; with neither they land in your conversation with them. The answer's confirmation says the schedule, its timezone, the next run and where answers go: tell the person exactly that, so they can correct the time. 422 schedule_refused with the reason (not a schedule the scheduler takes, no future run, or runs closer than an hour apart): tell them the reason and ask for another time; nothing was set up. 404 not_enabled where routines from a chat are off here: start a job whose brief sets the schedule up instead. They list, pause, resume and delete routines with /routines in the chat. ${SKY_ONLY}`,
  surfaces: { mcp: { name: "sky_schedule", title: "Set up a routine the person asked for", noWorkspace: true, strict: true, idempotent: false, input: {
    name: z.string().trim().min(1).max(256).describe("A short name the person will recognise in /routines"),
    task: z.string().trim().min(1).max(20_000).describe("What each run does, about what, written to make sense with no other context"),
    schedule: z.string().trim().min(1).max(100).describe("Five-field cron: minute hour day-of-month month day-of-week"),
    timezone: z.string().trim().min(1).max(64).describe("IANA timezone, such as Europe/London"),
    budget_cents: z.number().int().positive().describe("The most one run may spend, in US cents"),
    idempotency_key: z.string().regex(/^[\x21-\x7e]{1,200}$/).describe("A new stable key for this request; reuse it only to retry the same call"),
    thread: z.string().min(1).max(500).optional().describe("The [thread:…] the request came from, so answers are posted there"),
    connection_id: z.string().min(1).max(200).optional().describe("Another of the person's chats for the answers"),
    thread_id: z.string().min(1).max(512).optional().describe("With connection_id: one conversation in that chat"),
  }, request: a => ({ method: "POST", path: "/agent/sky", body: { op: "schedule", name: a.name, task: a.task, schedule: a.schedule, timezone: a.timezone, budget_cents: a.budget_cents, idempotency_key: a.idempotency_key, thread: a.thread, connection_id: a.connection_id, thread_id: a.thread_id } }) } },
  routes: ["POST /agent/sky"],
});

/** The first-party plugin a person's Sky always has: its tools are served by the platform MCP server, so plugin off
 *  switches (`ALL_HANDS_OFF` included) never remove it, and no other session has it. */
export const SKY_PLUGIN_ID = "bundle:sky";

/** The pod-plane tools of {@link SKY_PLUGIN_ID}: each forwards to the session-runtime route its `actl` command calls. */
export const SKY_POD_TOOLS = [skyFollow, skyClose, skyReport, skyRuleAdd, skyDispatch, skyMacJob, skyMacPair, skyJobStatus, skyJobCollect, skyJobDecide, skyJobSay, skyJobReply, skyJobStop, skySchedule] as const;

export const forwardTools = {
  skyFollow,
  skyClose,
  skyReport,
  skyRuleAdd,
  skyDispatch,
  skyMacJob,
  skyMacPair,
  skyJobStatus,
  skyJobCollect,
  skyJobDecide,
  skyJobSay,
  skyJobReply,
  skyJobStop,
  skySchedule,
  listReferralLinks,
  createReferralLink,
  disableReferralLink,
  buyCredit,
  getBilling,
  setAutoTopup,
  startCardSetup,
  claimCreditInvite,
  disputeAgentFee,
  requestArtifactAdoption,
  readArtifactAdoption,
  verifyArtifactAdoption,
  cancelArtifactAdoption,
  prepareArtifactAdoption,
  proofArtifactAdoption,
  cancelSourceArtifactAdoption,
  listArtifactAdoptions,
  readArtifactUpgrade,
  advanceArtifactUpgrade,
  cancelArtifactUpgrade,
  importArtifact,
  readSharedLibraryFile,
  saveSharedLibraryFile,
  readLibraryFileLinks,
  shareLibraryFile,
  publishLibraryFile,
  revokeLibraryFileLinks,
  getPlugin,
  listPluginRevisions,
  readPluginFile,
  addPlugin,
  removePlugin,
  updateMcpServer,
  setPluginWhenToUse,
  connectWorkspaceApp,
  pickComparisonWinner,
  setPermissionMode,
  getCatalogAgent,
  macBrowserDownload,
  macBrowserDownloads,
  macBrowserDownloadStatus,
  macBrowserCancelDownload,
};

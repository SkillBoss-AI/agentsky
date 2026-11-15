// MCP tools of the artifact lifecycle (adoption, activation, content, policy, reclamation). They forward to routes that
// authenticate the request themselves, so each route stays recorded in `artifacts.ts` or the agent-use host; the table holds the tool's definition.
import { z } from "zod";
import { toolOperation, type ToolRequest } from "./define";
import { fromSpec, mcpOf, type ForwardSpec } from "./forward-tools";

const seg = encodeURIComponent;
const id = z.string().min(1).max(200);
const request = z.string().min(16).max(120);
const uuid = z.string().uuid();
const positive = z.number().int().positive().safe();
const owner = "Requires the actual owner's unrestricted write bearer or the exact first-party consumer client. Select one existing legacy file explicitly; no automatic bulk adoption or independent taskless creation. Resume the exact request after an uncertain response. Imported history is a one-way boundary: finish forwarding and activation, never restore the old writer.";
const workspace = z.object({ slug: z.string().min(1), created_at: z.string().datetime({ offset: true }) }).strict();
const alias = z.object({ id: id.optional().describe("Existing alias id on this resource only; omit for a new server-generated id. Unknown supplied ids conflict."), workspace: workspace.nullable().describe("One alias per source workspace slug, including null; a move colliding with another alias returns 409."), workspace_access: z.enum(["none", "view", "edit"]), members: z.array(z.object({ user_id: id, access: z.enum(["view", "edit"]) }).strict()).max(200), revision: z.number().int().nonnegative().optional() }).strict();
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("share"), enabled: z.boolean(), public_version: positive.nullable().optional(), from_public_version: positive.nullable().optional(), revoke_all: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal("place"), workspace: workspace.nullable() }).strict(),
  z.object({ kind: z.literal("alias"), alias, expected_alias_revision: z.number().int().nonnegative(), public_enabled: z.boolean().optional(), rotate_shared_token: z.literal(true).optional(), unify_public: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal("retire") }).strict(),
]);

function activationSpec(op: "read" | "prepare" | "import" | "revisions" | "activate" | "cancel"): ForwardSpec { return {
    title: `${op} legacy artifact activation`,
    description: `${owner} ${op === "prepare" ? "Fence the verified source snapshot before importing all retained raw bytes and public pins." : op === "import" ? "Import at most one retained raw revision per call with hash checks; repeat this same request while preparing/more=true until imported. No reader is enabled yet." : op === "activate" ? "Enable canonical content and discussion only after exact source forwarding is confirmed." : op === "cancel" ? "Cancel only before import; imported requests must complete through forward/activate." : "Read exact activation status or imported history; this does not activate a writer."}`,
    input: { target_id: id, ...(["read", "revisions"].includes(op) ? {} : { request_id: request }), ...(op === "revisions" ? { after: z.number().int().nonnegative().safe().optional() } : {}) },
    readOnly: op === "read" || op === "revisions", scope: "write" as const, strictInput: true, idempotent: true,
    request: a => ({ method: op === "read" || op === "revisions" ? "GET" as const : "POST" as const, path: `/artifacts/adoptions/${seg(a.target_id)}/activation${op === "read" || op === "prepare" ? "" : `/${op}`}`, ...(op === "revisions" ? { query: { after: a.after } } : op === "read" ? {} : { body: { request_id: a.request_id } }) }),
  }; }
function sourceActivationSpec(op: "prepare" | "proof" | "history" | "forward" | "cancel"): ForwardSpec { return {
    title: `${op} source artifact activation`, description: `${owner} This source operation binds the exact target/request under the existing writer fence; history is bounded and preserves every retained version. Source forwarding cannot be undone.`,
    input: { source_id: id, target_id: id, request_id: request, ...(op === "history" ? { after: z.number().int().nonnegative().safe().optional() } : {}) }, readOnly: op === "proof" || op === "history", scope: "write" as const, strictInput: true, idempotent: true,
    request: a => { const selector = { target_id: a.target_id, request_id: a.request_id }; return { method: op === "proof" || op === "history" ? "GET" as const : "POST" as const, path: `/consumer/artifact-activations/${seg(a.source_id)}${op === "prepare" || op === "proof" ? "" : `/${op}`}`, ...(op === "proof" || op === "history" ? { query: { ...selector, ...(op === "history" ? { after: a.after } : {}) } } : { body: selector }) }; },
  }; }
function sourceContentSpec(op: "reserve" | "claim" | "settle" | "close"): ForwardSpec { return { title: `${op} source file admission`, description: `Operate the original capacity owner's ${op} step for one exact canonical content request. The source reads the same caller's purpose-bound canonical facts; caller-supplied owner, byte or policy facts are refused. Claimed capacity never expires merely because local bytes or a response are absent.`, input: { source_id: id, target_id: id, request_id: uuid }, readOnly: false, strictInput: true, idempotent: true, request: a => ({ method: "POST" as const, path: `/consumer/artifact-content/${seg(a.source_id)}/${op}`, body: { target_id: a.target_id, request_id: a.request_id } }) }; }

export const originalSourceArtifactActivation = toolOperation({
  id: "tool.original_source_artifact_activation", scope: "write", effect: "read",
  teach: "Read the exact retained raw source revision during owner activation. Requires the unrestricted owner write bearer and exact source/target/request/version. MCP reports binary metadata; use sky artifact activation source-original --out or REST for complete bytes. This never expands source or discussion authority.",
  surfaces: { mcp: { name: "original_source_artifact_activation", title: "Read retained source original metadata", noWorkspace: true, input: { source_id: id, target_id: id, request_id: request, version: positive }, scope: "write", strict: true, request: a => ({ method: "GET", path: `/consumer/artifact-activations/${seg(a.source_id)}/revisions/${a.version}`, query: { target_id: a.target_id, request_id: a.request_id } }) } },
  routes: ["GET /consumer/artifact-activations/{source_id}/revisions/{version}"],
});

export const readArtifactReclamation = toolOperation({
  id: "tool.read_artifact_reclamation", scope: "write", effect: "read",
  teach: "Read one exact UUID reclamation receipt after owner retirement. Requires the actual retired owner's current unrestricted write bearer, including this read. Reports durable pending/generation/source-admission progress; missing responses never imply released capacity.",
  surfaces: { mcp: { name: "read_artifact_reclamation", title: "Read retired file reclamation", noWorkspace: true, input: { artifact_id: id, request_id: uuid }, scope: "write", strict: true, request: a => ({ method: "GET", path: `/artifacts/${seg(a.artifact_id)}/reclamation`, query: { request_id: a.request_id } }) } },
  routes: ["GET /artifacts/{id}/reclamation"],
});

export const reclaimArtifact = toolOperation({
  id: "tool.reclaim_artifact", scope: "write", effect: "destructive",
  teach: "After explicit owner retirement, reclaim the exact file's retained bytes with one stable UUID. Closes pending work, deletes and checks actual canonical objects, then releases the existing source admissions. Failed/unknown deletion keeps capacity charged. Resume this same request; this never revives the retired file.",
  surfaces: { mcp: { name: "reclaim_artifact", title: "Reclaim a retired file's stored bytes", noWorkspace: true, input: { artifact_id: id, request_id: uuid }, scope: "write", strict: true, idempotent: true, request: a => ({ method: "POST", path: `/artifacts/${seg(a.artifact_id)}/reclamation`, body: { request_id: a.request_id } }) } },
  routes: ["POST /artifacts/{id}/reclamation"],
});

export const readArtifactResource = toolOperation({
  id: "tool.read_artifact_resource", scope: "read", effect: "read",
  teach: "Read a real task artifact with its unchanged task wire shape, an explicitly adopted owner file with origin=consumer_adopted, or a private generated meeting note with origin=execution, task_id=null, run_id, can_edit=false and independent can_discuss/can_manage. Read current/history/files through the same authority; generated body edits and public sharing are unavailable. Pending/inactive resources stay invisible; original public links do not grant this private metadata.",
  surfaces: { mcp: { name: "read_artifact_resource", title: "Read artifact identity and history", noWorkspace: true, input: { artifact_id: id }, strict: true, request: a => ({ method: "GET", path: `/artifacts/${seg(a.artifact_id)}` }) } },
  routes: ["GET /artifacts/{id}"],
});

export const readArtifactOriginal = toolOperation({
  id: "tool.read_artifact_original", scope: "read", effect: "read",
  teach: "Read the exact retained original-file endpoint under current private read authority. MCP reports binary metadata only; use sky artifact original --out or the REST API for full bytes. version defaults to canonical current.",
  surfaces: { mcp: { name: "read_artifact_original", title: "Read adopted file raw download metadata", noWorkspace: true, input: { artifact_id: id, version: positive.optional() }, strict: true, request: a => ({ method: "GET", path: `/artifacts/${seg(a.artifact_id)}/original`, query: { version: a.version } }) } },
  routes: ["GET /artifacts/{id}/original"],
});

export const readArtifactActivation = toolOperation({ id: "tool.read_artifact_activation", ...fromSpec(activationSpec("read")), surfaces: { mcp: { name: "read_artifact_activation", ...mcpOf(activationSpec("read")) } }, routes: ["GET /artifacts/adoptions/{target_id}/activation"] });

export const prepareArtifactActivation = toolOperation({ id: "tool.prepare_artifact_activation", ...fromSpec(activationSpec("prepare")), surfaces: { mcp: { name: "prepare_artifact_activation", ...mcpOf(activationSpec("prepare")) } }, routes: ["POST /artifacts/adoptions/{target_id}/activation"] });

export const importArtifactActivation = toolOperation({ id: "tool.import_artifact_activation", ...fromSpec(activationSpec("import")), surfaces: { mcp: { name: "import_artifact_activation", ...mcpOf(activationSpec("import")) } }, routes: ["POST /artifacts/adoptions/{target_id}/activation/import"] });

export const revisionsArtifactActivation = toolOperation({ id: "tool.revisions_artifact_activation", ...fromSpec(activationSpec("revisions")), surfaces: { mcp: { name: "revisions_artifact_activation", ...mcpOf(activationSpec("revisions")) } }, routes: ["GET /artifacts/adoptions/{target_id}/activation/revisions"] });

export const activateArtifactActivation = toolOperation({ id: "tool.activate_artifact_activation", ...fromSpec(activationSpec("activate")), surfaces: { mcp: { name: "activate_artifact_activation", ...mcpOf(activationSpec("activate")) } }, routes: ["POST /artifacts/adoptions/{target_id}/activation/activate"] });

export const cancelArtifactActivation = toolOperation({ id: "tool.cancel_artifact_activation", ...fromSpec(activationSpec("cancel")), surfaces: { mcp: { name: "cancel_artifact_activation", ...mcpOf(activationSpec("cancel")) } }, routes: ["POST /artifacts/adoptions/{target_id}/activation/cancel"] });

export const prepareSourceArtifactActivation = toolOperation({ id: "tool.prepare_source_artifact_activation", ...fromSpec(sourceActivationSpec("prepare")), surfaces: { mcp: { name: "prepare_source_artifact_activation", ...mcpOf(sourceActivationSpec("prepare")) } }, routes: ["POST /consumer/artifact-activations/{source_id}"] });

export const proofSourceArtifactActivation = toolOperation({ id: "tool.proof_source_artifact_activation", ...fromSpec(sourceActivationSpec("proof")), surfaces: { mcp: { name: "proof_source_artifact_activation", ...mcpOf(sourceActivationSpec("proof")) } }, routes: ["GET /consumer/artifact-activations/{source_id}"] });

export const historySourceArtifactActivation = toolOperation({ id: "tool.history_source_artifact_activation", ...fromSpec(sourceActivationSpec("history")), surfaces: { mcp: { name: "history_source_artifact_activation", ...mcpOf(sourceActivationSpec("history")) } }, routes: ["GET /consumer/artifact-activations/{source_id}/history"] });

export const forwardSourceArtifactActivation = toolOperation({ id: "tool.forward_source_artifact_activation", ...fromSpec(sourceActivationSpec("forward")), surfaces: { mcp: { name: "forward_source_artifact_activation", ...mcpOf(sourceActivationSpec("forward")) } }, routes: ["POST /consumer/artifact-activations/{source_id}/forward"] });

export const cancelSourceArtifactActivation = toolOperation({ id: "tool.cancel_source_artifact_activation", ...fromSpec(sourceActivationSpec("cancel")), surfaces: { mcp: { name: "cancel_source_artifact_activation", ...mcpOf(sourceActivationSpec("cancel")) } }, routes: ["POST /consumer/artifact-activations/{source_id}/cancel"] });

export const prepareArtifactContent = toolOperation({
  id: "tool.prepare_artifact_content", scope: "write", effect: "change",
  teach: "Prepare immutable content facts (POST /artifacts/{id}/mutations). Use a UUID request_id and the exact current base_version. Capacity belongs to the original source owner; actual editor identity remains the caller. This does not publish bytes. No silent rebase or retry with a new identity after an uncertain response.",
  surfaces: { mcp: { name: "prepare_artifact_content", title: "Prepare an adopted file revision", noWorkspace: true, input: { artifact_id: id, request_id: uuid, base_version: z.number().int().min(0).max(2147483646), raw_sha256: z.string().regex(/^[a-f0-9]{64}$/), raw_size_bytes: z.number().int().min(0).max(15 * 1024 * 1024), media_type: z.string().min(1).max(200), site: z.boolean(), restored_from: positive.nullable() }, strict: true, idempotent: true, request: a => { const { artifact_id, ...body } = a; return { method: "POST", path: `/artifacts/${seg(artifact_id)}/mutations`, body }; } } },
  routes: ["POST /artifacts/{id}/mutations"],
});

export const readArtifactContentRequest = toolOperation({
  id: "tool.read_artifact_content_request", scope: "read", effect: "read",
  teach: "Read purpose-bound status for the exact UUID content request. operation=status reads state; reserve/claim/settle/close are eligible operation proofs for the source admission owner, not authority to bypass its checks. Lost commit or settlement responses recover the same version and capacity identity.",
  surfaces: { mcp: { name: "read_artifact_content_request", title: "Read an exact file revision request", noWorkspace: true, input: { artifact_id: id, request_id: uuid, operation: z.enum(["status", "reserve", "claim", "settle", "close"]).optional() }, strict: true, request: a => ({ method: "GET", path: `/artifacts/${seg(a.artifact_id)}/mutations/${seg(a.request_id)}`, query: { operation: a.operation } }) } },
  routes: ["GET /artifacts/{id}/mutations/{request_id}"],
});

export const commitArtifactContent = toolOperation({
  id: "tool.commit_artifact_content", scope: "write", effect: "change",
  teach: "Commit exact canonical base64 raw bytes to a prepared UUID request (PUT /artifacts/{id}/mutations/{requestId}). Hash/size, live edit policy, source claim and current base are checked. Reuse the request and bytes on retry; stale base is 409. This is the single content writer after adoption.",
  surfaces: { mcp: { name: "commit_artifact_content", title: "Commit an adopted file revision", noWorkspace: true, input: { artifact_id: id, request_id: uuid, content_base64: z.string().max(20 * 1024 * 1024) }, strict: true, idempotent: true, request: a => ({ method: "PUT", path: `/artifacts/${seg(a.artifact_id)}/mutations/${seg(a.request_id)}`, body: { content_base64: a.content_base64 } }) } },
  routes: ["PUT /artifacts/{id}/mutations/{request_id}"],
});

export const closeArtifactContentRequest = toolOperation({
  id: "tool.close_artifact_content_request", scope: "write", effect: "change",
  teach: "Close an exact UUID content request. Capacity is released only after canonical commit is impossible and actual stored generations are reclaimed; unknown transport or deletion retains the charge. A committed version is not cancelled. Recover this same request if the response is uncertain.",
  surfaces: { mcp: { name: "close_artifact_content_request", title: "Close an uncommitted file revision request", noWorkspace: true, input: { artifact_id: id, request_id: uuid }, strict: true, idempotent: true, request: a => ({ method: "DELETE", path: `/artifacts/${seg(a.artifact_id)}/mutations/${seg(a.request_id)}` }) } },
  routes: ["DELETE /artifacts/{id}/mutations/{request_id}"],
});

export const reserveSourceArtifactContent = toolOperation({ id: "tool.reserve_source_artifact_content", ...fromSpec(sourceContentSpec("reserve")), surfaces: { mcp: { name: "reserve_source_artifact_content", ...mcpOf(sourceContentSpec("reserve")) } }, routes: ["POST /consumer/artifact-content/{source_id}/reserve"] });

export const claimSourceArtifactContent = toolOperation({ id: "tool.claim_source_artifact_content", ...fromSpec(sourceContentSpec("claim")), surfaces: { mcp: { name: "claim_source_artifact_content", ...mcpOf(sourceContentSpec("claim")) } }, routes: ["POST /consumer/artifact-content/{source_id}/claim"] });

export const settleSourceArtifactContent = toolOperation({ id: "tool.settle_source_artifact_content", ...fromSpec(sourceContentSpec("settle")), surfaces: { mcp: { name: "settle_source_artifact_content", ...mcpOf(sourceContentSpec("settle")) } }, routes: ["POST /consumer/artifact-content/{source_id}/settle"] });

export const closeSourceArtifactContent = toolOperation({ id: "tool.close_source_artifact_content", ...fromSpec(sourceContentSpec("close")), surfaces: { mcp: { name: "close_source_artifact_content", ...mcpOf(sourceContentSpec("close")) } }, routes: ["POST /consumer/artifact-content/{source_id}/close"] });

export const readArtifactPolicy = toolOperation({
  id: "tool.read_artifact_policy", scope: "read", effect: "read",
  teach: "Read current owner-only policy and content/policy bases. Private execution-generated notes use this existing owner; public sharing and generated body edits remain unavailable. Omit alias_id for full owner inspection; alias_id narrows inspection to that exact managed alias under its real credential ceiling, exposing no other placement, grants or raw tokens. Private content readers cannot inspect policy; public links never grant discussion.",
  surfaces: { mcp: { name: "read_artifact_policy", title: "Read adopted file owner policy", noWorkspace: true, input: { artifact_id: id, alias_id: id.optional() }, strict: true, request: a => ({ method: "GET", path: `/artifacts/${seg(a.artifact_id)}/policy`, query: { alias_id: a.alias_id } }) } },
  routes: ["GET /artifacts/{id}/policy"],
});

export const changeArtifactPolicy = toolOperation({
  id: "tool.change_artifact_policy", scope: "write", effect: "change",
  teach: "Apply one owner-only policy change (execution-generated notes remain private and cannot enable public sharing) using a stable UUID, current base_policy_version and base_version. Exact workspace incarnation and independent alias grants/revisions remain enforced. Fresh URL tokens and new alias ids are server-generated: omit id for creation; a supplied id must already belong to this resource. Raw public_token/shared_token inputs are not accepted; unknown fields return 400. Existing token slots are retained by default, and enable/rotation asks the canonical server to mint fresh URLs. One alias per source workspace slug/null; unknown ids, unknown unification and move collisions are 409. Updating the same alias id is valid. A public pin is preserved unless explicitly changed with from_public_version CAS; revoke-first prevents later writes. Alias changes with unify_public not true return only the selected alias policy/tokens (null placement/public_version are a narrow view, not a global mutation); never overwrite the full-resource mirror from that receipt. Global/unify_public=true requires full management and returns a full receipt. Retry only this identical request; re-read conflicts.",
  surfaces: { mcp: { name: "change_artifact_policy", title: "Change adopted file owner policy", noWorkspace: true, input: { artifact_id: id, request_id: uuid, base_policy_version: positive, base_version: positive, change }, strict: true, idempotent: true, request: a => { const { artifact_id, ...body } = a; return { method: "POST", path: `/artifacts/${seg(artifact_id)}/policy`, body }; } } },
  routes: ["POST /artifacts/{id}/policy"],
});

export const lifecycleTools = {
  originalSourceArtifactActivation,
  readArtifactReclamation,
  reclaimArtifact,
  readArtifactResource,
  readArtifactOriginal,
  readArtifactActivation,
  prepareArtifactActivation,
  importArtifactActivation,
  revisionsArtifactActivation,
  activateArtifactActivation,
  cancelArtifactActivation,
  prepareSourceArtifactActivation,
  proofSourceArtifactActivation,
  historySourceArtifactActivation,
  forwardSourceArtifactActivation,
  cancelSourceArtifactActivation,
  prepareArtifactContent,
  readArtifactContentRequest,
  commitArtifactContent,
  closeArtifactContentRequest,
  reserveSourceArtifactContent,
  claimSourceArtifactContent,
  settleSourceArtifactContent,
  closeSourceArtifactContent,
  readArtifactPolicy,
  changeArtifactPolicy,
};

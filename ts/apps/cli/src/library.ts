// The person's artifact Library on agentsky.dev (/v1/library/artifacts):
// the files and sites their agents saved or they uploaded. Served by
// ast-agent-use under the same /v1 namespace, so the standard api() call
// reaches it. Distinct from `sky artifact`, a task's artifacts on the platform.
import { readFileSync } from "node:fs";
import type { Command } from "commander";
import { z } from "zod";
import { api, apiBytes, apiForm, apiRaw, ApiError, writeResponseFile } from "./api.js";
import { readData } from "./api-command.js";

export type LibraryArtifact = {
  id: string;
  name: string;
  currentVersion: number;
  mediaType?: string;
  shared?: boolean;
  threadId?: string | null;
  updatedAt?: string;
};

const artifactPath = (id: string) => `/library/artifacts/${encodeURIComponent(id)}`;
const savedVersion = z.number().int().positive().max(2147483646);
const artifactResponse = z.object({
  id: z.string().min(1).optional(), artifactId: z.string().min(1).optional(), name: z.string().min(1),
  currentVersion: savedVersion.optional(), version: savedVersion.optional(),
}).passthrough();

/** List/upload use id/currentVersion; the original artifact reader uses artifactId/version. */
function libraryArtifact(value: unknown): LibraryArtifact {
  const parsed = artifactResponse.safeParse(value);
  if (!parsed.success) throw new Error("Invalid Library artifact response.");
  const row = parsed.data;
  const id = row.id ?? row.artifactId;
  const currentVersion = row.currentVersion ?? row.version;
  if (!id || currentVersion === undefined || row.id !== undefined && row.artifactId !== undefined && row.id !== row.artifactId
    || row.currentVersion !== undefined && row.version !== undefined && row.currentVersion !== row.version) {
    throw new Error("Invalid Library artifact response.");
  }
  return { ...row, id, currentVersion };
}

export async function listLibrary(query: { q?: string; cursor?: string } = {}): Promise<{ artifacts: LibraryArtifact[]; nextCursor?: string | null }> {
  const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])));
  const qs = params.size ? `?${params}` : "";
  const page = await api<{ artifacts: unknown[]; nextCursor?: string | null }>("GET", `/library/artifacts${qs}`);
  if (!Array.isArray(page.artifacts)) throw new Error("Invalid Library artifact response.");
  return { ...page, artifacts: page.artifacts.map(libraryArtifact) };
}

export async function uploadToLibrary(file: { bytes: Uint8Array; name: string; mediaType: string }, requestId: string, workspace?: string, sessionId?: string): Promise<{ artifact: LibraryArtifact }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.bytes)], { type: file.mediaType }), file.name);
  form.append("requestId", requestId);
  if (workspace) form.append("workspace", workspace);
  if (sessionId) form.append("sessionId", sessionId);
  const uploaded = await apiForm<{ artifact: unknown }>("POST", "/library/artifacts", form);
  return { ...uploaded, artifact: libraryArtifact(uploaded.artifact) };
}

export async function getLibraryArtifact(id: string): Promise<LibraryArtifact & { versions?: Array<{ version: number; createdAt: string; mediaType: string; sizeBytes: number }> }> {
  const artifact = libraryArtifact(await api("GET", artifactPath(id)));
  if (artifact.id !== id) throw new Error("Invalid Library artifact response.");
  return artifact;
}

export async function deleteLibraryArtifact(id: string, revision: number): Promise<{ deleted: boolean }> {
  return api("DELETE", artifactPath(id), { revision: savedVersion.parse(revision) });
}

/** Turns the public link on or off; the current version is read first, as the share dialog does. */
export async function shareLibraryArtifact(id: string, enabled: boolean): Promise<{ enabled: boolean; url?: string | null }> {
  const { currentVersion } = await getLibraryArtifact(id);
  return api("PATCH", `${artifactPath(id)}/share`, { enabled, revision: currentVersion });
}

export async function placeLibraryArtifact(id: string, workspace: string | null): Promise<unknown> {
  return api("PATCH", `${artifactPath(id)}/workspace`, { workspace });
}

export async function downloadLibraryArtifact(id: string, version?: number): Promise<{ bytes: Uint8Array; mediaType: string }> {
  return apiBytes("GET", `${artifactPath(id)}/download${version ? `?version=${version}` : ""}`);
}

export function renderLibraryArtifact(artifact: LibraryArtifact): string {
  const version = artifact.currentVersion ? `v${artifact.currentVersion}` : "";
  return `${artifact.id}  ${artifact.name}  ${version}${artifact.shared ? "  shared" : ""}`;
}

/** The same source identities accepted by GET/PUT/DELETE /v1/library/links. */
export const libraryFileRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent_prompt"), agentId: z.string().min(1).max(200).regex(/^[a-zA-Z0-9_-]+$/) }).strict(),
  z.object({ kind: z.literal("file"), fileId: z.string().min(1), sessionId: z.string().min(1).optional() }).strict(),
  z.object({ kind: z.literal("task_file"), taskId: z.string().min(1), path: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("memory_note"), storeId: z.string().min(1), memoryId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("skill_file"), skillId: z.string().min(1), path: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("artifact"), artifactId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("platform_artifact"), artifactId: z.string().min(1), path: z.string().min(1).optional() }).strict(),
]);
const linkAccessSchema = z.enum(["none", "view", "edit"]);
const linkMemberSchema = z.object({ userId: z.string().min(1), access: z.enum(["view", "edit"]) });
const linkRevisionSchema = z.number().int().nonnegative();
export const libraryLinksSchema = z.object({
  link: z.object({
    id: z.string().nullable(), ref: libraryFileRefSchema, workspace: z.string().nullable(), revision: linkRevisionSchema,
    editable: z.boolean(), workspaceAccess: linkAccessSchema, members: z.array(linkMemberSchema), publicEnabled: z.boolean(),
    sharedUrl: z.string().nullable(), publicUrl: z.string().nullable(),
  }),
  availableMembers: z.array(z.object({ userId: z.string(), name: z.string().nullable(), email: z.string().nullable() })),
});
export type LibraryFileRef = z.infer<typeof libraryFileRefSchema>;
export type LibraryLinks = z.infer<typeof libraryLinksSchema>;
export type LibraryMemberChange = { userId: string; access: "none" | "view" | "edit" };

export function parseLibraryFileRef(value: string): LibraryFileRef {
  return libraryFileRefSchema.parse(JSON.parse(value));
}

/** Reading is side-effect free; workspace names this link's team audience; the original file stays in place. */
export async function getLibraryLinks(ref: LibraryFileRef, workspace?: string): Promise<LibraryLinks> {
  const params = new URLSearchParams({ ref: JSON.stringify(libraryFileRefSchema.parse(ref)), ...(workspace ? { workspace } : {}) });
  const result = libraryLinksSchema.parse(await api("GET", `/library/links?${params}`));
  if (JSON.stringify(result.link.ref) !== JSON.stringify(libraryFileRefSchema.parse(ref)) || (workspace !== undefined && result.link.workspace !== workspace)) throw new Error("The API returned sharing for a different source. No access was changed.");
  return result;
}

/** Read then merge only requested changes. A concurrent writer's 409 is never retried with a new revision. */
export async function updateLibraryLinks(ref: LibraryFileRef, change: {
  workspace?: string; revision?: number; workspaceAccess?: "none" | "view" | "edit";
  memberChanges?: LibraryMemberChange[]; publicEnabled?: boolean;
}): Promise<LibraryLinks> {
  const current = await getLibraryLinks(ref, change.workspace);
  if (change.revision !== undefined && linkRevisionSchema.parse(change.revision) !== current.link.revision) throw new Error("Sharing changed since that revision. Read the current links and retry.");
  const members = new Map(current.link.members.map((member) => [member.userId, member]));
  for (const member of change.memberChanges ?? []) {
    const userId = z.string().min(1).parse(member.userId);
    const access = linkAccessSchema.parse(member.access);
    if (access === "none") members.delete(userId); else members.set(userId, { userId, access });
  }
  return libraryLinksSchema.parse(await api("PUT", "/library/links", {
    ref, workspace: current.link.workspace, revision: current.link.revision,
    workspaceAccess: change.workspaceAccess === undefined ? current.link.workspaceAccess : linkAccessSchema.parse(change.workspaceAccess),
    members: [...members.values()], publicEnabled: change.publicEnabled === undefined ? current.link.publicEnabled : z.boolean().parse(change.publicEnabled),
  }));
}

/** Revocation always names the revision the caller reviewed. */
export async function revokeLibraryLinks(ref: LibraryFileRef, revision: number, workspace?: string): Promise<LibraryLinks> {
  return libraryLinksSchema.parse(await api("DELETE", "/library/links", {
    ref: libraryFileRefSchema.parse(ref), revision: linkRevisionSchema.parse(revision), ...(workspace ? { workspace } : {}),
  }));
}

const sharedLibraryToken = z.string().length(43).regex(/^[A-Za-z0-9_-]{43}$/, "use the 43-character token from the Library shared or public URL");
const sharedLibrarySource = z.object({
  name: z.string(), format: z.enum(["file", "site"]), mediaType: z.string(), revision: z.string(), editable: z.boolean(),
  url: z.string(), maxBytes: z.number(), history: z.array(z.record(z.string(), z.unknown())),
}).passthrough();
const sharedLibrarySaved = z.object({ url: z.string(), revision: z.string().min(1), publishedAt: z.string().datetime({ offset: true }), text: z.string().nullable().optional(), historyRevision: z.string().optional() });
export const sharedLibrarySaveSchema = z.object({
  revision: z.string().min(1), text: z.string().optional(), html: z.string().optional(), office: z.string().optional(), docx: z.string().optional(),
  restoreRevision: z.string().min(1).optional(), requestId: z.string().uuid().optional(),
}).strict().refine((body) => [body.text, body.html, body.office, body.docx, body.restoreRevision].filter((field) => field !== undefined).length === 1, "provide exactly one of text, html, office, docx or restoreRevision");
export type SharedLibrarySave = z.infer<typeof sharedLibrarySaveSchema>;

/** Read the native document snapshot, or stream original bytes through the existing file writer. */
export async function readSharedLibraryFile(token: string, options: { public?: boolean; output?: string } = {}) {
  const path = `/library/${options.public ? "public" : "shared"}/${sharedLibraryToken.parse(token)}`;
  if (!options.output) return sharedLibrarySource.parse(await api("GET", path, undefined, { auth: options.public !== true }));
  const response = await apiRaw("GET", `${path}?raw=1`, { auth: options.public !== true });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? "http_error", body?.error?.message ?? `Download failed (${response.status}).`);
  }
  return { output: options.output, bytes: await writeResponseFile(response, options.output) };
}

/** Only shared recipient URLs have a writer; permissions and source CAS stay with the original API owner. */
export async function saveSharedLibraryFile(token: string, body: SharedLibrarySave) {
  return sharedLibrarySaved.parse(await api("PUT", `/library/shared/${sharedLibraryToken.parse(token)}`, sharedLibrarySaveSchema.parse(body)));
}

/** Register under the existing Library group; errors reach the CLI's normal parseAsync handler. */
export function registerLibraryLinkCommands(library: Command): void {
  // Arbitrary Library file links; legacy artifact share/unshare above retain their existing URLs.
  const libraryLinks = library.command("links").description("share or publish any Library file; --workspace selects the sharing audience without moving the file");
  libraryLinks.command("read").description("read a shared native document snapshot; --public reads a public view-only link")
    .requiredOption("--token <token>", "43-character token from a Library shared or public URL")
    .option("--public", "use the public reader without sending your API key")
    .option("--output <file>", "stream the original bytes to this file instead of printing the JSON snapshot")
    .action(async (opts: { token: string; public?: boolean; output?: string }) => { console.log(JSON.stringify(await readSharedLibraryFile(opts.token, opts), null, 2)); });
  libraryLinks.command("save").description("save through a live recipient edit grant; --revision is the opaque source revision from links read")
    .requiredOption("--token <token>", "43-character token from the authenticated shared URL (public URLs have no writer)")
    .requiredOption("--revision <revision>", "native source revision from links read; stale revisions fail without retry")
    .option("--file <path>", "UTF-8 text file to save")
    .option("--data <json>", "instead of --file, JSON/ @file / - containing exactly one text/html/office/docx/restoreRevision and optional requestId")
    .action(async (opts: { token: string; revision: string; file?: string; data?: string }) => {
      if ((opts.file !== undefined) === (opts.data !== undefined)) throw new Error("Choose exactly one of --file or --data.");
      const body = opts.file !== undefined ? { text: new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(opts.file)) } : JSON.parse(readData(opts.data)!);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("--data must be a JSON object with one native save field.");
      if ("revision" in body && body.revision !== opts.revision) throw new Error("--data revision must match --revision.");
      console.log(JSON.stringify(await saveSharedLibraryFile(opts.token, sharedLibrarySaveSchema.parse({ ...body, revision: opts.revision })), null, 2));
    });
  const linkRefOption = (command: Command) => command
    .requiredOption("--ref <json>", 'file reference JSON, e.g. {"kind":"file","fileId":"file_…"}')
    .option("--workspace <slug>", "the team audience for this link (omit for private/public-only sharing)");
  type LibraryLinkOptions = { ref: string; workspace?: string; revision?: string; workspaceAccess?: string; member?: string[]; removeMember?: string[]; disable?: boolean };
  const linkRevision = (value: string | undefined) => value === undefined ? undefined : linkRevisionSchema.parse(Number(z.string().regex(/^\d+$/, "revision must be a nonnegative integer").parse(value)));
  const printLibraryLinks = (value: LibraryLinks) => console.log(JSON.stringify(value, null, 2));
  linkRefOption(libraryLinks.command("show").description("read sharing, real workspace members and the current revision without creating a link"))
    .action(async (opts: LibraryLinkOptions) => printLibraryLinks(await getLibraryLinks(parseLibraryFileRef(opts.ref), opts.workspace)));
  linkRefOption(libraryLinks.command("share").description("change workspace or specific members' access while preserving every unmentioned grant"))
    .option("--workspace-access <access>", "none, view or edit (edit requires an editable source)")
    .option("--member <user:access>", "grant a member view or edit; repeat to update several members", (value: string, previous: string[]) => [...previous, value], [])
    .option("--remove-member <user>", "clear a member override; workspace access still applies", (value: string, previous: string[]) => [...previous, value], [])
    .option("--revision <n>", "refuse if sharing changed since this reviewed revision")
    .action(async (opts: LibraryLinkOptions) => {
      if (opts.workspaceAccess === undefined && !opts.member?.length && !opts.removeMember?.length) throw new Error("Choose --workspace-access, --member or --remove-member; links show reads without changing access.");
      const memberChanges: LibraryMemberChange[] = (opts.member ?? []).map((value) => {
        const colon = value.lastIndexOf(":");
        if (colon < 1) throw new Error("--member must be a user id followed by :view or :edit");
        return { userId: value.slice(0, colon), access: z.enum(["view", "edit"]).parse(value.slice(colon + 1)) };
      });
      memberChanges.push(...(opts.removeMember ?? []).map((userId) => ({ userId, access: "none" as const })));
      printLibraryLinks(await updateLibraryLinks(parseLibraryFileRef(opts.ref), {
        workspace: opts.workspace, revision: linkRevision(opts.revision), memberChanges,
        workspaceAccess: opts.workspaceAccess === undefined ? undefined : z.enum(["none", "view", "edit"]).parse(opts.workspaceAccess),
      }));
    });
  linkRefOption(libraryLinks.command("publish").description("create a public view-only link; --disable revokes only public access and keeps other grants"))
    .option("--disable", "turn off public viewing")
    .option("--revision <n>", "refuse if sharing changed since this reviewed revision")
    .action(async (opts: LibraryLinkOptions) => printLibraryLinks(await updateLibraryLinks(parseLibraryFileRef(opts.ref), { workspace: opts.workspace, revision: linkRevision(opts.revision), publicEnabled: !opts.disable })));
  linkRefOption(libraryLinks.command("revoke").description("revoke sharing at a reviewed revision; fixed workspace keys affect only their selected audience"))
    .requiredOption("--revision <n>", "current revision from links show; stale revisions fail without retry")
    .action(async (opts: LibraryLinkOptions) => printLibraryLinks(await revokeLibraryLinks(parseLibraryFileRef(opts.ref), linkRevision(opts.revision)!, opts.workspace)));
}

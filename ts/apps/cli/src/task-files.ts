// A task's file space (shared by every session of the task) and the
// artifacts published from it. A task is addressed by its root session id.
import { api, apiBytes, apiForm } from "./api.js";

export type TaskFile = { path: string; size_bytes: number; sha256: string; updated_at: string; updated_by_session: string | null };

export type Artifact = {
  id: string;
  task_id: string;
  name: string;
  version: number;
  entry: string;
  files: { path: string; sha256: string; size_bytes: number }[];
  share_url: string | null;
  updated_at: string;
};

/** A file path as URL segments: each segment encoded, the slashes kept. */
export function encodePath(path: string): string {
  return path.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
}

const filesPath = (task: string) => `/tasks/${encodeURIComponent(task)}/files`;

export async function listTaskFiles(task: string): Promise<TaskFile[]> {
  return (await api<{ files: TaskFile[] }>("GET", filesPath(task))).files;
}

export async function readTaskFile(task: string, path: string): Promise<Uint8Array> {
  return (await apiBytes("GET", `${filesPath(task)}/${encodePath(path)}`)).bytes;
}

export async function writeTaskFile(
  task: string,
  path: string,
  bytes: Uint8Array,
  mediaType: string,
): Promise<{ file: TaskFile; conflict?: boolean }> {
  return (await apiBytes("PUT", `${filesPath(task)}/${encodePath(path)}`, { bytes, mediaType })).json() as {
    file: TaskFile;
    conflict?: boolean;
  };
}

export async function deleteTaskFile(task: string, path: string): Promise<void> {
  await api("DELETE", `${filesPath(task)}/${encodePath(path)}`);
}

export async function listArtifacts(task?: string): Promise<Artifact[]> {
  const query = task ? `?task_id=${encodeURIComponent(task)}` : "";
  return (await api<{ artifacts: Artifact[] }>("GET", `/artifacts${query}`)).artifacts;
}

export type PublishOptions = { name: string; path: string[]; entry?: string; baseVersion?: number; requestId?: string };

export function publishBody(task: string, options: PublishOptions): Record<string, unknown> {
  return {
    task_id: task,
    name: options.name,
    paths: options.path,
    ...(options.entry ? { entry: options.entry } : {}),
    ...(options.baseVersion !== undefined ? { base_version: options.baseVersion } : {}),
    ...(options.requestId ? { request_id: options.requestId } : {}),
  };
}

export async function publishArtifact(task: string, options: PublishOptions): Promise<Artifact> {
  return (await api<{ artifact: Artifact }>("POST", "/artifacts", publishBody(task, options))).artifact;
}

export async function readArtifactFile(id: string, path: string, version?: number): Promise<Uint8Array> {
  return (await apiBytes("GET", `/artifacts/${encodeURIComponent(id)}/files/${encodePath(path)}${version === undefined ? "" : `?version=${version}`}`)).bytes;
}

/** Save one file of an artifact as its next version, from bytes or from an earlier version. */
export async function saveArtifactFile(id: string, path: string, input: { baseVersion: number; bytes?: Uint8Array; restoreVersion?: number; requestId?: string }): Promise<Artifact> {
  const query = new URLSearchParams({ base_version: String(input.baseVersion), ...(input.restoreVersion ? { restore_version: String(input.restoreVersion) } : {}), ...(input.requestId ? { request_id: input.requestId } : {}) });
  const sent = await apiBytes("PUT", `/artifacts/${encodeURIComponent(id)}/files/${encodePath(path)}?${query}`, { bytes: input.bytes ?? new Uint8Array(), mediaType: "application/octet-stream" });
  return ((await sent.json()) as { artifact: Artifact }).artifact;
}

/** Bring in a file or a public page as a new artifact. */
export async function importArtifact(input: ({ file: { name: string; bytes: Uint8Array } } | { url: string }) & { name?: string; taskId?: string; requestId?: string }): Promise<Artifact> {
  const fields = { ...(input.name ? { name: input.name } : {}), ...(input.taskId ? { task_id: input.taskId } : {}), ...(input.requestId ? { request_id: input.requestId } : {}) };
  if ("url" in input) return (await api<{ artifact: Artifact }>("POST", "/artifacts/imports", { url: input.url, ...fields })).artifact;
  const form = new FormData();
  form.set("file", new File([new Uint8Array(input.file.bytes)], input.file.name));
  for (const [field, value] of Object.entries(fields)) form.set(field, value);
  return (await apiForm<{ artifact: Artifact }>("POST", "/artifacts/imports", form)).artifact;
}

/** An artifact in one of its formats; no format is every file as a zip. */
export async function exportArtifact(id: string, options: { format?: string; version?: number } = {}): Promise<Uint8Array> {
  const query = new URLSearchParams({ ...(options.format ? { format: options.format } : {}), ...(options.version ? { version: String(options.version) } : {}) }).toString();
  return (await apiBytes("GET", `/artifacts/${encodeURIComponent(id)}/export${query ? `?${query}` : ""}`)).bytes;
}

/** Make a Markdown, Word or PDF artifact into a page, as its next version. */
export async function convertArtifactToPage(id: string, input: { baseVersion: number; requestId?: string }): Promise<{ artifact: Artifact; loss: string | null }> {
  return api("POST", `/artifacts/${encodeURIComponent(id)}/conversions`, { to: "page", base_version: input.baseVersion, ...(input.requestId ? { request_id: input.requestId } : {}) });
}

export async function shareArtifact(id: string, enabled: boolean, confirmSpendsOwnerCredits?: boolean): Promise<string | null> {
  return (await api<{ share_url: string | null }>("POST", `/artifacts/${encodeURIComponent(id)}/share`, { enabled, ...(confirmSpendsOwnerCredits ? { confirm_spends_owner_credits: true } : {}) })).share_url;
}

/** Give an artifact a new name in its task. */
export async function renameArtifact(id: string, name: string): Promise<Artifact> {
  return (await api<{ artifact: Artifact }>("PATCH", `/artifacts/${encodeURIComponent(id)}`, { name })).artifact;
}

/** Copy one version of an artifact into a new artifact, in its own task or another. */
export async function copyArtifact(id: string, input: { name?: string; version?: number; taskId?: string; requestId?: string }): Promise<Artifact> {
  return (await api<{ artifact: Artifact }>("POST", `/artifacts/${encodeURIComponent(id)}/copy`, {
    ...(input.name ? { name: input.name } : {}), ...(input.version ? { version: input.version } : {}), ...(input.taskId ? { task_id: input.taskId } : {}), request_id: input.requestId ?? crypto.randomUUID(),
  })).artifact;
}

export async function deleteArtifact(id: string): Promise<void> {
  await api("DELETE", `/artifacts/${encodeURIComponent(id)}`);
}

export function renderTaskFile(file: TaskFile): string {
  return `${file.path}  ${file.size_bytes} bytes  ${file.updated_at}${file.updated_by_session ? `  by ${file.updated_by_session}` : ""}`;
}

export function renderArtifact(artifact: Artifact): string {
  const files = `${artifact.files.length} ${artifact.files.length === 1 ? "file" : "files"}`;
  return `${artifact.id}  ${artifact.name}  v${artifact.version}  ${files}  entry ${artifact.entry}${artifact.share_url ? `  shared ${artifact.share_url}` : ""}`;
}

/** Read or append private artifact feedback; parent_id replies within the viewed revision. */
export async function artifactComments(id: string, input?: { text: string; base_version: number; parent_id?: string }): Promise<unknown> {
  return api(input ? "POST" : "GET", `/artifacts/${encodeURIComponent(id)}/comments`, input);
}

/** Execute one private discussion operation; resolution uses desired-state PUT with artifact and thread CAS. */
export async function artifactCommentsOperation(id: string, opts: { text?: string; base?: string; reply?: string; resolve?: string; reopen?: string; stateVersion?: string }): Promise<unknown> {
  const operations = [opts.text, opts.resolve, opts.reopen].filter(value => value !== undefined).length;
  if (operations > 1) throw new Error("--text, --resolve and --reopen are mutually exclusive");
  const root = opts.resolve ?? opts.reopen;
  if (root !== undefined) {
    const base = Number(opts.base), stateVersion = Number(opts.stateVersion);
    if (!root.trim() || opts.reply !== undefined) throw new Error("Resolution needs a root comment id and does not accept --reply");
    if (!opts.base?.trim() || !Number.isSafeInteger(base) || opts.stateVersion === undefined || !opts.stateVersion.trim() || !Number.isSafeInteger(stateVersion) || stateVersion < 0 || stateVersion >= Number.MAX_SAFE_INTEGER) {
      throw new Error("Resolution needs a safe integer --base and a non-negative integer --state-version");
    }
    return api("PUT", `/artifacts/${encodeURIComponent(id)}/comments/${encodeURIComponent(root)}/resolution`, { resolved: opts.resolve !== undefined, base_version: base, base_resolution_version: stateVersion });
  }
  if (opts.stateVersion !== undefined) throw new Error("--state-version requires --resolve or --reopen");
  if (opts.text === undefined && (opts.base !== undefined || opts.reply !== undefined)) throw new Error("--base and --reply require --text");
  const version = Number(opts.base);
  if (opts.text !== undefined && (!opts.text.trim() || !opts.base?.trim() || !Number.isSafeInteger(version))) throw new Error("A comment needs non-empty --text and a safe integer --base");
  return artifactComments(id, opts.text === undefined ? undefined : { text: opts.text, base_version: version, ...(opts.reply === undefined ? {} : { parent_id: opts.reply }) });
}

// Durable source snapshots live only in this private queue. A descriptor is
// routing metadata, never permission to upload an arbitrary local path.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { canonicalSourceApiBase, SOURCE_CAPTURE_VERSION, type SourceSnapshot } from "./trace-source.js";

export type PendingLocal = { harness: string; sessionId: string; signature: string; files: string[] };
type SnapshotData = Omit<SourceSnapshot, "path">;
export type PendingManifest = {
  version: 1;
  apiBase: string;
  workspace: string;
  local: PendingLocal;
  body: Record<string, unknown>;
  stage: "capturing" | "ready";
  source?: SnapshotData;
  fileId?: string;
  previewSaved?: boolean;
  link?: { session_id: string; task_id: string } | null;
};
export class IncompleteSourceCaptureError extends Error {}
export type PendingSource = { directory: string; manifest: PendingManifest };
const digest = /^[a-f0-9]{64}$/;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");
const natural = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const keyOf = (manifest: Pick<PendingManifest, "apiBase" | "workspace" | "local">) => createHash("sha256").update(JSON.stringify([manifest.apiBase, manifest.workspace, manifest.local.harness, manifest.local.sessionId])).digest("hex");

/** Atomic, private metadata. Call before acknowledging or removing a snapshot. */
export function writePrivateJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("Refusing a symlink metadata file.");
  const temporary = `${path}.${randomBytes(8).toString("hex")}.pending`;
  try {
    const fd = openSync(temporary, "wx", 0o600);
    try { writeFileSync(fd, `${JSON.stringify(value)}\n`); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(temporary, path);
    const directory = openSync(dirname(path), "r");
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } catch (error) { rmSync(temporary, { force: true }); throw error; }
}

function rootPath(root: string): string {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (lstatSync(root).isSymbolicLink()) throw new Error("Source queue must not be a symlink.");
  return realpathSync(root);
}

function validateManifest(value: unknown): asserts value is PendingManifest {
  if (!record(value) || value.version !== 1 || typeof value.apiBase !== "string" || typeof value.workspace !== "string"
    || !value.workspace || !record(value.local) || typeof value.local.harness !== "string" || typeof value.local.sessionId !== "string"
    || !/^[a-z0-9_-]{1,40}$/.test(value.local.harness) || !/^[A-Za-z0-9._:@-]{1,200}$/.test(value.local.sessionId)
    || typeof value.local.signature !== "string" || !strings(value.local.files) || !record(value.body)
    || !["capturing", "ready"].includes(String(value.stage))) throw new Error("Invalid pending source descriptor.");
  if (value.apiBase !== canonicalSourceApiBase(value.apiBase)) throw new Error("Pending endpoint identity is not canonical.");
  if (value.fileId !== undefined && (typeof value.fileId !== "string" || !/^file_[A-Za-z0-9_-]{1,200}$/.test(value.fileId))) throw new Error("Invalid pending source file id.");
  if (value.previewSaved !== undefined && typeof value.previewSaved !== "boolean") throw new Error("Invalid pending preview receipt.");
  if (value.link !== undefined && value.link !== null && (!record(value.link) || typeof value.link.session_id !== "string" || typeof value.link.task_id !== "string")) throw new Error("Invalid pending task link.");
  if (value.source !== undefined && (!record(value.source) || typeof value.source.sha256 !== "string" || !digest.test(value.source.sha256)
    || !natural(value.source.bytes) || !natural(value.source.records) || !natural(value.source.sourceFiles)
    || typeof value.source.complete !== "boolean" || !strings(value.source.gaps))) throw new Error("Invalid pending source receipt.");
  if (value.stage === "ready" && !value.source) throw new Error("Pending source has no capture receipt.");
}

export function listPendingSources(root: string): PendingSource[] {
  if (!existsSync(root)) return [];
  const canonical = rootPath(root);
  const keys = readdirSync(canonical).sort();
  for (const key of keys.filter((name) => /^\.done-[a-f0-9]{64}-[a-f0-9]{16}$/.test(name))) {
    const path = join(canonical, key);
    if (lstatSync(path).isSymbolicLink() || dirname(realpathSync(path)) !== canonical) throw new Error("Unsafe completed source directory.");
    rmSync(path, { recursive: true });
  }
  return keys.filter((key) => !/^\.done-[a-f0-9]{64}-[a-f0-9]{16}$/.test(key)).map((key) => {
    if (!digest.test(key)) throw new Error("Unexpected entry in the private source queue.");
    const directory = join(canonical, key);
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink() || dirname(realpathSync(directory)) !== canonical) throw new Error("Unsafe pending source directory.");
    const path = join(directory, "manifest.json");
    if (!existsSync(path) || !lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error("Pending source is missing a safe descriptor.");
    const manifest: unknown = JSON.parse(readFileSync(path, "utf8"));
    validateManifest(manifest);
    if (key !== keyOf(manifest)) throw new Error("Pending source routing does not match its directory.");
    return { directory, manifest };
  });
}

export function beginPendingSource(root: string, manifest: Omit<PendingManifest, "version" | "stage" | "source">): PendingSource {
  const data: PendingManifest = { ...manifest, version: 1, stage: "capturing" };
  validateManifest(data);
  const directory = join(rootPath(root), keyOf(data));
  mkdirSync(directory, { mode: 0o700 }); // Existing snapshots must be drained, never replaced.
  const pending = { directory, manifest: data };
  try { savePendingSource(pending, {}); }
  catch (error) { rmSync(directory, { recursive: true, force: true }); throw error; }
  return pending;
}

export function savePendingSource(pending: PendingSource, patch: Partial<PendingManifest>): void {
  const manifest = { ...pending.manifest, ...patch };
  validateManifest(manifest);
  if (basename(pending.directory) !== keyOf(manifest)) throw new Error("Pending source identity cannot be changed.");
  writePrivateJson(join(pending.directory, "manifest.json"), manifest);
  pending.manifest = manifest;
}

/** Verify complete, canonical bytes before upload, including a capture whose
 * process died between the final archive rename and the ready receipt. */
export async function recoverPendingSource(pending: PendingSource): Promise<SourceSnapshot> {
  const { manifest, directory } = pending;
  if (lstatSync(directory).isSymbolicLink()) throw new Error("Unsafe pending source directory.");
  const names = readdirSync(directory).filter((name) => /^[a-f0-9]{64}\.jsonl$/.test(name));
  const name = manifest.source ? `${manifest.source.sha256}.jsonl` : names.length === 1 ? names[0] : undefined;
  if (!name || names.length !== 1) throw new IncompleteSourceCaptureError("Source capture was interrupted before a complete archive was finalized; pending data retained.");
  const path = join(directory, name);
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || dirname(realpathSync(path)) !== realpathSync(directory)) throw new Error("Unsafe pending archive path.");
  const hash = createHash("sha256"), decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, records = 0, lineBuffer = "", header: Record<string, unknown> | undefined, summary: Record<string, unknown> | undefined;
  const files = new Set<number>();
  const line = (text: string) => {
    if (!text) return;
    const row: unknown = JSON.parse(text);
    if (!record(row) || summary) throw new Error("Invalid pending archive record ordering.");
    if (!header) { header = row; return; }
    if (record(row.capture_summary)) { summary = row.capture_summary; return; }
    if (!natural(row.source_file) || !natural(header.source_files) || row.source_file >= header.source_files) throw new Error("Invalid source file index.");
    if (record(row.omitted_record) && files.has(row.source_file)) return;
    if (typeof row.record_json === "string") { if (!files.has(row.source_file)) throw new Error("Pending record precedes its source metadata."); records++; }
    else if (typeof row.source_sha256 === "string" && digest.test(row.source_sha256) && natural(row.source_bytes)) files.add(row.source_file);
    else throw new Error("Invalid pending source record.");
  };
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk); bytes += chunk.length; lineBuffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = lineBuffer.indexOf("\n")) !== -1) { line(lineBuffer.slice(0, newline)); lineBuffer = lineBuffer.slice(newline + 1); }
  }
  lineBuffer += decoder.decode(); if (lineBuffer) line(lineBuffer);
  const sha256 = hash.digest("hex");
  const after = statSync(path);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || sha256 !== name.slice(0, -6)) throw new Error("Pending archive bytes or hash changed.");
  if (!header || header.format !== `agentsky.trace-source/v${SOURCE_CAPTURE_VERSION}` || header.harness !== manifest.local.harness
    || header.session_id !== manifest.local.sessionId || header.workspace !== manifest.workspace || header.api_base !== manifest.apiBase
    || header.source_signature !== manifest.local.signature || !natural(header.source_files) || files.size !== header.source_files
    || !summary || summary.records !== records || typeof summary.complete !== "boolean" || !strings(summary.gaps) || summary.complete !== (summary.gaps.length === 0)) throw new Error("Pending archive identity or completion receipt does not match its descriptor.");
  const source: SourceSnapshot = { path, sha256, bytes, records, sourceFiles: header.source_files, complete: summary.complete, gaps: summary.gaps };
  if (manifest.source && JSON.stringify(manifest.source) !== JSON.stringify({ sha256, bytes, records, sourceFiles: source.sourceFiles, complete: source.complete, gaps: source.gaps })) throw new Error("Pending archive receipt was changed.");
  return source;
}

export function completePendingCapture(pending: PendingSource, source: SourceSnapshot): void {
  const { path: _path, ...receipt } = source;
  savePendingSource(pending, { stage: "ready", source: receipt });
}

export function removePendingSource(pending: PendingSource): void {
  if (basename(pending.directory) !== keyOf(pending.manifest) || lstatSync(pending.directory).isSymbolicLink()) throw new Error("Unsafe source cleanup path.");
  // Rename only after the caller durably acknowledged state. A crash during
  // recursive cleanup then leaves recognizable completed garbage, not a
  // half-deleted pending snapshot that blocks recovery.
  const completed = join(dirname(pending.directory), `.done-${basename(pending.directory)}-${randomBytes(8).toString("hex")}`);
  renameSync(pending.directory, completed);
  const fd = openSync(dirname(completed), "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
  rmSync(completed, { recursive: true });
}

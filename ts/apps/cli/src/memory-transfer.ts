// `sky notes export` / `sky notes import`: a memory store's current notes as one
// portable file, through /v1/memory_stores/{id}/export and /import with the
// caller's own key. The server decides consistency, conflicts and replay.
import { createHash } from "node:crypto";
import { api } from "./api.js";

export const MEMORY_EXPORT_FORMAT = "agentsky.memory.v1";
const BATCH = 100;

export type ExportedNote = { path: string; content: string; content_sha256: string };
export type MemoryExportFile = { format: typeof MEMORY_EXPORT_FORMAT; scope: "current"; revision: string; notes: ExportedNote[] };
type ExportPage = MemoryExportFile & { next_cursor: string | null };
type ImportReceipt = { imported: number; memories: { id: string; version_id: string; path: string }[] };

const storePath = (storeId: string) => `/memory_stores/${encodeURIComponent(storeId)}`;

/** Every page at the first page's revision; a concurrent edit fails the export (409 export_changed) rather than mixing revisions. */
export async function exportMemoryStore(storeId: string): Promise<MemoryExportFile> {
  const notes: ExportedNote[] = [];
  let cursor: string | null = null;
  let revision = "";
  do {
    const query = `limit=${BATCH}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page: ExportPage = await api<ExportPage>("GET", `${storePath(storeId)}/export?${query}`);
    revision ||= page.revision;
    notes.push(...page.notes);
    cursor = page.next_cursor;
  } while (cursor);
  return { format: MEMORY_EXPORT_FORMAT, scope: "current", revision, notes };
}

/** Parses an export file; anything else is refused before a request is made. */
export function parseMemoryExport(text: string): MemoryExportFile {
  const value = JSON.parse(text) as Partial<MemoryExportFile>;
  if (value?.format !== MEMORY_EXPORT_FORMAT || !Array.isArray(value.notes)) throw new Error(`not a ${MEMORY_EXPORT_FORMAT} memory export`);
  for (const note of value.notes) {
    if (typeof note?.path !== "string" || typeof note.content !== "string") throw new Error("every exported note needs a path and content");
  }
  return value as MemoryExportFile;
}

/** Imports in batches of 100. Request IDs derive from the file and batch, so rerunning the same import replays its receipts. */
export async function importMemoryStore(storeId: string, file: MemoryExportFile, requestPrefix?: string): Promise<ImportReceipt> {
  const prefix = requestPrefix ?? `sky-${createHash("sha256").update(JSON.stringify(file.notes.map(({ path, content }) => [path, content]))).digest("hex").slice(0, 32)}`;
  const memories: ImportReceipt["memories"] = [];
  for (let start = 0; start < file.notes.length; start += BATCH) {
    const notes = file.notes.slice(start, start + BATCH).map(({ path, content }) => ({ path, content }));
    const receipt = await api<ImportReceipt>("POST", `${storePath(storeId)}/import`, {
      request_id: `${prefix}-${start / BATCH}`, format: MEMORY_EXPORT_FORMAT, notes,
    });
    memories.push(...receipt.memories);
  }
  return { imported: memories.length, memories };
}

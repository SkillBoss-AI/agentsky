// Local files on the way to a session: the media type by extension, the
// upload, and the content block the message carries for it.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { api, ApiError, uploadFile, type ContentBlock, type PublicFile } from "./api.js";
import { SINGLE_REQUEST_MAX_BYTES, uploadLargeFile } from "./resumable-upload.js";

const MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".xml": "application/xml",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
};

export function mediaTypeFor(path: string): string {
  return MEDIA_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

/** Upload one local file and answer the File the platform stored. A file
 *  past the single-request limit goes through a resumable upload, reporting
 *  its progress to `onProgress`. */
export async function uploadLocalFile(
  path: string,
  expiresInSeconds?: number,
  onProgress: (sent: number, total: number) => void = () => {},
): Promise<PublicFile> {
  if (statSync(path).size > SINGLE_REQUEST_MAX_BYTES) {
    return uploadLargeFile(path, mediaTypeFor(path), expiresInSeconds, onProgress);
  }
  const bytes = readFileSync(path);
  return uploadFile(new Uint8Array(bytes), basename(path), mediaTypeFor(path), expiresInSeconds);
}

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/** Every file the given paths name: a file as itself, a folder as the files
 *  inside it and its subfolders, sorted by path. */
export function filesUnder(paths: string[]): string[] {
  const found: string[] = [];
  const walk = (path: string) => {
    const stat = statSync(path);
    if (stat.isFile()) {
      if (!IGNORED_NAMES.has(basename(path))) found.push(path);
      return;
    }
    if (!stat.isDirectory()) return;
    for (const name of readdirSync(path).sort()) walk(join(path, name));
  };
  for (const path of paths) walk(path);
  return found;
}

function transient(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 429 || error.status >= 500;
}

/** Upload many local files a few at a time, reporting each one as it lands
 *  or fails. A dropped connection, a busy answer or a server error is tried
 *  again a few times; a failure does not stop the rest. */
export async function uploadLocalFiles(
  paths: string[],
  {
    concurrency = 4,
    attempts = 4,
    expiresInSeconds,
    onUploaded,
    onFailed,
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  }: {
    concurrency?: number;
    attempts?: number;
    expiresInSeconds?: number;
    onUploaded: (path: string, file: PublicFile) => void;
    onFailed: (path: string, error: unknown) => void;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<{ uploaded: number; failed: number }> {
  let next = 0;
  let uploaded = 0;
  let failed = 0;
  const worker = async () => {
    while (next < paths.length) {
      const path = paths[next++];
      for (let attempt = 1; ; attempt++) {
        try {
          onUploaded(path, await uploadLocalFile(path, expiresInSeconds));
          uploaded += 1;
          break;
        } catch (error) {
          if (attempt < attempts && transient(error)) {
            await wait(1000 * 2 ** (attempt - 1));
            continue;
          }
          onFailed(path, error);
          failed += 1;
          break;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, paths.length) }, worker));
  return { uploaded, failed };
}

/** The block a stored file rides in a `user.message`: an image block for
 *  image/*, a document block (titled by its filename) for everything else. */
export function fileBlock(file: PublicFile): ContentBlock {
  const source = { type: "file" as const, file_id: file.id };
  return file.mime_type.startsWith("image/")
    ? { type: "image", source }
    : { type: "document", source, title: file.filename };
}

/** The events one send carries: the user's words plus the uploaded files,
 *  and the optional per-turn system text after them. */
export function eventsFor(
  text: string,
  files: PublicFile[],
  system?: string,
  interactionMode?: "plan" | "build",
  runId?: string,
): Array<{ type: "user.message"; content: ContentBlock[]; interaction_mode?: "plan" | "build"; run_id?: string } | { type: "system.message"; content: { type: "text"; text: string }[] }> {
  const content: ContentBlock[] = [];
  if (text.trim()) content.push({ type: "text", text });
  for (const file of files) content.push(fileBlock(file));
  if (content.length === 0) throw new Error("nothing to send: pass text, --file or --image");
  const events: ReturnType<typeof eventsFor> = [{ type: "user.message", content, ...(interactionMode ? { interaction_mode: interactionMode } : {}), ...(runId ? { run_id: runId } : {}) }];
  if (system?.trim()) events.push({ type: "system.message", content: [{ type: "text", text: system }] });
  return events;
}

/** A stored file's id (`file_…`), as `files upload` and `files list` print it. */
export function isFileId(ref: string): boolean {
  return /^file_[A-Za-z0-9]+$/.test(ref);
}

/** What one `--file`/`--file-id` names: an already-uploaded file by its id (no
 *  re-upload), or a local path, uploaded first. A local file that happens to be
 *  named like an id is still the local file. */
export async function attachment(ref: string, opts: { byId?: boolean } = {}): Promise<{ file: PublicFile; uploaded: boolean }> {
  if (opts.byId || (isFileId(ref) && !existsSync(ref))) {
    if (!isFileId(ref)) throw new Error(`--file-id takes a stored file's id (file_…), got ${JSON.stringify(ref)}`);
    return { file: await api<PublicFile>("GET", `/files/${encodeURIComponent(ref)}`), uploaded: false };
  }
  return { file: await uploadLocalFile(ref), uploaded: true };
}

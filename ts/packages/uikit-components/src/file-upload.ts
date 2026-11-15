/**
 * Workspace Drive uploads through the platform's resumable protocol. The
 * browser opens a resumable upload, writes the file to the storage URL it is
 * given in Content-Range chunks, and completes it into a File. Each open
 * upload is remembered in this browser, so a dropped connection resumes from
 * the last byte storage acknowledged, and after a reload the same file picked
 * again resumes instead of starting over.
 */
import { failureCopy } from "./failure-copy";

/** Largest exact integer byte count in the upload protocol. */
export const MAX_DRIVE_FILE_BYTES = Number.MAX_SAFE_INTEGER;

const STORE_KEY = "agentsky.drive.uploads";
/** The public Files API (`/v1/files`, `/v1/files/uploads`). A host that serves the same protocol elsewhere names its own base. */
export const DEFAULT_FILES_API_BASE = "/api/v1/files";
const RESUME_MARGIN_MS = 3600 * 1000;
const MAX_FAILURES = 8;

/** An upload this browser opened and has not completed. */
export interface SavedDriveUpload {
  key: string;
  /** The Files API the host that opened this upload used. Absent only on an upload saved before it was always written. */
  apiBase?: string;
  /** Workspace slug resolved by the host; the Files API checks membership. */
  universe?: string;
  /** The session whose workspace the upload lands in; absent for the Drive's own. */
  sessionId?: string;
  id: string;
  uploadUrl: string;
  chunkSize: number;
  name: string;
  size: number;
  mediaType: string;
  expiresAt: string;
}

/** What one upload reports as it goes. */
export interface DriveUploadProgress {
  sent: number;
  total: number;
  phase: "sending" | "reconnecting" | "finishing";
}

/** How fast an upload is moving, smoothed across its progress reports so a
 *  single fast or slow chunk does not swing the estimate. */
export interface TransferRate {
  sent: number;
  at: number;
  movedAt: number;
  /** Bytes per second; 0 until there is enough to measure, or while stalled. */
  speed: number;
}

const RATE_WINDOW_MS = 250;
const STALL_MS = 5000;

/** The rate after a progress report of `sent` bytes at `now`. Bytes that go
 *  backwards, as when a chunk is sent again, start the measurement over. */
export function measureRate(rate: TransferRate | undefined, sent: number, now: number): TransferRate {
  if (!rate || sent < rate.sent) return { sent, at: now, movedAt: now, speed: 0 };
  if (now - rate.at < RATE_WINDOW_MS) return rate;
  const instant = ((sent - rate.sent) * 1000) / (now - rate.at);
  const movedAt = sent > rate.sent ? now : rate.movedAt;
  const speed = now - movedAt > STALL_MS ? 0 : rate.speed ? rate.speed * 0.65 + instant * 0.35 : instant;
  return { sent, at: now, movedAt, speed };
}

/** A File as the platform answers it. */
export interface UploadedDriveFile {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  downloadable: boolean;
}

/** An upload the platform or storage refused for good; retrying cannot help. */
export class DriveUploadError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "DriveUploadError";
  }
}

/** The identity of a picked file across reloads: the same name, size and
 *  modification time is taken as the same bytes. */
export function driveUploadKey(file: Pick<File, "name" | "size" | "lastModified">, sessionId?: string, apiBase = DEFAULT_FILES_API_BASE, universe?: string): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}${sessionId ? `\u0000${sessionId}` : ""}\u0000${apiBase}${universe ? `\u0000workspace:${universe}` : ""}`;
}

function sessionQuery(sessionId: string | undefined): string {
  return sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
}

/** Uploads this browser opened and has not completed, still resumable. */
export function savedDriveUploads(): SavedDriveUpload[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as SavedDriveUpload[];
    return Array.isArray(parsed) ? parsed.filter((upload) => Date.parse(upload.expiresAt) - Date.now() > RESUME_MARGIN_MS) : [];
  } catch {
    return [];
  }
}

function writeSaved(uploads: SavedDriveUpload[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(uploads));
  } catch {
    return;
  }
}

/** Forget an upload, as when its person cancels it. */
export function forgetDriveUpload(key: string): void {
  writeSaved(savedDriveUploads().filter((upload) => upload.key !== key));
}

function remember(upload: SavedDriveUpload): void {
  writeSaved([...savedDriveUploads().filter((saved) => saved.key !== upload.key), upload]);
}

async function refusal(response: Response, fallback: string): Promise<DriveUploadError> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return new DriveUploadError(failureCopy(body?.error, fallback), response.status);
}

async function openUpload(file: File, signal: AbortSignal, sessionId?: string, apiBase = DEFAULT_FILES_API_BASE, universe?: string): Promise<SavedDriveUpload> {
  const response = await fetch(`${apiBase}/uploads${sessionQuery(sessionId)}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(universe ? { "x-universe": universe } : {}) },
    body: JSON.stringify({ filename: file.name, size_bytes: file.size, mime_type: file.type || undefined }),
    signal,
  });
  if (!response.ok) throw await refusal(response, "This upload could not start. Try again.");
  const body = (await response.json()) as { id: string; upload_url: string; chunk_size: number; expires_at: string };
  return {
    key: driveUploadKey(file, sessionId, apiBase, universe),
    ...(universe ? { universe } : {}),
    apiBase,
    ...(sessionId ? { sessionId } : {}),
    id: body.id,
    uploadUrl: body.upload_url,
    chunkSize: body.chunk_size,
    name: file.name,
    size: file.size,
    mediaType: file.type,
    expiresAt: body.expires_at,
  };
}

type ChunkAnswer = { status: number; range: string | null };

function put(
  url: string,
  contentRange: string,
  body: Blob | null,
  signal: AbortSignal,
  onSent?: (bytes: number) => void,
): Promise<ChunkAnswer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-range", contentRange);
    if (onSent) xhr.upload.onprogress = (event) => onSent(event.loaded);
    xhr.onload = () => resolve({ status: xhr.status, range: xhr.status === 308 ? xhr.getResponseHeader("range") : null });
    xhr.onerror = () => resolve({ status: 0, range: null });
    xhr.ontimeout = () => resolve({ status: 0, range: null });
    xhr.onabort = () => reject(new DOMException("The upload was cancelled.", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** Bytes storage has acknowledged, from a 308's `Range: bytes=0-N`. */
export function acknowledgedBytes(range: string | null): number {
  const match = range?.match(/^bytes=0-(\d+)$/);
  return match ? Number(match[1]) + 1 : 0;
}

type Step = number | "done" | "gone" | "transient";

function stepFrom(answer: ChunkAnswer): Step {
  if (answer.status === 200 || answer.status === 201) return "done";
  if (answer.status === 308) return acknowledgedBytes(answer.range);
  if (answer.status === 404 || answer.status === 410) return "gone";
  if (answer.status === 0 || answer.status === 429 || answer.status >= 500) return "transient";
  throw new DriveUploadError(`Storage refused the upload (${answer.status}).`, answer.status);
}

function waitForRetry(failures: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const delay = Math.min(30_000, 500 * 2 ** failures);
    const done = () => { clearTimeout(timer); window.removeEventListener("online", done); resolve(); };
    const timer = setTimeout(() => { if (navigator.onLine) done(); }, delay);
    window.addEventListener("online", done);
    signal.addEventListener("abort", () => { clearTimeout(timer); window.removeEventListener("online", done); reject(new DOMException("The upload was cancelled.", "AbortError")); }, { once: true });
  });
}

async function transfer(
  upload: SavedDriveUpload,
  file: File,
  signal: AbortSignal,
  onProgress: (progress: DriveUploadProgress) => void,
  fresh: boolean,
): Promise<"done" | "gone"> {
  let failures = 0;
  let sent = 0;
  let step: Step = fresh ? 0 : stepFrom(await put(upload.uploadUrl, `bytes */${upload.size}`, null, signal));
  for (;;) {
    if (step === "done" || step === "gone") return step;
    if (step === "transient") {
      if (++failures > MAX_FAILURES) throw new DriveUploadError("The connection keeps dropping. Try again when it is steadier.");
      onProgress({ sent, total: upload.size, phase: "reconnecting" });
      await waitForRetry(failures, signal);
      step = stepFrom(await put(upload.uploadUrl, `bytes */${upload.size}`, null, signal));
      continue;
    }
    const start = step;
    sent = start;
    const end = Math.min(start + upload.chunkSize, upload.size);
    onProgress({ sent: start, total: upload.size, phase: "sending" });
    const answer = await put(
      upload.uploadUrl,
      `bytes ${start}-${end - 1}/${upload.size}`,
      file.slice(start, end),
      signal,
      (bytes) => {
        sent = start + bytes;
        onProgress({ sent, total: upload.size, phase: "sending" });
      },
    );
    step = stepFrom(answer);
    if (typeof step === "number") failures = 0;
  }
}

/** Where a remembered upload stands without its file: the bytes storage
 *  holds, "done" when every byte is in, or "gone" when storage no longer
 *  knows it. */
export async function probeDriveUpload(upload: SavedDriveUpload, signal: AbortSignal): Promise<number | "done" | "gone"> {
  const step = stepFrom(await put(upload.uploadUrl, `bytes */${upload.size}`, null, signal));
  if (step === "transient") throw new DriveUploadError("Storage could not be reached.");
  return step;
}

/** Turn a fully written upload into a File and forget it. */
export async function completeDriveUpload(upload: SavedDriveUpload, signal: AbortSignal): Promise<UploadedDriveFile> {
  const response = await fetch(`${upload.apiBase ?? DEFAULT_FILES_API_BASE}/uploads/${encodeURIComponent(upload.id)}/complete${sessionQuery(upload.sessionId)}`, { method: "POST", signal, ...(upload.universe ? { headers: { "x-universe": upload.universe } } : {}) });
  if (!response.ok) throw await refusal(response, "The upload finished but could not be saved. Try again.");
  forgetDriveUpload(upload.key);
  return (await response.json()) as UploadedDriveFile;
}

/** Files this small go up in one request: a resumable upload costs three
 *  round trips, which dominates a folder of many small files. */
export const SINGLE_REQUEST_BYTES = 4 * 1024 * 1024;

async function uploadInOneRequest(
  file: File,
  signal: AbortSignal,
  onProgress: (progress: DriveUploadProgress) => void,
  sessionId?: string,
  apiBase = DEFAULT_FILES_API_BASE,
  universe?: string,
): Promise<UploadedDriveFile> {
  onProgress({ sent: 0, total: file.size, phase: "sending" });
  const form = new FormData();
  form.append("file", file, file.name);
  for (let failures = 0; ; failures++) {
    const response = await fetch(`${apiBase}${sessionQuery(sessionId)}`, { method: "POST", body: form, signal, ...(universe ? { headers: { "x-universe": universe } } : {}) }).catch((cause: unknown) => {
      if (signal.aborted) throw cause;
      return null;
    });
    if (response?.ok) {
      const stored = (await response.json()) as UploadedDriveFile | { id: string; name: string; mediaType: string; sizeBytes: number };
      onProgress({ sent: file.size, total: file.size, phase: "finishing" });
      return "filename" in stored ? stored : { id: stored.id, filename: stored.name, mime_type: stored.mediaType, size_bytes: stored.sizeBytes, created_at: new Date().toISOString(), downloadable: true };
    }
    if (response && response.status !== 429 && response.status < 500) throw await refusal(response, "This file could not be uploaded.");
    if (failures >= MAX_FAILURES) throw new DriveUploadError("The connection keeps dropping. Try again when it is steadier.");
    onProgress({ sent: 0, total: file.size, phase: "reconnecting" });
    await waitForRetry(failures + 1, signal);
  }
}

/** Upload one file to the Workspace Drive, or with `sessionId` to that
 *  session's workspace, resuming an upload this browser already opened for
 *  the same file. Answers the File it became. */
export async function uploadToDrive(
  file: File,
  { signal, onProgress, sessionId, apiBase = DEFAULT_FILES_API_BASE, universe }: { signal: AbortSignal; onProgress: (progress: DriveUploadProgress) => void; sessionId?: string; apiBase?: string; universe?: string },
): Promise<UploadedDriveFile> {
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new DriveUploadError(`${file.name} does not have an exact non-negative byte count.`);
  if (file.size <= SINGLE_REQUEST_BYTES) return uploadInOneRequest(file, signal, onProgress, sessionId, apiBase, universe);
  const key = driveUploadKey(file, sessionId, apiBase, universe);
  let upload = savedDriveUploads().find((saved) => saved.key === key) ?? null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const fresh = !upload;
    if (!upload) {
      upload = await openUpload(file, signal, sessionId, apiBase, universe);
      remember(upload);
    }
    if ((await transfer(upload, file, signal, onProgress, fresh)) === "done") break;
    forgetDriveUpload(key);
    upload = null;
  }
  if (!upload) throw new DriveUploadError("Storage lost this upload twice. Try again.");
  onProgress({ sent: file.size, total: file.size, phase: "finishing" });
  return completeDriveUpload(upload, signal);
}

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function filesUnder(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    if (IGNORED_NAMES.has(entry.name)) return [];
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)).catch(() => null);
    return file ? [file] : [];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: FileSystemEntry[] = [];
  for (let batch = await readBatch(reader); batch.length; batch = await readBatch(reader)) children.push(...batch);
  return (await Promise.all(children.map(filesUnder))).flat();
}

/** Every file in a drop, with the files inside dropped folders and their
 *  subfolders. Read the entries while the drop event runs: the browser
 *  empties the transfer once it returns. */
export function filesInDrop(transfer: DataTransfer): Promise<File[]> {
  const entries = [...transfer.items].filter((item) => item.kind === "file").map((item) => item.webkitGetAsEntry?.() ?? null);
  if (entries.length === 0 || entries.some((entry) => entry === null)) return Promise.resolve([...transfer.files]);
  return Promise.all((entries as FileSystemEntry[]).map(filesUnder)).then((lists) => lists.flat());
}

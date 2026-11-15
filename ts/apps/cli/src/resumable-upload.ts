// Uploads past the single-request limit: open a resumable upload, stream the
// file to its upload_url in Content-Range chunks, and complete it. A broken
// connection resumes from the last byte the store acknowledged, and so does a
// later run of the same command on the same unchanged file.
import { createHash } from "node:crypto";
import { mkdirSync, openSync, readFileSync, readSync, closeSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { api, ApiError, type PublicFile } from "./api.js";
import { configPath } from "./config.js";
import { USER_AGENT } from "./version.js";

/** Files above this size upload through a resumable upload. */
export const SINGLE_REQUEST_MAX_BYTES = 32 * 1024 * 1024;

const MAX_ATTEMPTS = 8;

/** An open resumable upload: where its bytes go, in chunks of what size. */
export interface FileUploadSession {
  id: string;
  upload_url: string;
  chunk_size: number;
  size_bytes: number;
  expires_at: string;
}

interface SavedSession extends FileUploadSession {
  path: string;
  mtimeMs: number;
  expiresInSeconds?: number;
  universe?: string;
}

function statePath(path: string, size: number, mtimeMs: number, universe?: string): string {
  const key = createHash("sha256").update(`${resolve(path)}\0${size}\0${mtimeMs}\0${universe ?? ""}`).digest("hex").slice(0, 32);
  return join(dirname(configPath()), "uploads", `${key}.json`);
}

function loadSession(file: string, expiresInSeconds?: number, universe?: string): FileUploadSession | null {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as SavedSession;
    if (saved.expiresInSeconds !== expiresInSeconds || saved.universe !== universe) return null;
    if (Date.parse(saved.expires_at) - Date.now() < 3600 * 1000) return null;
    return saved;
  } catch {
    return null;
  }
}

function acknowledged(res: Response): number {
  const range = res.headers.get("range")?.match(/^bytes=0-(\d+)$/);
  return range ? Number(range[1]) + 1 : 0;
}

async function probe(session: FileUploadSession): Promise<number | "done"> {
  const res = await fetch(session.upload_url, {
    method: "PUT",
    headers: { "user-agent": USER_AGENT, "content-range": `bytes */${session.size_bytes}` },
  });
  if (res.status === 200 || res.status === 201) return "done";
  if (res.status === 308) return acknowledged(res);
  if (res.status === 404 || res.status === 410) throw new ApiError(res.status, "upload_expired", "the upload session is gone");
  throw new ApiError(res.status, "upload_failed", `upload status check failed: ${res.status} ${res.statusText}`);
}

async function sendChunk(session: FileUploadSession, fd: number, offset: number): Promise<number | "done"> {
  const length = Math.min(session.chunk_size, session.size_bytes - offset);
  const chunk = Buffer.alloc(length);
  let read = 0;
  while (read < length) read += readSync(fd, chunk, read, length - read, offset + read);
  const res = await fetch(session.upload_url, {
    method: "PUT",
    headers: {
      "user-agent": USER_AGENT,
      "content-range": `bytes ${offset}-${offset + length - 1}/${session.size_bytes}`,
    },
    body: chunk,
  });
  if (res.status === 200 || res.status === 201) return "done";
  if (res.status === 308) return acknowledged(res);
  if (res.status >= 500 || res.status === 429) throw new Error(`transient ${res.status}`);
  throw new ApiError(res.status, "upload_failed", `chunk upload failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** Streams `path` to an open upload from the byte the store last acknowledged, retrying dropped chunks. */
export async function transfer(session: FileUploadSession, path: string, onProgress: (sent: number, total: number) => void): Promise<void> {
  const fd = openSync(path, "r");
  try {
    let failures = 0;
    let state: number | "done" = await probe(session);
    while (state !== "done") {
      onProgress(state, session.size_bytes);
      try {
        state = await sendChunk(session, fd, state);
        failures = 0;
      } catch (error) {
        if (error instanceof ApiError || ++failures >= MAX_ATTEMPTS) throw error;
        await new Promise((done) => setTimeout(done, Math.min(30_000, 500 * 2 ** failures)));
        state = await probe(session);
      }
    }
    onProgress(session.size_bytes, session.size_bytes);
  } finally {
    closeSync(fd);
  }
}

/** Upload one local file of any size up to the platform limit through a
 *  resumable upload, reporting bytes sent as it goes. */
export async function uploadLargeFile(
  path: string,
  mediaType: string,
  expiresInSeconds: number | undefined,
  onProgress: (sent: number, total: number) => void,
  universe?: string,
): Promise<PublicFile> {
  const { size, mtimeMs } = statSync(path);
  const stateFile = statePath(path, size, mtimeMs, universe);
  let session = loadSession(stateFile, expiresInSeconds, universe);
  if (session) {
    try {
      await probe(session);
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 410)) throw error;
      session = null;
    }
  }
  if (!session) {
    session = await api<FileUploadSession>("POST", "/files/uploads", {
      filename: basename(path),
      size_bytes: size,
      mime_type: mediaType,
      ...(expiresInSeconds ? { expires_in_seconds: expiresInSeconds } : {}),
    }, { universe });
    mkdirSync(dirname(stateFile), { recursive: true });
    const saved: SavedSession = { ...session, path: resolve(path), mtimeMs, expiresInSeconds, universe };
    writeFileSync(stateFile, JSON.stringify(saved), { mode: 0o600 });
  }
  await transfer(session, path, onProgress);
  const file = await api<PublicFile>("POST", `/files/uploads/${encodeURIComponent(session.id)}/complete`, undefined, { universe });
  rmSync(stateFile, { force: true });
  return file;
}

import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uploadLargeFile } from "./resumable-upload.js";

let dir: string;
let stored: Buffer;
let failNextChunk: boolean;
const calls: string[] = [];

function store(total: number) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    if (url.endsWith("/files/uploads")) {
      calls.push("create");
      return Response.json({ id: "fupl_x.y", upload_url: "https://store.test/session", chunk_size: 4, size_bytes: total, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
    }
    if (url.endsWith("/complete")) {
      calls.push("complete");
      return Response.json({ type: "file", id: "file_1", filename: "big.bin", size_bytes: stored.length });
    }
    const range = headers.get("content-range")!;
    const ack = () => stored.length >= total
      ? new Response(null, { status: 200 })
      : new Response(null, { status: 308, headers: stored.length ? { range: `bytes=0-${stored.length - 1}` } : {} });
    if (range.startsWith("bytes */")) {
      calls.push("probe");
      return ack();
    }
    if (failNextChunk) {
      failNextChunk = false;
      calls.push("drop");
      throw new TypeError("fetch failed");
    }
    const start = Number(range.match(/^bytes (\d+)-/)![1]);
    calls.push(`put@${start}`);
    stored = Buffer.concat([stored.subarray(0, start), Buffer.from(init!.body as Uint8Array)]);
    return ack();
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sky-upload-"));
  vi.stubEnv("SKY_CONFIG_DIR", join(dir, "config"));
  vi.stubEnv("SKY_API_TOKEN", "ast_test");
  stored = Buffer.alloc(0);
  failNextChunk = false;
  calls.length = 0;
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("uploadLargeFile", () => {
  it("streams chunks in order, completes, and forgets the session", async () => {
    const path = join(dir, "big.bin");
    const bytes = Buffer.from("0123456789");
    writeFileSync(path, bytes);
    vi.stubGlobal("fetch", vi.fn(store(bytes.length)));
    const seen: number[] = [];

    const file = await uploadLargeFile(path, "application/octet-stream", undefined, (sent) => seen.push(sent));

    expect(file).toMatchObject({ id: "file_1", size_bytes: 10 });
    expect(stored.equals(bytes)).toBe(true);
    expect(calls).toEqual(["create", "probe", "put@0", "put@4", "put@8", "complete"]);
    expect(seen.at(-1)).toBe(10);
    expect(readdirSync(join(dir, "config", "uploads"))).toEqual([]);
  });

  it("re-probes and continues from the acknowledged byte when a chunk is dropped", async () => {
    const path = join(dir, "big.bin");
    const bytes = Buffer.from("abcdefghij");
    writeFileSync(path, bytes);
    const fetcher = store(bytes.length);
    let puts = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (new Headers(init?.headers).get("content-range")?.match(/^bytes \d/) && ++puts === 2) failNextChunk = true;
      return fetcher(input, init);
    }));

    await uploadLargeFile(path, "application/octet-stream", undefined, () => {});

    expect(stored.equals(bytes)).toBe(true);
    expect(calls).toEqual(["create", "probe", "put@0", "drop", "probe", "put@4", "put@8", "complete"]);
  });

  it("resumes a session a previous run left behind instead of starting over", async () => {
    const path = join(dir, "big.bin");
    const bytes = Buffer.from("abcdefghij");
    writeFileSync(path, bytes);
    const fetcher = store(bytes.length);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/complete")) throw new TypeError("fetch failed");
      return fetcher(input, init);
    }));
    await expect(uploadLargeFile(path, "application/octet-stream", undefined, () => {})).rejects.toThrow();
    expect(existsSync(join(dir, "config", "uploads"))).toBe(true);

    calls.length = 0;
    vi.stubGlobal("fetch", vi.fn(fetcher));
    await uploadLargeFile(path, "application/octet-stream", undefined, () => {});
    expect(calls).toEqual(["probe", "probe", "complete"]);
  });
});

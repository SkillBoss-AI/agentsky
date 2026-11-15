// The whole working folder of an imported conversation, packed on this computer
// so the continued cloud session starts where the work was: every tracked and
// unignored file (every file outside git), the uncommitted changes in them, and
// the skills, tool-server setup and notes the import carries, in one gzipped
// tar the session unpacks as /workspace/<project>.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, createWriteStream, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isUtf8 } from "node:buffer";
import { createGzip } from "node:zlib";
import { redactImportSecretValues } from "@agent/spec";
import { importLayout, TAR_END, tarHeader, tarPadding, type ImportedFile, type LayoutPlatform } from "@agent/spec/import-layout";

/** The platform as a restored folder names it. */
export const IMPORT_PLATFORM: LayoutPlatform = { name: "AgentSky", ownHost: /(^|\.)(agentsky\.dev|asteroidbelt\.ai)$/i, notesDir: ".agentsky-import" };

/** The most files one environment holds. */
export const MAX_ENVIRONMENT_FILES = 200_000;
/** The most an environment may weigh packed: what a session's workspace import takes. */
export const MAX_ENVIRONMENT_BYTES = 2 * 1024 ** 3;
/** Text larger than this travels as it is, without the redaction pass. */
const MAX_REDACTED_TEXT_BYTES = 10 * 1024 * 1024;

const SKIPPED = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", "target", ".DS_Store", ".cache", ".turbo"]);
const SECRET_FILE = /(^|\/)(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.?credentials(\.json)?|auth\.json|\.claude\.json|id_(rsa|ed25519|ecdsa)[^/]*|.*\.(pem|key|p12|pfx|keystore|jks|kdbx))$|(^|\/)\.ssh\/|(^|\/)\.aws\/|(^|\/)\.gnupg\/|(^|\/)\.docker\/config\.json$/i;

/** A packed environment, on disk until it is uploaded. */
export type PackedEnvironment = {
  path: string;
  folder: string;
  bytes: number;
  sha256: string;
  files: number;
  redacted: number;
  leftOut: { path: string; reason: "credential file" | "not a regular file" | "over the size limit" }[];
  dispose: () => void;
};

function listFiles(cwd: string): string[] {
  const git = spawnSync("git", ["-C", cwd, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (git.status === 0) return git.stdout.split("\0").filter(Boolean).filter(path => !path.split("/").some(part => part === ".git"));
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (SKIPPED.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else out.push(rel);
      if (out.length > MAX_ENVIRONMENT_FILES) return;
    }
  };
  walk(cwd, "");
  return out;
}

function textOf(path: string, size: number): Buffer | null {
  if (size > MAX_REDACTED_TEXT_BYTES) return null;
  const data = readFileSync(path);
  if (data.subarray(0, 8000).includes(0) || !isUtf8(data)) return null;
  return data;
}

/**
 * Packs `cwd` and the import's own `resources` (as `collectSessionFiles`
 * produced them) into one gzipped tar in a temporary folder. Text files go
 * through a pattern-only redaction (secret-shaped values are masked, code is
 * left as written); credential files are left out. Throws past
 * `MAX_ENVIRONMENT_FILES` files or `MAX_ENVIRONMENT_BYTES` packed.
 */
export async function packEnvironment(cwd: string, resources: readonly ImportedFile[], platform: LayoutPlatform = IMPORT_PLATFORM): Promise<PackedEnvironment> {
  const listed = listFiles(cwd);
  if (listed.length > MAX_ENVIRONMENT_FILES) throw new Error(`The working folder has more than ${MAX_ENVIRONMENT_FILES} files; import it with --no-environment.`);
  const scratch = mkdtempSync(join(tmpdir(), "sky-environment-"));
  const path = join(scratch, "environment.tar.gz");
  const leftOut: PackedEnvironment["leftOut"] = [];
  const written = new Set<string>();
  const hash = createHash("sha256");
  let bytes = 0;
  let redacted = 0;
  const gzip = createGzip({ level: 6 });
  const sink = createWriteStream(path);
  gzip.on("data", (chunk: Buffer) => { bytes += chunk.length; hash.update(chunk); });
  gzip.pipe(sink);
  const done = new Promise<void>((resolve, reject) => { sink.on("finish", () => resolve()); sink.on("error", reject); gzip.on("error", reject); });
  const write = (chunk: Buffer) => new Promise<void>((resolve, reject) => {
    if (bytes > MAX_ENVIRONMENT_BYTES) { reject(new Error(`The working folder packs to more than ${MAX_ENVIRONMENT_BYTES / 1024 ** 3} GiB; import it with --no-environment.`)); return; }
    if (gzip.write(chunk)) resolve(); else gzip.once("drain", resolve);
  });
  try {
    for (const rel of listed) {
      const full = join(cwd, ...rel.split("/"));
      if (SECRET_FILE.test(rel)) { leftOut.push({ path: rel, reason: "credential file" }); continue; }
      let stat;
      try { stat = lstatSync(full); } catch { continue; }
      if (!stat.isFile()) { leftOut.push({ path: rel, reason: "not a regular file" }); continue; }
      const text = textOf(full, stat.size);
      if (text) {
        const masked = redactImportSecretValues(text.toString("utf8"));
        if (Object.keys(masked.hits).length) redacted += 1;
        const data = Buffer.from(masked.text, "utf8");
        await write(tarHeader(rel, data.length));
        await write(data);
        await write(tarPadding(data.length));
      } else {
        await write(tarHeader(rel, stat.size));
        const fd = openSync(full, "r");
        try {
          const chunk = Buffer.alloc(1024 * 1024);
          let left = stat.size;
          for (let offset = 0; left > 0;) {
            const read = readSync(fd, chunk, 0, Math.min(chunk.length, left), offset);
            if (read <= 0) throw new Error(`${rel} changed while it was packed; import again.`);
            await write(Buffer.from(chunk.subarray(0, read)));
            offset += read;
            left -= read;
          }
        } finally {
          closeSync(fd);
        }
        await write(tarPadding(stat.size));
      }
      written.add(rel);
    }
    const layout = importLayout(resources, cwd, platform, { files: written.size, paths: written });
    for (const [entry, data] of layout?.entries ?? []) {
      await write(tarHeader(entry, data.length));
      await write(data);
      await write(tarPadding(data.length));
    }
    await write(TAR_END);
    gzip.end();
    await done;
    if (bytes > MAX_ENVIRONMENT_BYTES) throw new Error(`The working folder packs to more than ${MAX_ENVIRONMENT_BYTES / 1024 ** 3} GiB; import it with --no-environment.`);
    return {
      path, folder: layout?.folder ?? "imported-session", bytes, sha256: hash.digest("hex"),
      files: written.size + (layout?.entries.size ?? 0), redacted, leftOut,
      dispose: () => rmSync(scratch, { recursive: true, force: true }),
    };
  } catch (error) {
    gzip.destroy();
    sink.destroy();
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}

/** The resources of an upload body, decoded, for the layout an environment carries. */
export function resourcesOf(lines: readonly string[]): ImportedFile[] {
  return lines.flatMap(line => {
    try {
      const record = JSON.parse(line) as { type?: unknown; name?: unknown; media_type?: unknown; data?: unknown };
      if (record.type !== "import.resource" || typeof record.name !== "string" || typeof record.media_type !== "string" || typeof record.data !== "string") return [];
      return [{ name: record.name, mediaType: record.media_type, data: Buffer.from(record.data, "base64") }];
    } catch {
      return [];
    }
  });
}


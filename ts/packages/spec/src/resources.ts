// Session resources: the files, GitHub repositories, and memory stores a
// session is created with (and the files added to it afterwards). The
// request shapes here are what `POST /sessions` and the session-resources
// routes validate with; the path and url rules are pure so the pod side
// and the tests share one definition of "where a resource lands".

import { z } from "zod";

/** The agent's working directory: every workspace mount path is rooted here. */
export const WORKSPACE_ROOT = "/workspace";

/** Root under which one-way memory-store snapshot files are staged. */
export const MEMORY_MOUNT_ROOT = "/mnt/memory";

export const MAX_RESOURCES_PER_CREATE = 100;
export const MAX_RESOURCES_PER_SESSION = 500;
export const MAX_REPOSITORIES_PER_SESSION = 5;
export const MAX_REPOSITORY_TOKEN_CHARS = 1024;
export const MAX_MEMORY_STORES_PER_SESSION = 8;
export const MAX_SESSION_MEMORY_SNAPSHOT_BYTES = 8 * 1024 * 1024;
/** Bounds synchronous filesystem staging and removal on a Pod turn. */
export const MAX_SESSION_MEMORY_ENTRIES = 1024;
/** Bounds aggregate mkdir/rmtree work for all memory snapshots on a turn. */
export const MAX_SESSION_MEMORY_PATH_COMPONENTS = 2048;
export const MAX_MEMORY_PATH_COMPONENTS = 8;
export const MAX_MEMORY_MOUNT_COMPONENTS = 16;
export const MAX_MEMORY_STORE_INSTRUCTIONS_CHARS = 4096;

const mountPathSchema = z.string().min(1).max(4096).nullish();

export const fileResourceParamSchema = z.object({
  type: z.literal("file"),
  file_id: z.string().min(1).max(128),
  mount_path: mountPathSchema,
});

export const repositoryCheckoutSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("branch"), name: z.string().min(1).max(255) }),
  z.object({ type: z.literal("commit"), sha: z.string().min(7).max(64) }),
]);

export const githubRepositoryResourceParamSchema = z.object({
  type: z.literal("github_repository"),
  url: z.string().min(1).max(2048),
  authorization_token: z.string().min(1).max(MAX_REPOSITORY_TOKEN_CHARS).optional(),
  checkout: repositoryCheckoutSchema.nullish(),
  mount_path: mountPathSchema,
});

export const memoryStoreResourceParamSchema = z.object({
  type: z.literal("memory_store"),
  memory_store_id: z.string().min(1).max(255),
  /** Write access must be explicitly granted for this session. */
  access: z.enum(["read_only", "read_write"]),
  /** Optional per-session instructions passed to the agent about this store (≤ 4096 chars). */
  instructions: z.string().max(MAX_MEMORY_STORE_INSTRUCTIONS_CHARS).optional(),
  /** Where the store's memories land; defaults to /mnt/memory/<memory_store_id>. */
  mount_path: z.string().min(1).max(4096).nullish(),
});

/** The closed union: a `type` outside it fails the discriminator. */
export const sessionResourceParamSchema = z.discriminatedUnion("type", [
  fileResourceParamSchema,
  githubRepositoryResourceParamSchema,
  memoryStoreResourceParamSchema,
]);

export const sessionResourcesParamSchema = z.array(sessionResourceParamSchema).max(MAX_RESOURCES_PER_CREATE);

export const updateSessionResourceSchema = z.object({
  authorization_token: z.string().min(1).max(MAX_REPOSITORY_TOKEN_CHARS),
});

export type FileResourceParam = z.infer<typeof fileResourceParamSchema>;
export type GithubRepositoryResourceParam = z.infer<typeof githubRepositoryResourceParamSchema>;
export type MemoryStoreResourceParam = z.infer<typeof memoryStoreResourceParamSchema>;
export type SessionResourceParam = z.infer<typeof sessionResourceParamSchema>;
export type RepositoryCheckout = z.infer<typeof repositoryCheckoutSchema>;

/** The public session-resource object, as the session carries it and the
 *  resources routes return it. The token is never echoed. */
export type SessionResourceObject =
  | { type: "file"; id: string; file_id: string; mount_path: string; created_at: string; updated_at: string }
  | {
      type: "github_repository";
      id: string;
      url: string;
      mount_path: string;
      checkout?: RepositoryCheckout;
      created_at: string;
      updated_at: string;
    }
  | {
      type: "memory_store";
      id: string;
      memory_store_id: string;
      mount_path: string;
      access: "read_only" | "read_write";
      instructions?: string;
      created_at: string;
      updated_at: string;
    };

export const GITHUB_URL_ERROR =
  "invalid github_repository url: must be https://github.com/{owner}/{repo} with no .git suffix";

const GITHUB_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

/** `https://github.com/{owner}/{repo}` and nothing else — no `.git`, no
 *  trailing slash, no ssh form. */
export function parseGithubRepositoryUrl(url: string): { owner: string; repo: string } | null {
  const m = GITHUB_URL_RE.exec(url.trim());
  if (!m) return null;
  const [, owner, repo] = m;
  if (repo.endsWith(".git") || owner === "." || owner === ".." || repo === "." || repo === "..") return null;
  return { owner, repo };
}

export type MountPathResult = { path: string } | { error: string };

/**
 * Root a caller's mount path under the working directory and normalize it:
 * `/data.csv` → `/workspace/data.csv`, `data.csv` → `/workspace/data.csv`,
 * a path already under `/workspace/` stays where it is, `.` / `..` and
 * repeated slashes collapse, a trailing slash is dropped. A `..` that would
 * climb above the working directory, or a result equal to it, is an escape.
 */
export function normalizeMountPath(raw: string): MountPathResult {
  const trimmed = raw.trim();
  const rooted = trimmed === WORKSPACE_ROOT || trimmed.startsWith(`${WORKSPACE_ROOT}/`);
  const relative = rooted ? trimmed.slice(WORKSPACE_ROOT.length) : trimmed;
  const escape = { error: `mount path "${raw}" escapes ${WORKSPACE_ROOT}/` };
  const parts: string[] = [];
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return escape;
      parts.pop();
      continue;
    }
    if (part.includes("\0")) return escape;
    parts.push(part);
  }
  if (parts.length === 0) return escape;
  return { path: `${WORKSPACE_ROOT}/${parts.join("/")}` };
}

/** The path a resource lands at when the caller names none. */
export function defaultMountPath(resource: SessionResourceParam): string {
  if (resource.type === "file") return `${WORKSPACE_ROOT}/${resource.file_id}`;
  if (resource.type === "memory_store") return `${MEMORY_MOUNT_ROOT}/${resource.memory_store_id}`;
  const parsed = parseGithubRepositoryUrl(resource.url);
  return `${WORKSPACE_ROOT}/${parsed?.repo ?? "repository"}`;
}

export type MountPathResultMemory = { path: string } | { error: string };

// Linux PATH_MAX is 4096 including the terminating NUL. A mounted memory
// file adds at most 1024 bytes of relative path. The Pod stages both the
// store directory and each file with `.<pid>.part` (13 bytes each).
const MAX_MEMORY_MOUNT_PATH_BYTES = 4095 - 1024 - 2 * 13;
const MAX_FILESYSTEM_COMPONENT_BYTES = 255;
const MAX_STAGED_COMPONENT_BYTES = MAX_FILESYSTEM_COMPONENT_BYTES - 13;
const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

/** Root a caller's memory-store mount path under /mnt/memory/ and normalize it. */
export function normalizeMemoryMountPath(raw: string): MountPathResultMemory {
  const trimmed = raw.trim();
  const rooted = trimmed === MEMORY_MOUNT_ROOT || trimmed.startsWith(`${MEMORY_MOUNT_ROOT}/`);
  // An absolute path that doesn't start with /mnt/memory/ is rejected.
  if (trimmed.startsWith("/") && !rooted) {
    return { error: `mount path "${raw}" must be under ${MEMORY_MOUNT_ROOT}/` };
  }
  const relative = rooted ? trimmed.slice(MEMORY_MOUNT_ROOT.length) : trimmed;
  const escape = { error: `mount path "${raw}" must be under ${MEMORY_MOUNT_ROOT}/` };
  const parts: string[] = [];
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return escape;
      parts.pop();
      continue;
    }
    if (part.includes("\\") || part.includes("\0")) return escape;
    if (utf8Bytes(part) > MAX_FILESYSTEM_COMPONENT_BYTES) {
      return { error: `mount path "${raw}" contains a component over ${MAX_FILESYSTEM_COMPONENT_BYTES} bytes` };
    }
    parts.push(part);
  }
  if (parts.length === 0) return escape;
  if (parts.length > MAX_MEMORY_MOUNT_COMPONENTS) {
    return { error: `mount path "${raw}" exceeds ${MAX_MEMORY_MOUNT_COMPONENTS} components` };
  }
  // The Pod stages the whole store as `<last component>.<pid>.part` before
  // renaming it into place, so the final mount component also needs headroom.
  if (utf8Bytes(parts[parts.length - 1]) > MAX_STAGED_COMPONENT_BYTES) {
    return { error: `mount path "${raw}" leaves no room for the Pod staging suffix` };
  }
  const path = `${MEMORY_MOUNT_ROOT}/${parts.join("/")}`;
  if (utf8Bytes(path) > MAX_MEMORY_MOUNT_PATH_BYTES) {
    return { error: `mount path "${raw}" is too long for memory files` };
  }
  return { path };
}

export function overlapError(path: string): string {
  return `\`mount_path\` overlaps another resource: ${path}`;
}

/**
 * Two resources may not share a path; a file may not be a directory of
 * anything else; two repositories may not nest. A file inside a repository's
 * checkout is allowed. Memory-store resources live under /mnt/memory/ and
 * follow the same exact-or-prefix uniqueness rule within that root.
 * Returns the offending path of the later entry.
 */
export function findMountOverlap(
  placed: ReadonlyArray<{ type: "file" | "github_repository" | "memory_store"; mount_path: string }>,
): string | null {
  for (let i = 0; i < placed.length; i += 1) {
    const a = placed[i];
    for (let j = 0; j < i; j += 1) {
      const b = placed[j];
      // memory_store lives under a different root; it cannot overlap workspace resources.
      if (a.type === "memory_store" || b.type === "memory_store") {
        if (a.type === b.type && (
          a.mount_path === b.mount_path
          || a.mount_path.startsWith(`${b.mount_path}/`)
          || b.mount_path.startsWith(`${a.mount_path}/`)
        )) return a.mount_path;
        continue;
      }
      if (a.mount_path === b.mount_path) return a.mount_path;
      const aInB = a.mount_path.startsWith(`${b.mount_path}/`);
      const bInA = b.mount_path.startsWith(`${a.mount_path}/`);
      if (aInB && b.type === "file") return a.mount_path;
      if (bInA && a.type === "file") return a.mount_path;
      if ((aInB || bInA) && a.type === "github_repository" && b.type === "github_repository") return a.mount_path;
    }
  }
  return null;
}

// Portable bundles (F67): the shapes the export operations answer and the import operations take, shared by the
// artifact, task, database and Files operations. A bundle names its format and version (`agentsky.<kind>.v1`); the
// domain answers 422 unsupported_bundle_version for a newer one, so `format` is checked there, not here. An import
// takes the exported bundle as it is, plus `request_id` (as memory import does) and an optional `session_map`.
import { z } from "zod";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const at = z.string().max(40);
const ids = z.string().min(1).max(200);

export const bundleBlob = z.object({
  sha256: sha,
  size_bytes: z.number().int().min(0),
  content_base64: z.string().optional().describe("The body, when exported inline; absent for a by-hash export"),
});

export const fileHistory = z.object({
  path: z.string().min(1).max(512),
  deleted_at: at.nullable(),
  versions: z.array(bundleBlob.extend({ created_at: at, conflict: z.boolean(), session_id: ids.nullable() })).max(10_000),
});

const sharing = z.object({ public_link: z.boolean(), sharing_policy: z.boolean(), listed_viewers: z.number().int().min(0) });

export const artifactBundle = z.object({
  format: z.string().max(64),
  exported_at: at.optional(),
  source: z.object({ artifact_id: ids, task_id: ids, universe_id: ids }),
  artifact: z.object({ name: z.string().min(1).max(200), frame_ancestors: z.array(z.string().max(300)).max(50), comments: z.unknown(), archived_at: at.nullable(), sharing }),
  revisions: z.array(z.object({
    version: z.number().int().min(1),
    entry: z.string().min(1).max(512),
    restored_from: z.number().int().min(1).nullable(),
    session_id: ids.nullable(),
    created_at: at,
    files: z.array(bundleBlob.extend({ path: z.string().min(1).max(512) })).max(10_000),
  })).min(1).max(10_000),
});

export const taskFilesBundle = z.object({
  format: z.string().max(64),
  exported_at: at.optional(),
  source: z.object({ task_id: ids, universe_id: ids.nullable() }),
  files: z.array(fileHistory).max(10_000),
});

export const databaseBundle = z.object({
  format: z.string().max(64),
  exported_at: at.optional(),
  source: z.object({ universe_id: ids }),
  keys: z.array(fileHistory).max(100_000),
});

export const filesBundle = z.object({
  format: z.string().max(64),
  exported_at: at.optional(),
  source: z.object({ universe_id: ids }),
  files: z.array(bundleBlob.extend({
    id: ids,
    name: z.string().max(1024).nullable(),
    media_type: z.string().max(200),
    kind: z.enum(["IMAGE", "VIDEO", "FILE", "AUDIO"]),
    attach_by_default: z.boolean(),
    created_at: at,
    expires_at: at.nullable(),
    deleted_at: at.nullable(),
    session_references: z.array(z.object({ session_id: ids, mount_path: z.string().max(1024) })).max(1000),
  })).max(10_000),
});

/** What every import takes besides the bundle. Re-importing the same bundle changes nothing, whatever the request_id. */
export const importFields = {
  request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).describe("Your id for this import, echoed back; a retry may reuse it"),
  session_map: z.record(ids, ids).optional().describe("Source session id → a session of this workspace, for references to keep"),
};

export const historyImportResult = { type: "object", required: ["request_id", "files", "versions_added", "unchanged", "deleted"], properties: { request_id: { type: "string" }, files: { type: "integer" }, versions_added: { type: "integer" }, unchanged: { type: "integer" }, deleted: { type: "integer" } } };

export const BUNDLE_TEACH = "Bundles carry every version oldest first. An import never carries sharing (public links, sharing policies, listed viewers); re-importing the same bundle changes nothing, a longer export of the same history appends the rest, a diverged history is 409 history_conflict, and a newer format is 422 unsupported_bundle_version.";

// Plain values shared by the operation table and the app's own hot modules.
//
// These live outside `./operations` on purpose: importing that subpath loads every group's definitions and documents, so
// a module on the session path that only needs an enum must not pull the whole table in.
import { z } from "zod";

/** The longest a single read_session call waits for the turn to finish. The cap keeps every tool call inside one
 *  ordinary HTTP request; a client that needs longer calls again with the same cursor. */
export const MCP_MAX_WAIT_SECONDS = 50;
/** Events one read_session call reads at most. A longer backlog comes back a page at a time, each with the cursor for the next. */
export const MCP_READ_PAGE_SIZE = 200;
/** Largest task file read_task_file returns or write_task_file accepts as text. */
export const MCP_MAX_FILE_BYTES = 256 * 1024;
/** The most entries one page of a task's story returns. */
export const STORY_LIMIT_MAX = 1000;
/** A workspace's stance on a plugin. */
export const PLUGIN_POLICIES = ["recommended", "default", "blocked"] as const;
/** The existing Plugin PATCH supports a toggle or a compare-and-set rollback. */
/** Answers to a plugin's `userConfig` settings, by key: a string, number or boolean; null clears a kept answer. */
export const PLUGIN_CONFIG_INPUT = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.union([z.string().max(4096), z.number(), z.boolean(), z.null()]))
  .refine((value) => Object.keys(value).length <= 16, "At most 16 settings.");

export const PLUGIN_UPDATE_FIELDS = {
  enabled: z.boolean().optional(),
  config: PLUGIN_CONFIG_INPUT.optional().describe("Answers to the plugin's settings (userConfig) by key; sensitive ones are sealed and never shown back."),
  rollback_revision: z.string().min(1).max(200).optional().describe("A saved plugin version from GET /plugins/{id}/revisions."),
  expected_revision: z.string().min(1).max(200).nullable().optional().describe("The active_revision last read. A changed plugin refuses with revision_conflict."),
};
export const pluginUpdateSchema = z.object(PLUGIN_UPDATE_FIELDS).refine((input) =>
  input.config !== undefined
    ? input.enabled === undefined && input.rollback_revision === undefined && input.expected_revision === undefined
    : input.enabled !== undefined
      ? input.rollback_revision === undefined && input.expected_revision === undefined
      : input.rollback_revision !== undefined && input.expected_revision !== undefined,
);

/** An origin an artifact may be framed by: https only, or a local http development origin. */
export const FRAME_ANCESTOR = /^(?:https:\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/;

/** What can be told by the notice tool: a person is needed, or something finished. */
export const PERSON_NOTICE_KINDS = ["needs_you", "done"] as const;

/** What a person can answer from a notification. */
export const NOTICE_ACTION_IDS = ["allow", "deny", "reply"] as const;

export const createWebhookEndpointSchema = z.object({ url: z.string().min(1).max(2048), events: z.array(z.string().min(1)).min(1).max(32) });
export const patchWebhookEndpointSchema = z.object({ url: z.string().min(1).max(2048).optional(), events: z.array(z.string().min(1)).min(1).max(32).optional(), status: z.enum(["active", "disabled"]).optional() });

const LABEL = z.string().max(60).optional();
export const putModelSubscriptionSchema = z.object({ credential: z.string().min(1).max(100_000), label: LABEL });
export const addModelSubscriptionSchema = z.object({ credential: z.string().min(1).max(100_000), label: LABEL, provider: z.enum(["anthropic", "openai", "cursor", "xai", "meta"]) });
export const patchModelSubscriptionSchema = z.object({ useForNewAgents: z.boolean().optional(), label: LABEL });
export const beginModelSubscriptionLoginSchema = z.object({ accountId: z.string().min(1).optional(), label: LABEL });
export const modelSubscriptionLoginCodeSchema = z.object({ code: z.string().min(1).max(1024) });

/** The delivery ladder, lowest first. An item stands at the highest stage its evidence proves. */
export const TRACKING_STAGES = ["planned", "in_progress", "awaiting_merge", "merged", "live", "closed"] as const;
export type TrackingStage = (typeof TRACKING_STAGES)[number];

const httpsUrl = z.string().max(2000).refine((value) => value.startsWith("https://"), "links must be https");

/** What a writer may say about one item. Everything but `id` is left as it stands when omitted. */
export const trackingItemWriteSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "id is lowercase letters, digits and hyphens"),
  title: z.string().trim().min(1).max(200).optional(),
  lane: z.string().trim().min(1).max(60).optional(),
  stage: z.enum(TRACKING_STAGES).optional(),
  needs_you: z.boolean().optional(),
  ask: z.string().trim().max(500).nullable().optional(),
  stuck: z.boolean().optional(),
  now: z.string().trim().max(1000).nullable().optional(),
  gap: z.string().trim().max(1000).nullable().optional(),
  owner: z.string().trim().max(200).nullable().optional(),
  links: z.array(z.object({ label: z.string().trim().min(1).max(100), url: httpsUrl }).strict()).max(20).optional(),
  verified: z.boolean().optional(),
  proof: z.string().trim().min(1).max(1000).optional(),
}).strict();
export type TrackingItemWrite = z.infer<typeof trackingItemWriteSchema>;

// The arguments of the Library sharing tools. Shared with the MCP server that validates their results.
const sourceId = z.string().min(1).max(1024);
export const LIBRARY_FILE_REF = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent_prompt"), agentId: z.string().min(1).max(200).regex(/^[a-zA-Z0-9_-]+$/) }).strict(),
  z.object({ kind: z.literal("file"), fileId: sourceId, sessionId: sourceId.optional() }).strict(),
  z.object({ kind: z.literal("task_file"), taskId: sourceId, path: sourceId }).strict(),
  z.object({ kind: z.literal("memory_note"), storeId: sourceId, memoryId: sourceId }).strict(),
  z.object({ kind: z.literal("skill_file"), skillId: sourceId, path: sourceId }).strict(),
  z.object({ kind: z.literal("artifact"), artifactId: sourceId }).strict(),
  z.object({ kind: z.literal("platform_artifact"), artifactId: sourceId, path: sourceId.optional().describe("Exact path from the artifact manifest. DesignSystem files use the native root plus editable_files path. Omit only to share the entire artifact entry.") }).strict(),
]);
export const LIBRARY_LINK_WORKSPACE = z.string().min(1).max(200).optional().describe("The team audience for this link. The original file stays in place and its owner's access is checked on every read. Omit for private/public-only sharing; never inferred from the MCP connection.");
export const LIBRARY_LINK_REVISION = z.number().int().nonnegative();
export const LIBRARY_LINK_ACCESS = z.enum(["none", "view", "edit"]);
export const SHARED_LIBRARY_TOKEN = z.string().length(43).regex(/^[A-Za-z0-9_-]{43}$/).describe("The 43-character token in the Library shared/public URL, without the URL prefix.");
export const SHARED_LIBRARY_SAVE_FIELDS = {
  revision: z.string().min(1).describe("Opaque native source revision returned by read_shared_library_file; stale revisions fail."),
  text: z.string().optional(), html: z.string().optional(), office: z.string().optional().describe("Native Office bytes as base64"),
  docx: z.string().optional().describe("Native Word bytes as base64"), restoreRevision: z.string().min(1).optional(), requestId: z.string().uuid().optional(),
};

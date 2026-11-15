import { z } from "zod";

/**
 * What `show` can put in a session's right panel: an artifact, and every view the shared display map
 * (ts/packages/uikit-components/src/display-map.ts) marks with a `show` kind. A test holds the two equal, so a view
 * cannot be showable on one surface and unknown to the API.
 */
export const SHOW_KINDS = ["artifact", "browser", "pull_request", "changes", "story", "schedules", "notes", "status_update", "background_tasks", "files"] as const;
export type ShowKind = (typeof SHOW_KINDS)[number];

/** What each kind shows, in the words the API, MCP and CLI help use. */
export const SHOW_KIND_WORDS: Readonly<Record<ShowKind, string>> = {
  artifact: "an artifact by id",
  browser: "the session's browser",
  pull_request: "a pull request by url",
  changes: "the changes",
  story: "the story",
  schedules: "the automations",
  notes: "the notes",
  status_update: "the status board",
  background_tasks: "the background tasks",
  files: "the shared files",
};

/** The surfaces that have a panel for each kind. The API says which, so `shown` never claims a pane a surface does not have. */
export const SHOW_OPENS_ON: Readonly<Record<ShowKind, readonly ("web" | "mac")[]>> = Object.fromEntries(
  SHOW_KINDS.map((kind): [ShowKind, readonly ("web" | "mac")[]] => [kind, ["web", "mac"]]),
) as Record<ShowKind, readonly ("web" | "mac")[]>;

const id = z.string().min(1).max(200);
const bare = <K extends ShowKind>(kind: K) => z.object({ kind: z.literal(kind) }).strict();

export const showResourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("artifact"), id, version: z.number().int().positive().optional() }).strict(),
  z.object({ kind: z.literal("pull_request"), url: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/) }).strict(),
  bare("browser"),
  bare("changes"),
  bare("story"),
  bare("schedules"),
  bare("notes"),
  bare("status_update"),
  bare("background_tasks"),
  bare("files"),
]);
export type ShowResource = z.infer<typeof showResourceSchema>;

/** The body of a request to show something. `request_id` makes a retry one request. */
export const showRequestSchema = z.object({
  resource: showResourceSchema,
  request_id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/).optional(),
}).strict();

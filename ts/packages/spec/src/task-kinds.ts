/** The 14 task kinds: what kind of work a session's task asked for.
 *  Declared by a caller on session create, or judged by the platform classifier.
 *  The list is stable; a kind splits only when data shows it is too broad. */
export const TASK_KINDS = [
  { id: "coding", label: "Coding" },
  { id: "data", label: "Data" },
  { id: "research", label: "Research" },
  { id: "writing", label: "Writing" },
  { id: "browser", label: "Browser" },
  { id: "comms", label: "Communications" },
  { id: "design", label: "Design" },
  { id: "media", label: "Media" },
  { id: "docs", label: "Documentation" },
  { id: "qa", label: "QA" },
  { id: "planning", label: "Planning" },
  { id: "ops", label: "Operations" },
  { id: "analysis", label: "Analysis" },
  { id: "other", label: "Other" },
] as const;

export type TaskKindId = (typeof TASK_KINDS)[number]["id"];

/** All valid task kind ids as a Set, for O(1) membership checks. */
export const TASK_KIND_SET: ReadonlySet<string> = new Set(TASK_KINDS.map((k) => k.id));

export function isTaskKindId(value: string): value is TaskKindId {
  return TASK_KIND_SET.has(value);
}

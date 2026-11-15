// sky task story — what happened in one task and who did it (GET /tasks/{id}/story), one page or every page.
import { api } from "./api.js";

export type StoryActor =
  | { kind: "person"; user_id: string | null; name: string | null }
  | { kind: "agent"; session_id: string; agent_type: string }
  | { kind: "key"; key_id: string; name: string | null }
  | { kind: "guest" }
  | { kind: "platform" };

export type StoryEntry = {
  id: string;
  at: string;
  kind: string;
  session_id: string | null;
  actor: StoryActor;
  text: string | null;
  detail: Record<string, unknown>;
};

export type TaskStory = {
  task_id: string;
  title: string | null;
  sessions: Array<{ id: string; role: string; agent_type: string; llm: string; consumed_cost: { amount_usd: string } | null; visibility: string }>;
  people: Array<{ user_id: string; name: string }>;
  entries: StoryEntry[];
  order?: "asc" | "desc";
  next_cursor?: string | null;
  truncated: boolean;
};

export type StoryOptions = { limit?: number; bySession?: boolean; order?: "asc" | "desc"; cursor?: string };

export async function getTaskStory(taskRef: string, opts: StoryOptions = {}): Promise<TaskStory> {
  const query = new URLSearchParams();
  if (opts.limit !== undefined) query.set("limit", String(opts.limit));
  if (opts.bySession) query.set("by", "session");
  if (opts.order) query.set("order", opts.order);
  if (opts.cursor) query.set("cursor", opts.cursor);
  const suffix = query.size ? `?${query}` : "";
  return (await api<{ story: TaskStory }>("GET", `/tasks/${encodeURIComponent(taskRef)}/story${suffix}`)).story;
}

/** Every page of a story in one order, as each arrives; a page per request, so the whole story is never held at once. */
export async function* storyPages(taskRef: string, opts: Omit<StoryOptions, "cursor"> & { order: "asc" | "desc" }): AsyncGenerator<TaskStory> {
  let cursor: string | undefined;
  do {
    const page = await getTaskStory(taskRef, { ...opts, cursor });
    yield page;
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
}

/** Who did it, as one word or name. */
export function actorLabel(actor: StoryActor): string {
  if (actor.kind === "person") return actor.name ?? "someone";
  if (actor.kind === "agent") return actor.agent_type;
  if (actor.kind === "key") return actor.name ?? "workspace key";
  return actor.kind;
}

const VERBS: Record<string, string> = {
  "session.started": "started",
  "tool.call": "ran",
  "request.asked": "asked",
  "request.answered": "answered",
  decision: "decided",
  outcome: "recorded",
  mention: "mentioned",
  assignment: "assigned",
  "file.changed": "wrote",
  "artifact.published": "published",
  "artifact.comment": "commented",
  "connector.call": "called",
  "meeting.recorded": "recorded a meeting",
  "result.obtained": "obtained",
  "file.stored": "stored",
};

function verbOf(entry: StoryEntry): string {
  if (entry.kind === "message") return "said";
  if (entry.detail.email) return "attached an email thread";
  if (entry.kind === "tool.call") return `ran ${String(entry.detail.tool_name ?? "a tool")}`;
  return VERBS[entry.kind] ?? entry.kind;
}

function statusOf(entry: StoryEntry): string {
  const status = entry.detail.status;
  if (typeof status === "number") return ` (${status})`;
  if (entry.kind === "tool.call" && typeof status === "string" && status !== "ok") return ` (${status})`;
  return "";
}

/** One entry as one terminal line: time, who, what, and its text. */
export function renderStoryEntry(entry: StoryEntry): string {
  const text = entry.kind === "tool.call" && entry.text === entry.detail.tool_name ? null : entry.text;
  return `${entry.at.slice(0, 16).replace("T", " ")}  ${actorLabel(entry.actor)} ${verbOf(entry)}${text ? `: ${text}` : ""}${statusOf(entry)}`;
}

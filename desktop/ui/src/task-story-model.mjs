import { t } from "./i18n.mjs";
const HARNESSES = { claude_code: "Claude Code", codex: "Codex", hermes: "Hermes", openclaw: "OpenClaw", opencode: "OpenCode", gemini_cli: "Gemini CLI" };
const PEOPLE_KINDS = new Set(["mention", "assignment", "request.asked", "request.answered", "decision", "outcome"]);
const DECISIONS = { adopt: t("adopted the result"), rerun: t("asked for a rerun"), revise: t("asked for a revision"), discard: t("discarded the result"), vote: "voted" };
const GITHUB = {
  "github.pr_opened": t("opened a pull request"), "github.pr_merged": t("merged a pull request"), "github.pr_closed": t("closed a pull request"),
  "github.pr_reopened": t("reopened a pull request"), "github.check_completed": t("finished checks"),
};
const CONTEXT_TOOLS = { search_context: t("searched the workspace"), read_context: t("read from the workspace") };
const WEB = "https://agentsky.dev";

/** The filters the story offers, in order. */
export const STORY_FILTERS = [
  { id: "all", label: t("Everything") },
  { id: "messages", label: t("Messages") },
  { id: "people", label: t("People") },
  { id: "work", label: t("Work") },
];

/** A harness id as people read it. */
export function harnessName(agentType) {
  const id = String(agentType ?? "").toLowerCase();
  return HARNESSES[id] ?? (id.split(/[_-]/).filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(" ") || t("Agent"));
}

/** Who did it: a person by name, an agent by harness, a workspace key, a guest or AgentSky itself. */
export function actorName(actor) {
  if (actor?.kind === "person") return actor.name || t("Someone");
  if (actor?.kind === "external") return actor.name || t("External participant");
  if (actor?.kind === "agent") return harnessName(actor.agent_type);
  if (actor?.kind === "key") return actor.name || t("Workspace key");
  if (actor?.kind === "guest") return t("Guest");
  return "AgentSky";
}

/** What an entry did, after the actor's name; null for a message, whose text is the line. A kind not listed here is
 *  named by the kind itself, so a new kind of event shows without a change here. */
export function entryAction(entry, people) {
  const d = entry.detail ?? {};
  const person = (key) => (typeof d[key] === "string" && people.get(d[key])) || "someone";
  switch (entry.kind) {
    case "message": return null;
    case "session.started": return d.role === "helper" ? t("started a helper") : d.role === "handoff" ? t("handed off to a new chat") : t("started this task");
    case "tool.call": return t(d.status === "error" ? "ran {tool}, which failed" : "ran {tool}", { tool: typeof d.tool_name === "string" ? d.tool_name : t("a tool") });
    case "request.asked": return d.request_kind === "approval" ? t("asked for approval") : d.request_kind === "connect_app" ? t("asked to connect an app") : d.request_kind === "spend" ? t("asked to confirm a price") : t("asked");
    case "request.answered": return t("answered");
    case "decision":
      if (d.kind === "did_the_job") return d.value === false ? t("said it did not do the job") : t("said it did the job");
      if (d.kind === "approve") return d.value === false ? t("declined") : t("approved");
      return DECISIONS[d.kind] ?? t("decided");
    case "outcome": return t("recorded an outcome: {outcome}", { outcome: String(d.kind ?? "").replace(/_/g, " ") });
    case "mention": return t("mentioned {person}", { person: person("target_user_id") });
    case "assignment": return t("assigned this to {person}", { person: person("assignee_user_id") });
    case "file.changed": return d.email ? t("attached an email thread") : d.conflict === true ? t("changed a file someone else had changed") : t("changed a file");
    case "artifact.published": return typeof d.version === "number" ? t("published version {version}", { version: d.version }) : t("published");
    case "artifact.comment": return t("commented");
    case "connector.call": return t("used {app}", { app: typeof d.app_name === "string" ? d.app_name : typeof d.host === "string" ? d.host : t("an app") });
    case "meeting.recorded": return t("recorded a meeting");
    case "result.obtained":
      if (d.tool === "connector") return t("used {app}", { app: typeof d.app === "string" ? d.app : typeof d.host === "string" ? d.host : t("an app") });
      return CONTEXT_TOOLS[d.tool] ?? t("got a result");
    case "file.stored": return t("stored a file");
    case "memory.version_created": return t("changed memory");
    case "handoff.requested": return t("asked for a handoff");
    case "github.check_completed": return typeof d.conclusion === "string" ? t("finished checks: {conclusion}", { conclusion: d.conclusion.replace(/_/g, " ") }) : GITHUB[entry.kind];
    default: return GITHUB[entry.kind] ?? String(entry.kind ?? "").replace(/[._]+/g, " ");
  }
}

/** The links an entry offers: the full stored result it read (opened on the web, signed in), or the pull request it is about. */
export function entryLinks(entry, sessionId) {
  const d = entry.detail ?? {};
  const links = [];
  if (typeof d.event_id === "string" && typeof d.bodies?.response === "string") {
    links.push({ label: t("Full result"), url: `${WEB}/api/sessions/${encodeURIComponent(sessionId)}/task-story/bodies/${encodeURIComponent(d.event_id)}?part=response` });
  }
  if (typeof d.html_url === "string" && /^https:\/\/github\.com\//.test(d.html_url)) links.push({ label: t("Open on GitHub"), url: d.html_url });
  return links;
}

/** The story with an older page (newest first, as the shell answers it) put before its entries; nothing shown twice. */
export function withOlder(story, older) {
  const shown = new Set(story.entries.map((entry) => entry.id));
  const earlier = [...older.entries].reverse().filter((entry) => !shown.has(entry.id));
  const named = new Map([...(older.people ?? []), ...(story.people ?? [])].map((person) => [person.user_id, person]));
  return { ...story, people: [...named.values()], entries: [...earlier, ...story.entries], next_cursor: older.next_cursor ?? null };
}

/** The line under the actor: the message, the tool call's summary, the question, the file, the artifact, or the app call's method, host and status. */
export function entryText(entry) {
  const d = entry.detail ?? {};
  if (entry.kind === "tool.call") return entry.text === d.tool_name ? null : entry.text ?? null;
  if (entry.kind === "connector.call") return [d.method, d.host, typeof d.status === "number" ? String(d.status) : null].filter((part) => typeof part === "string" && part).join(" · ") || null;
  if (entry.kind === "artifact.comment" && typeof d.name === "string") return entry.text ? `${d.name}: ${entry.text}` : d.name;
  return entry.text ?? null;
}

/** The glyph an entry is drawn with. */
export function entryIcon(entry) {
  if (entry.kind === "message") return entry.actor?.kind === "agent" ? "lucide-bot" : "lucide-message-square";
  if (entry.detail?.email) return "lucide-mail";
  if (String(entry.kind).startsWith("github.")) return "lucide-git-pull-request";
  return {
    "tool.call": "lucide-terminal", "result.obtained": "plug", "file.stored": "lucide-file-text",
    "session.started": "lucide-git-branch", "request.asked": "lucide-circle-help", "request.answered": "lucide-message-square",
    decision: "lucide-check", outcome: "lucide-check", mention: "lucide-user", assignment: "lucide-user", "file.changed": "lucide-file-text",
    "artifact.published": "lucide-package-open", "artifact.comment": "lucide-message-square", "connector.call": "plug", "meeting.recorded": "lucide-video",
  }[entry.kind] ?? "lucide-history";
}

/** Whether an entry is under a filter. Work is what agents and tools produced. */
export function inFilter(entry, filter) {
  if (filter === "messages") return entry.kind === "message";
  if (filter === "people") return PEOPLE_KINDS.has(entry.kind);
  if (filter === "work") return entry.kind !== "message" && !PEOPLE_KINDS.has(entry.kind);
  return true;
}

/** Entries grouped by calendar day, oldest first. */
export function storyDays(entries, locale) {
  const days = [];
  for (const entry of entries) {
    const at = new Date(entry.at);
    const day = Number.isNaN(at.getTime()) ? "" : at.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
    const last = days[days.length - 1];
    if (last && last.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

/** One line about who took part and what the task has cost so far. */
export function storySummary(story) {
  const people = story.people?.length ?? 0;
  const sessions = story.sessions?.length ?? 0;
  const priced = (story.sessions ?? []).filter((session) => session.consumed_cost);
  const total = priced.reduce((sum, session) => sum + Number(session.consumed_cost.amount_usd || 0), 0);
  return [people === 1 ? t("1 person") : t("{count} people", { count: people }), sessions === 1 ? t("1 agent") : t("{count} agents", { count: sessions }), priced.length ? t("{amount} so far", { amount: `$${total.toFixed(2)}` }) : null].filter(Boolean).join(" · ");
}

/** The story as the shell returned it, keeping only well-formed entries; null when there is none. */
export function readStory(answer) {
  const story = answer?.offered ? answer.story : null;
  if (!story || typeof story.task_id !== "string" || !Array.isArray(story.entries)) return null;
  return {
    ...story,
    sessions: Array.isArray(story.sessions) ? story.sessions : [],
    people: Array.isArray(story.people) ? story.people : [],
    entries: story.entries.filter((entry) => typeof entry?.id === "string" && typeof entry.at === "string" && typeof entry.actor?.kind === "string"),
    next_cursor: typeof story.next_cursor === "string" ? story.next_cursor : null,
  };
}

/** Read the related-work page without promoting inferred events into confirmed history. */
export function readGraph(answer) {
  if (!answer?.offered || !Array.isArray(answer.graph?.data)) return null;
  return {
    task_id: answer.graph.task_id,
    data: answer.graph.data.filter((row) => typeof row?.event?.id === "string" && typeof row.event.occurred_at === "string"
      && ["inferred", "confirmed"].includes(row.link?.kind)),
    next_cursor: typeof answer.graph.next_cursor === "string" ? answer.graph.next_cursor : null,
  };
}

/** Keep later related pages in order and deduplicate a retried page. */
export function withRelatedPage(current, next) {
  const rows = new Map(current.data.map((row) => [row.event.id, row]));
  for (const row of next.data) rows.set(row.event.id, row);
  return { ...current, data: [...rows.values()], next_cursor: next.next_cursor };
}

/** A compact association label; the score is a heuristic, not a probability. */
export function associationLabel(link) {
  if (link?.kind === "confirmed") return t("Confirmed");
  return Number(link?.confidence) < 0.5 ? t("Maybe related") : t("Probably related");
}

/** Explain the stored evidence without inventing a relationship from its title or time. */
export function associationReasons(link) {
  const reasons = (Array.isArray(link?.evidence) ? link.evidence : []).flatMap((item) => typeof item?.reason === "string"
    ? [`${item.reason}${Number(item.shared_tasks) > 2 ? t(" · Used in {count} tasks", { count: item.shared_tasks }) : ""}`] : []);
  if (typeof link?.confidence === "number" && Number.isFinite(link.confidence)) reasons.push(t("Association score {score}", { score: link.confidence.toFixed(2) }));
  return reasons;
}

/** Render a graph event through the same Story row vocabulary. */
export function relatedEntry(row, story) {
  const event = row.event;
  const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
  const actor = { ...event.actor };
  if (actor.kind === "person") actor.name = story?.people?.find((person) => person.user_id === actor.user_id)?.name;
  if (actor.kind === "agent") actor.agent_type = story?.sessions?.find((session) => session.id === event.session_id)?.agent_type;
  if (actor.kind === "external" && typeof payload.sender_name === "string") actor.name = payload.sender_name;
  const text = [payload.subject, payload.text, payload.name, payload.path].find((value) => typeof value === "string" && value);
  return { id: event.id, at: event.occurred_at, kind: event.kind === "communication.message" ? "message" : event.kind, session_id: event.session_id, actor,
    text: text ? text.slice(0, 600) : null, detail: payload };
}

/** The first readable body offered by an event, including payloads stored out of line. */
export function relatedBody(row) {
  const event = row.event;
  const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
  const roles = new Set((Array.isArray(event.objects) ? event.objects : []).filter((object) => object.type === "sha256").map((object) => object.role));
  const bodies = Array.isArray(payload.bodies) ? payload.bodies : [];
  for (const body of bodies) if (typeof body.role === "string") roles.add(body.role);
  if (payload.body?.sha256) roles.add("response");
  if (payload.request_body?.sha256) roles.add("request");
  const part = ["body", "response", "file", "raw", "request"].find((role) => roles.has(role))
    ?? [...roles].find((role) => /^attachment:\d+$/.test(role)) ?? (event.payload_sha256 ? "payload" : null);
  if (!part) return null;
  const body = bodies.find((item) => item.role === part);
  return { eventId: event.id, part, mediaType: body?.media_type ?? "text/plain" };
}

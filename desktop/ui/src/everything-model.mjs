import { translator, t } from "./i18n.mjs";
/** The sections an Everything search groups hits into, in the order the palette shows them. */
export const EVERYTHING_GROUPS = [
  { group: "chats", label: t("Chats"), sources: ["sessions", "imports"] },
  { group: "traces", label: t("Trace library"), sources: ["traces"] },
  { group: "messages", label: t("Messages"), sources: ["messages"] },
  { group: "artifacts", label: t("Files"), sources: ["artifacts"] },
  { group: "memory", label: t("Memory"), sources: ["memory", "notes"] },
  { group: "files", label: t("Workspace Drive"), sources: ["files"] },
  { group: "meetings", label: t("Meeting notes"), sources: ["meetings"] },
  { group: "skills", label: t("Skills"), sources: ["skills"] },
  { group: "agents", label: t("Agents"), sources: ["agents"] },
  { group: "docs", label: t("Help"), sources: ["docs"] },
];

/** The label saved memory and stored messages carry: they are always the person's own, whichever workspace is searched. */
export const PERSONAL_LABEL = "Only you";

const SOURCE_LABELS = {
  sessions: "chats", imports: "imported chats", traces: "trace library", messages: "mail and chat messages", artifacts: "artifacts", memory: "memory",
  notes: "memory notes", files: "Workspace Drive", meetings: "meeting notes", skills: "skills", agents: "agents", docs: "help",
};
const PLAYGROUND = /^\/playground\/([^/?#]+)/;

const groupOf = (source) => EVERYTHING_GROUPS.find((entry) => entry.sources.includes(source))?.group ?? "chats";

function openOf(hit) {
  if (hit.ref?.kind !== "session_message" || !hit.citation) return { kind: "reader", ref: hit.ref };
  let url;
  try { url = new URL(hit.citation); } catch { return { kind: "reader", ref: hit.ref }; }
  const thread = url.pathname.match(PLAYGROUND)?.[1];
  return thread ? { kind: "thread", id: decodeURIComponent(thread), messageId: hit.ref.messageId } : { kind: "reader", ref: hit.ref };
}

/**
 * Palette rows for every hit read so far, grouped by section in display order, one row per hit. A chat that is a
 * thread of this app opens that thread; everything else — the trace library, imported chats, artifacts, memory and a
 * chat that only exists on the platform — opens in the reader.
 */
export function everythingRows(hits, workspace) {
  const rows = hits.map((hit) => ({
    key: `${hit.source}:${hit.id}`,
    group: groupOf(hit.source),
    title: hit.title,
    workspace: hit.source === "memory" || hit.source === "messages" ? PERSONAL_LABEL : workspace,
    snippet: hit.snippet ?? "",
    location: hit.path ? `${hit.path}${hit.line ? `:${hit.line}` : ""}` : null,
    ref: hit.ref,
    line: hit.line,
    open: openOf(hit),
  }));
  const seen = new Set();
  return EVERYTHING_GROUPS.flatMap(({ group }) => rows.filter((row) => row.group === group))
    .filter((row) => (seen.has(row.key) ? false : (seen.add(row.key), true)));
}

/**
 * The notice a search owes the reader when it did not see everything: which sources failed or were only partly
 * searched. Null when every source answered in full.
 */
export function coverageNotice(sources = [], t = translator("en")) {
  const failed = sources.filter((source) => source.status === "failed").map((source) => t(SOURCE_LABELS[source.source] ?? source.source));
  const partial = sources.filter((source) => source.status === "partial").map((source) => t(SOURCE_LABELS[source.source] ?? source.source));
  if (!failed.length && !partial.length) return null;
  const parts = [
    failed.length ? t("Couldn't search {sources}", { sources: failed.join(", ") }) : null,
    partial.length ? t(failed.length ? "only part of {sources} could be searched" : "Only part of {sources} could be searched", { sources: partial.join(", ") }) : null,
  ].filter(Boolean);
  return t("{details}. Results may be incomplete.", { details: parts.join("; ") });
}

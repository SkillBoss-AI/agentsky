/**
 * The Session overview: the right panel's one page, and what `GET /sessions/{id}/overview` answers. The server sends
 * the sections with their facts; this module decides the order, how many rows a section shows, each row's words and
 * its one mark, and what a row opens. The web and the Mac both draw from it. No imports:
 * desktop/ui/scripts/sync-web-session-overview.js copies this file to the Mac.
 */

/**
 * The sections, in the order every Session shows them, as Claude Code's session panel: what waits on a person, where
 * the work happens, what it produced, what it changed, and what runs in the background. A section with nothing in it
 * is left out. The goal and the progress are in the conversation already, so the overview does not repeat them.
 */
export const OVERVIEW_SECTIONS = ["needs_you", "environments", "outputs", "changes", "runs"] as const;
export type OverviewSectionId = (typeof OVERVIEW_SECTIONS)[number];
/**
 * Everything the operation answers with: the five sections, plus the people (drawn as avatars only when more than one
 * person is in the Session) and the spend (one quiet line at the foot). A plugin shows only under Needs you, and only
 * while it needs a sign-in.
 */
export const OVERVIEW_ANSWERED = [...OVERVIEW_SECTIONS, "members_plugins", "spend"] as const;
/** One thing waiting on a person. `message_id` is the card in the conversation, when it has one. */
export type OverviewNeedRow = {
  id: string;
  kind: "confirmation" | "question" | "sign_in" | "spend" | "browser_handoff" | "credential" | "wallet";
  text: string;
  subject: string | null;
  session_id: string;
  message_id: string | null;
};
/**
 * One run that has not finished: which agent, which engine, whose model, on which machine and in which environments.
 * `machine` is the run's own (its binding to a pod or a Mac); null before it has one. `engine`, `model` and
 * `model_source` are its session's. `environments` are ids of rows in the Environments section: the record does not
 * say which of its Session's environments one run used, so every run of a session lists that session's.
 */
export type OverviewRunRow = {
  id: string;
  session_id: string;
  agent: string | null;
  engine: string;
  model: string;
  model_source: "wallet" | "account";
  model_source_name: string | null;
  machine: { kind: "cloud" | "mac"; name: string | null } | null;
  environments: string[];
  state: "running" | "queued";
  started_at: string;
};

/** One finished run of the Session, listed under the running ones when the Runs section is opened: how it ended. */
export type OverviewFinishedRunRow = Omit<OverviewRunRow, "state"> & { state: "done" | "failed" | "stopped" };
/** One environment the Session works in, from what is bound to its sessions: a pod, a cloud browser, a Mac folder. */
export type OverviewEnvironmentRow = {
  id: string;
  kind: "cloud" | "mac" | "browser";
  /** The environment's own name: the saved configuration, or the Mac folder's label. */
  name: string | null;
  machine: string | null;
  repo: string | null;
  branch: string | null;
  session_id: string;
  take_over: "browser" | "terminal" | null;
};
export type OverviewOutputRow = { id: string; kind: "file" | "page"; name: string; display_kind: string; path: string | null; artifact_id: string | null; version: number | null };
export type OverviewChangeRow = {
  id: string;
  kind: "pull_request" | "working_tree";
  title: string;
  url: string | null;
  repo: string | null;
  state: "open" | "merged" | "closed" | null;
  additions: number | null;
  deletions: number | null;
  checks: { passed: number; total: number } | null;
};
export type OverviewMemberRow = { id: string; kind: "person" | "agent" | "plugin"; name: string; online: boolean; needs_sign_in: boolean };
export type OverviewSpendRow = { id: "model" | "machine" | "plugins"; amount_usd: string };

export type OverviewSection =
  | { id: "needs_you"; rows: OverviewNeedRow[] }
  | { id: "runs"; rows: OverviewRunRow[]; finished: number; finished_rows?: OverviewFinishedRunRow[] }
  | { id: "environments"; rows: OverviewEnvironmentRow[] }
  | { id: "outputs"; rows: OverviewOutputRow[] }
  | { id: "changes"; rows: OverviewChangeRow[] }
  | { id: "members_plugins"; rows: OverviewMemberRow[] }
  | { id: "spend"; rows: OverviewSpendRow[]; total_usd: string };

/** What `GET /sessions/{id}/overview` answers. `context_percent` is present only when the context is nearly full. */
export type SessionOverview = { session_id: string; title: string | null; sections: OverviewSection[]; context_percent?: number };

/** The rows a section shows before the rest go behind "more". */
export const OVERVIEW_ROW_CAP: Record<OverviewSectionId | typeof ARTIFACTS_SECTION, number> = { needs_you: 5, environments: 5, outputs: 5, artifacts: 5, changes: 5, runs: 5 };

/**
 * The section the apps add from the conversation's own list of saved results, after what the Session produced: every
 * result the chat's turns saved, newest first, each opening in the panel.
 */
export const ARTIFACTS_SECTION = "artifacts";
export const ARTIFACTS_TITLE = "Files";
/** One saved result of the conversation, as the Artifacts section lists it. */
export type OverviewArtifact = { artifactId: string; name: string; version: number | null; publishedAt: string };

/** The context is shown from this share used; below it the overview says nothing about it. */
export const CONTEXT_NEARLY_FULL = 85;

export const OVERVIEW_SECTION_TITLES: Record<OverviewSectionId, string> = {
  needs_you: "Needs you",
  environments: "Environment",
  outputs: "Outputs",
  changes: "Changes",
  runs: "Runs",
};

export const OVERVIEW_COPY = {
  title: "Session overview",
  back: "Overview",
  more: "{count} more",
  less: "Show less",
  finished: "{count} finished",
  olderRuns: "Older runs are in the story",
  loading: "Loading the overview",
  failed: "Couldn't load the summary. Try again.",
  retry: "Try again",
  empty: "Nothing here yet. Send a message to start.",
  context: "Context {percent}% full",
  /** The one button on every Needs-you row: it takes the person to what waits on them. */
  view: "View",
  spend: "This session: {amount}",
  people: "{count} people in this session",
} as const;

/** The detail a row opens: a view of the panel, the card in the conversation, or a page outside it. */
export type OverviewOpen =
  | { to: "story" }
  | { to: "background_tasks" }
  | { to: "files"; path?: string | null; artifact_id?: string | null; version?: number | null }
  | { to: "artifact"; artifact_id: string; version: number | null }
  | { to: "code"; url?: string | null }
  | { to: "browser"; session_id: string }
  | { to: "terminal"; session_id: string }
  | { to: "conversation"; session_id: string; message_id: string | null }
  | { to: "settings"; tab: "members" | "plugins" | "billing" }
  | { to: "receipts" };

/** The one mark at a row's end. `stop` and `go` and `take_over` are controls; the rest are read. */
export type OverviewMark = {
  kind: "go" | "stop" | "open" | "take_over" | "type" | "checks";
  label: string;
  tone: "default" | "info" | "success" | "warning" | "danger";
};

export type OverviewRowView = {
  id: string;
  /** A glyph of the lucide set both apps draw. */
  icon: string;
  title: string;
  detail: string | null;
  mark: OverviewMark | null;
  open: OverviewOpen | null;
  /** Set on a running row: the run its Stop control stops. */
  stop?: { run_id: string; session_id: string };
};

export type OverviewSectionView = {
  id: OverviewSectionId | typeof ARTIFACTS_SECTION;
  title: string;
  rows: OverviewRowView[];
  /** Rows held back behind "more"; 0 when the section shows everything. */
  more: number;
  /** A line under the rows for what is finished or handled, or null. */
  collapsed: string | null;
  /** What the section's heading opens, or null. */
  open: OverviewOpen | null;
};

type Words = (text: string, values?: Record<string, string | number>) => string;

const plain: Words = (text, values) => text.replace(/\{(\w+)\}/g, (whole, name: string) => (values && name in values ? String(values[name]) : whole));

const NEED_ICONS: Record<OverviewNeedRow["kind"], string> = {
  confirmation: "lucide-shield-check",
  question: "lucide-circle-help",
  sign_in: "lucide-plug",
  spend: "lucide-wallet",
  browser_handoff: "lucide-globe",
  credential: "lucide-key-round",
  wallet: "lucide-wallet",
};

const ENVIRONMENT_WORDS: Record<OverviewEnvironmentRow["kind"], { title: string; icon: string }> = {
  cloud: { title: "Cloud environment", icon: "lucide-cloud" },
  mac: { title: "This Mac", icon: "lucide-monitor" },
  browser: { title: "Browser", icon: "lucide-globe" },
};

const OUTPUT_TYPES: Record<string, { label: string; icon: string }> = {
  "file.document": { label: "Document", icon: "lucide-file-text" },
  "file.page": { label: "Page", icon: "lucide-globe" },
  "file.pdf": { label: "PDF", icon: "lucide-file-text" },
  "file.word": { label: "Word document", icon: "lucide-file-text" },
  "file.markdown": { label: "Markdown", icon: "lucide-file-text" },
  "file.text": { label: "Text", icon: "lucide-file-text" },
  "file.sheet": { label: "Spreadsheet", icon: "lucide-file-spreadsheet" },
  "file.slides": { label: "Presentation", icon: "lucide-presentation" },
  "file.image": { label: "Image", icon: "lucide-image" },
  "file.video": { label: "Video", icon: "lucide-video" },
  "file.audio": { label: "Audio", icon: "lucide-audio-lines" },
  "file.code": { label: "Code", icon: "lucide-file-code" },
  "file.archive": { label: "Archive", icon: "lucide-file-archive" },
};

const EXTENSION_KINDS: Array<[RegExp, string]> = [
  [/\.(md|markdown)$/i, "file.markdown"],
  [/\.pdf$/i, "file.pdf"],
  [/\.(docx?|rtf)$/i, "file.word"],
  [/\.(xlsx?|csv|tsv)$/i, "file.sheet"],
  [/\.(pptx?|key)$/i, "file.slides"],
  [/\.(png|jpe?g|gif|webp|svg|avif)$/i, "file.image"],
  [/\.(mp4|mov|webm)$/i, "file.video"],
  [/\.(mp3|wav|m4a|ogg)$/i, "file.audio"],
  [/\.(zip|tar|gz|tgz)$/i, "file.archive"],
  [/\.html?$/i, "file.page"],
  [/\.(txt|log)$/i, "file.text"],
  [/\.(ts|tsx|js|jsx|mjs|py|go|rs|rb|java|c|cc|cpp|h|swift|kt|sh|sql|json|ya?ml|toml|css)$/i, "file.code"],
];

/** The display-map kind of a file by its name: `file.sheet` for `q4.xlsx`, `file.document` when the name says nothing. */
export function outputDisplayKind(name: string): string {
  return EXTENSION_KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? "file.document";
}

/** How long a run has been going: `45s`, `2m 10s`, `1h 05m`. Only a running row carries one. */
export function elapsedText(startedAt: string, now: number): string {
  const started = Date.parse(startedAt);
  if (!Number.isFinite(started)) return "";
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** An amount as a person reads it: `$1.25`, and `$0.004` for less than a cent. */
export function usdText(amount: string): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) return "$0.00";
  if (value > 0 && value < 0.01) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

const joined = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(" · ") || null;

function environmentRow(row: OverviewEnvironmentRow, t: Words): OverviewRowView {
  const words = ENVIRONMENT_WORDS[row.kind];
  const code = joined([row.repo, row.branch]);
  // The one action: take over what the person can drive (the browser, a terminal), or open what is there to read.
  const open: OverviewOpen = row.take_over === "browser" ? { to: "browser", session_id: row.session_id }
    : row.take_over === "terminal" ? { to: "terminal", session_id: row.session_id }
      : row.kind === "cloud" ? { to: "code" } : row.kind === "browser" ? { to: "browser", session_id: row.session_id } : { to: "files" };
  const title = code ?? row.name ?? t(words.title);
  // The machine the work happens on is the line under the title, once.
  const machine = row.kind === "mac" ? row.machine ?? t("This Mac") : t("Cloud");
  return {
    id: row.id,
    icon: words.icon,
    title,
    detail: title === machine ? null : joined([machine, code ? row.name : null]),
    mark: row.take_over ? { kind: "take_over", label: t("Take over"), tone: "default" } : { kind: "open", label: t("Open"), tone: "default" },
    open,
  };
}

function rowsOf(section: Extract<OverviewSection, { id: OverviewSectionId }>, t: Words, now: number, engine: (id: string) => string): OverviewRowView[] {
  switch (section.id) {
    case "needs_you":
      return section.rows.map((row) => ({
        id: row.id,
        icon: NEED_ICONS[row.kind] ?? "lucide-circle-help",
        title: row.kind === "wallet" ? t("The balance is empty. Add credits to keep going.") : row.text,
        detail: null,
        mark: { kind: "go", label: t(OVERVIEW_COPY.view), tone: "default" },
        open: row.kind === "wallet" ? { to: "settings", tab: "billing" } : { to: "conversation", session_id: row.session_id, message_id: row.message_id },
      }));
    case "runs":
      return section.rows.map((row) => ({
        id: row.id,
        icon: "lucide-bot",
        title: row.agent ?? engine(row.engine),
        detail: joined([
          row.agent ? engine(row.engine) : null,
          row.model_source === "account" ? t("{model} on your {account} plan", { model: row.model, account: row.model_source_name ?? "" }).replace(/\s+/g, " ") : row.model,
          row.machine?.kind === "mac" ? row.machine.name ?? t("This Mac") : null,
          row.state === "running" ? elapsedText(row.started_at, now) : t("Queued"),
        ]),
        // A turn outside the run protocol has no run to name, so it carries no Stop here; the conversation's own does it.
        mark: row.id.startsWith("turn:") ? null : { kind: "stop", label: t("Stop"), tone: "default" },
        open: { to: "background_tasks" },
        ...(row.id.startsWith("turn:") ? {} : { stop: { run_id: row.id, session_id: row.session_id } }),
      }));
    case "environments":
      return section.rows.map((row) => environmentRow(row, t));
    case "outputs":
      return section.rows.map((row) => {
        const type = OUTPUT_TYPES[row.display_kind] ?? OUTPUT_TYPES["file.document"];
        return { id: row.id, icon: type.icon, title: row.name, detail: null, mark: { kind: "type", label: t(type.label), tone: "default" }, open: { to: "files", path: row.path, artifact_id: row.artifact_id, version: row.version } };
      });
    case "changes":
      return section.rows.map((row) => {
        const lines = row.additions === null && row.deletions === null ? null : `+${row.additions ?? 0} −${row.deletions ?? 0}`;
        const state = row.state === "merged" ? t("Merged") : row.state === "closed" ? t("Closed") : null;
        const checks = row.checks && row.checks.total > 0 ? row.checks : null;
        return {
          id: row.id,
          icon: row.kind === "pull_request" ? "lucide-git-pull-request" : "lucide-file-diff",
          title: row.title,
          detail: joined([row.repo, lines, state]),
          mark: checks ? { kind: "checks", label: t("Checks {passed}/{total}", { passed: checks.passed, total: checks.total }), tone: checks.passed === checks.total ? "success" : "warning" } : null,
          open: { to: "code", url: row.url },
        };
      });
  }
}

const SECTION_OPENS: Record<OverviewSectionId, OverviewOpen | null> = {
  needs_you: null,
  environments: null,
  outputs: { to: "files" },
  changes: { to: "code" },
  runs: null,
};

/**
 * The overview as both apps draw it: the sections in their fixed order, empty ones left out, each cut to its cap with
 * the rest counted in `more` (`expanded` names the sections a person opened), and finished runs folded into one line. `t` words the fixed text, `engine` names an engine by its id, and `now` is the clock a
 * running row's elapsed time reads.
 */
export function overviewView(overview: Pick<SessionOverview, "sections"> | null | undefined, options: { expanded?: readonly string[]; now?: number; t?: Words; engine?: (id: string) => string } = {}): OverviewSectionView[] {
  const t: Words = options.t ? (text, values) => plain(options.t!(text, values), values) : plain;
  const now = options.now ?? Date.now();
  const expanded = options.expanded ?? [];
  const byId = new Map((overview?.sections ?? []).map((section) => [section.id, section]));
  return OVERVIEW_SECTIONS.flatMap((id): OverviewSectionView[] => {
    const section = byId.get(id) as Extract<OverviewSection, { id: OverviewSectionId }> | undefined;
    if (!section) return [];
    const finished = section.id === "runs" ? section.finished : 0;
    if (section.rows.length === 0 && finished === 0) return [];
    const listed = section.id === "runs" && section.finished_rows !== undefined ? section.finished_rows : null;
    const all = [...rowsOf(section, t, now, options.engine ?? ((id) => id)), ...(listed ? finishedRunRows(listed, t, options.engine ?? ((id) => id)) : [])];
    const open = expanded.includes(id);
    const cap = open ? all.length : listed ? Math.min(OVERVIEW_ROW_CAP[id], section.rows.length) : OVERVIEW_ROW_CAP[id];
    const collapsed = listed
      ? (open && finished > listed.length ? t(OVERVIEW_COPY.olderRuns) : null)
      : finished > 0 ? t(OVERVIEW_COPY.finished, { count: finished }) : null;
    return [{
      id,
      title: t(OVERVIEW_SECTION_TITLES[id]),
      rows: all.slice(0, cap),
      more: Math.max(0, all.length - cap),
      collapsed,
      open: SECTION_OPENS[id],
    }];
  });
}

/** The Artifacts section from the conversation's saved results, newest first and cut to the cap unless opened; null when there are none. */
export function artifactsSection(artifacts: readonly OverviewArtifact[] | null | undefined, options: { expanded?: readonly string[]; t?: Words } = {}): OverviewSectionView | null {
  const t: Words = options.t ? (text, values) => plain(options.t!(text, values), values) : plain;
  const seen = new Set<string>();
  const rows = [...(artifacts ?? [])]
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
    .filter((artifact) => !seen.has(artifact.artifactId) && Boolean(seen.add(artifact.artifactId)))
    .map((artifact): OverviewRowView => {
      const type = OUTPUT_TYPES[outputDisplayKind(artifact.name)] ?? OUTPUT_TYPES["file.document"];
      return { id: `saved:${artifact.artifactId}`, icon: type.icon, title: artifact.name, detail: null, mark: { kind: "type", label: t(type.label), tone: "default" }, open: { to: "artifact", artifact_id: artifact.artifactId, version: artifact.version } };
    });
  if (!rows.length) return null;
  const cap = (options.expanded ?? []).includes(ARTIFACTS_SECTION) ? rows.length : OVERVIEW_ROW_CAP.artifacts;
  return { id: ARTIFACTS_SECTION, title: t(ARTIFACTS_TITLE), rows: rows.slice(0, cap), more: Math.max(0, rows.length - cap), collapsed: null, open: null };
}

/** The sections with the Artifacts section placed after what the Session produced and before what it changed and runs. */
export function withArtifactsSection(sections: readonly OverviewSectionView[], artifacts: OverviewSectionView | null): OverviewSectionView[] {
  if (!artifacts) return [...sections];
  const at = sections.findIndex((section) => section.id === "changes" || section.id === "runs");
  return at < 0 ? [...sections, artifacts] : [...sections.slice(0, at), artifacts, ...sections.slice(at)];
}

const FINISHED_WORDS: Record<OverviewFinishedRunRow["state"], string> = { done: "Done", failed: "Failed", stopped: "Stopped" };

function finishedRunRows(rows: readonly OverviewFinishedRunRow[], t: Words, engine: (id: string) => string): OverviewRowView[] {
  return rows.map((row) => ({
    id: row.id,
    icon: "lucide-bot",
    title: row.agent ?? engine(row.engine),
    detail: joined([row.agent ? engine(row.engine) : null, row.model, row.machine?.kind === "mac" ? row.machine.name ?? t("This Mac") : null, t(FINISHED_WORDS[row.state])]),
    mark: null,
    open: null,
  }));
}

/**
 * The order of a view's repeated reads: `issue` numbers each read as it starts, and `accept` lets an answer, or a
 * failure, through only when no later read has already been accepted. A slow read that lands after a newer one is
 * dropped, so the panel never steps back to an older overview.
 */
export function readOrder(): { issue: () => number; accept: (read: number) => boolean } {
  let issued = 0;
  let accepted = 0;
  return {
    issue: () => ++issued,
    accept: (read) => {
      if (read <= accepted) return false;
      accepted = read;
      return true;
    },
  };
}

/** The one quiet line at the overview's foot, "This session: $0.42", which opens the receipts; null before any charge. */
export function overviewSpend(overview: Pick<SessionOverview, "sections"> | null | undefined, t: Words = plain): { label: string; open: OverviewOpen } | null {
  const spend = overview?.sections.find((section): section is Extract<OverviewSection, { id: "spend" }> => section.id === "spend");
  if (!spend || spend.rows.length === 0) return null;
  return { label: plain(t(OVERVIEW_COPY.spend, { amount: usdText(spend.total_usd) }), { amount: usdText(spend.total_usd) }), open: { to: "receipts" } };
}

/** The people of the Session for the avatars beside the overview's title: only when more than one person is in it. */
export function overviewPeople(overview: Pick<SessionOverview, "sections"> | null | undefined): { id: string; name: string; online: boolean }[] {
  const members = overview?.sections.find((section): section is Extract<OverviewSection, { id: "members_plugins" }> => section.id === "members_plugins");
  const people = (members?.rows ?? []).filter((row) => row.kind === "person").map((row) => ({ id: row.id, name: row.name, online: row.online }));
  return people.length > 1 ? people : [];
}

/** The panel view a row's `open` names, by the display map's view id; null for what opens outside the panel. */
export function overviewPanelView(open: OverviewOpen | null): string | null {
  switch (open?.to) {
    case "story": return "task-story";
    case "background_tasks": return "subagents";
    case "files": return "task-files";
    case "code": return open.url ? "pr" : "diffstat";
    case "browser": return "browser";
    case "terminal": return "code";
    default: return null;
  }
}

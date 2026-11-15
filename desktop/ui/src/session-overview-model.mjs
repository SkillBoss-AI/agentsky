import { OVERVIEW_ANSWERED } from "./web-session-overview.mjs";

/** How often the overview is read again while it is on screen. */
export const OVERVIEW_REFRESH_MS = 15_000;

/** The overview in the operation's answer, or null when the answer is not one. Unknown sections are dropped, not drawn. */
export function readOverview(answer) {
  if (!answer || typeof answer.session_id !== "string" || !Array.isArray(answer.sections)) return null;
  const sections = answer.sections.filter((section) => section && OVERVIEW_ANSWERED.includes(section.id) && Array.isArray(section.rows));
  return { session_id: answer.session_id, title: typeof answer.title === "string" ? answer.title : null, sections, ...(typeof answer.context_percent === "number" ? { context_percent: answer.context_percent } : {}) };
}

/** Whether a run of the overview is running now: only then does the page keep a clock for its elapsed time. */
export function hasRunningRun(overview) {
  return overview?.sections.some((section) => section.id === "runs" && section.rows.some((row) => row.state === "running")) ?? false;
}

/** Adds or removes a section from the ones a person opened past their cap. */
export function toggleExpanded(expanded, id) {
  return expanded.includes(id) ? expanded.filter((entry) => entry !== id) : [...expanded, id];
}

/** The Settings page a row of the overview opens, as `openPage` takes it: `[page, payload]`. */
export function settingsPage(open) {
  if (open?.to === "receipts") return ["settings", { section: "billing" }];
  if (open?.to !== "settings") return null;
  if (open.tab === "plugins") return ["plugins", null];
  return ["settings", { section: open.tab === "billing" ? "billing" : "members" }];
}

/**
 * Brings the card a request waits on into view in the conversation, and puts the keyboard on it. `messageId` is the
 * card's message, with or without its part (`m-6#0`); with none, or one no card carries, the last card that asks.
 */
export function revealConversationCard(messageId, root = document) {
  const base = messageId?.replace(/#\d+$/, "") ?? null;
  const cards = [...root.querySelectorAll("[data-question-message]")];
  const card = (base ? cards.find((node) => node.getAttribute("data-question-message") === messageId || node.getAttribute("data-question-message") === base) : undefined)
    ?? [...root.querySelectorAll("[data-ask-form]")].at(-1);
  if (!card) return false;
  card.scrollIntoView({ block: "center" });
  const control = card.querySelector("button:not([disabled]), input:not([disabled]), textarea:not([disabled])");
  (control ?? card).focus({ preventScroll: true });
  return true;
}

/**
 * The Environment section of a chat on this Mac, which has no cloud Session to read: where its agent works, as the
 * cloud overview's Environment rows say it (the machine, the folder by name with its path under it, then its git branch
 * when it is in a repository). The rows
 * open nothing: a chat on this Mac has no view behind them. `engine` names the agent; `t` translates.
 */
export function localEnvironment(meta, { engine = (id) => id, t = (text) => text, branch = null } = {}) {
  if (!meta) return null;
  const rows = [{ id: "mac", icon: "lucide-monitor", title: t("This Mac"), detail: meta.agent ? engine(meta.agent) : null }];
  const folder = typeof meta.folder === "string" && meta.folder ? meta.folder.replace(/\/+$/, "") : null;
  if (folder) rows.push({ id: "folder", icon: "lucide-folder", title: folder.split("/").pop() || folder, detail: folder.replace(/^\/Users\/[^/]+(?=\/|$)/, "~") });
  if (branch) rows.push({ id: "branch", icon: "lucide-git-branch", title: branch, detail: null });
  return { id: "environments", title: t("Environment"), rows, more: 0, collapsed: null };
}

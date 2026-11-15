import { t } from "./i18n.mjs";

/** The value that turns an automation's chat setting off. */
export const OFF = "off";
const PLATFORMS = { TELEGRAM: "Telegram", SLACK: "Slack", DISCORD: "Discord", WHATSAPP: "WhatsApp", IMESSAGE: "iMessage", LARK: "Lark", TEAMS: "Teams", LINE: "LINE", GCHAT: "Google Chat", X: "X" };
const REASONS = {
  redirect: "The address sent the check somewhere else.",
  http_status: "The address answered with an error.",
  too_large: "What the address returned is too large to check.",
  timeout: "The address took too long to answer.",
  dns_failed: "The address could not be found.",
  address_not_allowed: "The address is not on the public internet.",
  network: "The address could not be reached.",
};

/** What the last check before a scheduled run found, in the web's words. */
export function precheckResult(precheck) {
  if (!precheck.last_result || !precheck.last_checked_at) return t("It has not been checked yet. The next scheduled run will run.");
  const when = new Date(precheck.last_checked_at).toLocaleString();
  if (precheck.last_result === "changed") return t("Last checked {when}: it had changed, so the automation ran.", { when });
  if (precheck.last_result === "unchanged") return t("Last checked {when}: nothing had changed, so that run was skipped.", { when });
  const known = precheck.last_error ? REASONS[precheck.last_error.type] : null;
  const reason = known ? t(known) : precheck.last_error?.message ?? "";
  return `${t("Last checked {when}: the check could not be completed, so the automation ran anyway.", { when })}${reason ? ` ${reason}` : ""}`;
}

/** The chats a run can start from or answer in: Off (or the default it stands for), each connected chat, and one no longer connected that is still chosen. */
export function chatOptions(chats, current, offLabel = t("Off")) {
  const options = [{ value: OFF, label: offLabel }, ...chats.map((chat) => ({ value: chat.id, label: `${chat.label} (${PLATFORMS[chat.platform] ?? chat.platform})` }))];
  if (current && !chats.some((chat) => chat.id === current)) options.push({ value: current, label: t("A chat that is no longer connected") });
  return options;
}

/** The "Send results to" default, named for where the platform's `effective_deliver_to` sends results without a chosen chat. */
export function defaultDeliveryLabel(effective) {
  const where = effective?.type === "session" ? (effective.source === "target" ? t("The chat it runs in") : t("The chat it was made in")) : t("Notifications only");
  return t("{where} (default)", { where });
}

/** The "Send results to" default for an automation not yet created: its own conversation when it runs in one, else notifications. */
export function newDeliveryLabel(targetKind) {
  return defaultDeliveryLabel(targetKind === "chat" ? { type: "session", source: "target" } : null);
}

/** The moments a rule can be set at, in the words the screen uses. */
export const RULE_POINTS = [
  { value: "session.start", label: t("A chat starts") },
  { value: "tool.call", label: t("An agent uses a tool") },
  { value: "spend", label: t("Spending on a chat reaches an amount") },
  { value: "turn.end", label: t("An agent finishes a turn") },
];
const ACTION_LABELS = { notify: "Notify a webhook", block: "Block it", require_approval: "Ask me first", model_review: "Ask me only when unsure" };
const POINT_ACTIONS = { "session.start": ["notify", "block", "require_approval"], "tool.call": ["notify", "block", "require_approval", "model_review"], spend: ["notify"], "turn.end": ["notify"] };

/** What a rule can do at a moment; the platform refuses every other combination. */
export function ruleActions(point) {
  return POINT_ACTIONS[point].map((value) => ({ value, label: t(ACTION_LABELS[value]) }));
}

/** Whole US cents for an amount typed in dollars; null when it is not an amount above zero. */
export function centsFromDollars(text) {
  const trimmed = String(text).trim().replace(/^\$/, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(trimmed)) return null;
  const cents = Math.round(Number(trimmed) * 100);
  return cents > 0 ? String(cents) : null;
}

/** The host of a webhook address, which is how the screen names it. */
export function webhookHost(url) {
  try { return new URL(url).host; } catch { return url; }
}


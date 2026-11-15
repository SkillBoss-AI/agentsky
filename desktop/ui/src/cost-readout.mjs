import { t } from "./i18n.mjs";
const METERING_NOTE = t("Runtime may still add charges");

/** Dollars as the web prints them: precision scaled to the amount, never a sub-cent "$0.00". */
export function formatUsd(value, { precision } = {}) {
  if (value === 0) return "$0";
  if (value > 0 && value < 0.0001) return "<$0.0001";
  if (Number.isInteger(precision) && precision >= 0 && precision <= 6) return `$${value.toFixed(precision)}`;
  if (value >= 100) return `$${Math.round(value)}`;
  if (value >= 10) return `$${value.toFixed(1)}`;
  if (value >= 0.01) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(4)}`;
}

/** A duration as the web prints it, in the interface's language: "42s", "3m 05s", or "2h 05m" from an hour on. */
export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (hours > 0) return t("{hours}h {minutes}m", { hours, minutes: String(minutes % 60).padStart(2, "0") });
  return minutes > 0 ? t("{minutes}m {seconds}s", { minutes, seconds: String(seconds).padStart(2, "0") }) : t("{seconds}s", { seconds });
}

/** A token count as the web prints it: 950, 12.4k, 1.2M. */
export function formatTokens(count) {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

/**
 * Prompt-cache hits as the web prints them: "9,000 / 10,000 input (90%)", the
 * input served from the cache out of all input sent. Stored input is uncached
 * input only, so the total adds cache reads and, where the row carries them,
 * cache writes. Null when no input was recorded: an unknown rate is not 0%.
 */
export function cacheHitText({ input, cachedInput, cacheCreation = 0 }) {
  const total = input + cachedInput + cacheCreation;
  if (![cachedInput, total].every((value) => Number.isFinite(value) && value >= 0) || total === 0) return null;
  return t("{hit} / {input} input ({percent}%)", { hit: cachedInput.toLocaleString("en-US"), input: total.toLocaleString("en-US"), percent: Math.round((100 * cachedInput) / total) });
}

/**
 * What the web's cost readout says for a session's ledger totals: the price
 * and what it is (billed, covered by the person's plan, or an Arena seat's
 * list price), the sentence that explains it, and the time beside it.
 * `metering` is true while the agent still runs, so the figure can move.
 * `hidden` withholds the price of a blind comparison's agent until the vote,
 * keeping its time, which is no fingerprint.
 */
export function costReadout(totals, metering = false, { hidden = false } = {}) {
  if (!totals || (totals.turns === 0 && totals.billedUsd === 0 && totals.listUsd === 0)) return null;
  if (hidden) {
    const duration = totals.durationMs !== null ? formatElapsed(totals.durationMs) : totals.turns > 0 ? t("Duration unavailable") : null;
    return { kind: "hidden", price: t("Hidden"), label: t("Chat cost"), hint: t("Costs are revealed after you vote; usage follows the selected pricing"), showHint: true, duration, value: duration ? t("Hidden · {duration}", { duration }) : t("Hidden"), showCost: false, covered: false };
  }
  const mark = metering ? "+" : "";
  const coveredBy = totals.coveredBy === "subscription" || totals.coveredBy === "arena" ? totals.coveredBy : null;
  const kind = totals.billedUsd > 0 ? "amount" : (totals.listUsd === null || totals.listUsd > 0) ? "covered" : totals.tokenCostsUsd ? "amount" : metering && totals.turns > 0 ? "pending" : "none";
  const price = kind === "amount" ? `${formatUsd(totals.billedUsd)}${mark}`
    : kind === "covered" ? (coveredBy === "arena" && totals.listUsd !== null ? t("Free · {price}", { price: `${formatUsd(totals.listUsd)}${mark}` }) : coveredBy === "subscription" ? `${formatUsd(0)}${mark}` : t("{price} billed so far", { price: `${formatUsd(0)}${mark}` }))
    : kind === "pending" ? "…" : "—";
  const label = kind === "covered" ? (coveredBy === "subscription" ? t("Covered by your subscription") : coveredBy === "arena" ? t("List price · not billed") : t("Billed so far")) : kind === "amount" ? t("Billed") : t("Chat cost");
  const payer = coveredBy === "subscription" ? t("your model subscription") : t("the Arena");
  const hint = totals.listUsd === null ? (coveredBy === "subscription" ? t("Model list value unavailable. Model usage is covered by your subscription; runtime charges may still arrive.") : t("Model list value unavailable; coverage unknown. {price} billed so far; charges may still arrive.", { price: formatUsd(totals.billedUsd) }))
    : kind === "covered" && coveredBy === null ? t("Reported list value {price}; coverage unknown. $0 billed so far; charges may still arrive.", { price: formatUsd(totals.listUsd) })
    : kind === "covered" ? t(metering ? "{price} to run at list price — covered by {payer}, not billed to you. Runtime may still add charges" : "{price} to run at list price — covered by {payer}, not billed to you", { price: formatUsd(totals.listUsd), payer })
    : kind === "amount" && totals.coveredBy === "subscription" ? t(metering ? "Model usage is covered by your subscription; only tools and runtime are billed. Runtime may still add charges" : "Model usage is covered by your subscription; only tools and runtime are billed")
    : kind === "amount" && metering ? METERING_NOTE : null;
  const duration = totals.durationMs !== null ? formatElapsed(totals.durationMs) : totals.turns > 0 ? t("Duration unavailable") : null;
  return { kind, price, label, hint, showHint: totals.listUsd === null || (kind !== "covered" || coveredBy === null) && totals.coveredBy !== "subscription", duration, value: duration ? `${price} · ${duration}` : price, showCost: kind === "amount" || kind === "covered", covered: totals.coveredBy === "subscription" };
}

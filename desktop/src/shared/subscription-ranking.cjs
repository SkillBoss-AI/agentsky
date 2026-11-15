"use strict";

/**
 * Which plan account to try next, by the allowance each was last seen with. This is `rankSubscriptionCandidates` from
 * `@agent/spec` (`ts/packages/spec/src/subscription-limits.ts`), the rule the cloud rotates accounts by, for the
 * accounts on this Mac; `ts/packages/spec/src/subscription-ranking-mac.test.ts` fails if the two ever disagree.
 *
 * An account's `observedLimits` is `{ observedAt, windows: [{ window, usedPercent, resetsAt?, windowMinutes?,
 * observedAt }] }`, as `@agent/spec` stores it; anything else counts as never observed.
 */

const WEEK_MINUTES = 7 * 24 * 60;

function parseObservedLimits(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.windows) || value.windows.length > 16) return null;
  if (!validTime(value.observedAt)) return null;
  for (const w of value.windows) {
    if (!w || typeof w !== "object" || typeof w.window !== "string" || !w.window || w.window.length > 64) return null;
    if (typeof w.usedPercent !== "number" || !(w.usedPercent >= 0 && w.usedPercent <= 100)) return null;
    if (w.resetsAt != null && !validTime(w.resetsAt)) return null;
    if (w.windowMinutes != null && !(Number.isInteger(w.windowMinutes) && w.windowMinutes > 0)) return null;
    if (!validTime(w.observedAt)) return null;
  }
  return value;
}

function validTime(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function remainingPercentNow(window, now) {
  if (window.resetsAt) {
    if (new Date(window.resetsAt).getTime() <= now.getTime()) return 100;
  } else if (window.observedAt) {
    const lapse = (window.windowMinutes ?? WEEK_MINUTES) * 60_000;
    if (new Date(window.observedAt).getTime() + lapse <= now.getTime()) return 100;
  }
  return Math.max(0, Math.min(100, 100 - window.usedPercent));
}

function observedHeadroom(value, now) {
  const limits = parseObservedLimits(value);
  if (!limits || limits.windows.length === 0) return null;
  return Math.min(...limits.windows.map((w) => remainingPercentNow(w, now)));
}

function exhaustedNow(value, now) {
  const limits = parseObservedLimits(value);
  return Boolean(limits && limits.windows.some((w) => remainingPercentNow(w, now) <= 0));
}

/**
 * The accounts worth trying next, best first: an account last seen spent is left out until its window resets, the
 * rest are ordered by the allowance they were last seen with. An account never observed ranks as half full, so a
 * fresh account is tried before a nearly spent one.
 */
function rankSubscriptionCandidates(accounts, now = new Date()) {
  return accounts
    .filter((account) => !exhaustedNow(account.observedLimits, now))
    .map((account, order) => ({ account, order, headroom: observedHeadroom(account.observedLimits, now) ?? 50 }))
    .sort((a, b) => b.headroom - a.headroom || a.order - b.order)
    .map(({ account }) => account);
}

module.exports = { rankSubscriptionCandidates };

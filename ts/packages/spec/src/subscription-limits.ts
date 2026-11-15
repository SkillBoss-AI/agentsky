// ---------------------------------------------------------------------------
// Observed subscription allowance. A pod running on a person's own plan reports
// the windows the vendor's CLI announced during each turn (`rateLimits` on the
// usage report); the host keeps the latest reading per account. These helpers
// are the one reading of that record shared by the settings page and the
// account rotation, so "how much is left" cannot mean two different things.
// ---------------------------------------------------------------------------
import { z } from "zod";
import { rateLimitWindowSchema, type RateLimitWindow } from "./usage";

const observedWindowSchema = rateLimitWindowSchema.extend({
  /** When this window was last reported; windows are reported one at a time. */
  observedAt: z.iso.datetime({ offset: true }),
});

export const observedLimitsSchema = z.object({
  observedAt: z.iso.datetime({ offset: true }),
  windows: z.array(observedWindowSchema).max(16),
});

export type ObservedLimitWindow = z.infer<typeof observedWindowSchema>;
export type ObservedLimits = z.infer<typeof observedLimitsSchema>;

/** The stored record, or null when it is absent or not in this shape. */
export function parseObservedLimits(value: unknown): ObservedLimits | null {
  const parsed = observedLimitsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Merges a new report into the stored record by window name; a window the
 *  report does not mention keeps its earlier reading. */
export function mergeObservedLimits(
  previous: unknown,
  windows: readonly RateLimitWindow[],
  now: Date = new Date(),
): ObservedLimits {
  const observedAt = now.toISOString();
  const merged = new Map((parseObservedLimits(previous)?.windows ?? []).map((w) => [w.window, w]));
  for (const window of windows) merged.set(window.window, { ...window, observedAt });
  const { liveUsageRead, refusedModels } = (previous ?? {}) as { liveUsageRead?: unknown; refusedModels?: unknown };
  return {
    observedAt, windows: [...merged.values()].slice(0, 16),
    ...(liveUsageRead === undefined ? {} : { liveUsageRead }),
    ...(refusedModels === undefined ? {} : { refusedModels }),
  };
}

/** How long an account's refusal of a model stands. After it the account is tried for that model again, so a plan
 *  that gained the model (an upgrade, a vendor rollout) is used without anyone clearing the mark. Reconnecting the
 *  account clears it at once. */
export const MODEL_REFUSAL_TTL_MS = 24 * 60 * 60_000;

/** Whether the account's record says it refused this model within `MODEL_REFUSAL_TTL_MS`. The refusals live in
 *  the account's `observedLimits` record as `refusedModels: { [model]: refusedAt }`. */
export function refusedModel(observedLimits: unknown, model: string, now: Date = new Date()): boolean {
  const refusedModels = (observedLimits as { refusedModels?: unknown } | null | undefined)?.refusedModels;
  if (!refusedModels || typeof refusedModels !== "object" || Array.isArray(refusedModels)) return false;
  const at = (refusedModels as Record<string, unknown>)[model];
  const time = typeof at === "string" ? new Date(at).getTime() : NaN;
  return Number.isFinite(time) && time + MODEL_REFUSAL_TTL_MS > now.getTime();
}

/** How long one provider read of a plan's usage stands, on every surface. */
export const PLAN_USAGE_FRESH_MS = 5 * 60_000;

/** A reading worth keeping: known, or a provider that has none to give (Cursor).
 *  Anything else is a failed read, which must not replace one of these. */
export function planUsageSettled(usage: { status: string; reason?: string | null }, provider: string): boolean {
  return usage.status === "known" || usage.reason === "unsupported" || usage.reason === "sign_in"
    || (provider === "anthropic" && usage.reason === "permission");
}

const WEEK_MINUTES = 7 * 24 * 60;

/** Percent of a window left now. A window whose reset has passed is whole again,
 *  and so is one with no reset time once a full window length has gone by since
 *  it was observed. */
export function remainingPercentNow(
  window: RateLimitWindow & { observedAt?: string },
  now: Date = new Date(),
): number {
  if (window.resetsAt) {
    if (new Date(window.resetsAt).getTime() <= now.getTime()) return 100;
  } else if (window.observedAt) {
    const lapse = (window.windowMinutes ?? WEEK_MINUTES) * 60_000;
    if (new Date(window.observedAt).getTime() + lapse <= now.getTime()) return 100;
  }
  return Math.max(0, Math.min(100, 100 - window.usedPercent));
}

/** The tightest window's remaining percent now, or null when nothing was observed. */
export function observedHeadroom(value: unknown, now: Date = new Date()): number | null {
  const limits = parseObservedLimits(value);
  if (!limits || limits.windows.length === 0) return null;
  return Math.min(...limits.windows.map((w) => remainingPercentNow(w, now)));
}

/** The instant an exhausted account becomes usable again, or null when it is not
 *  known to be exhausted now. */
export function observedExhaustedUntil(value: unknown, now: Date = new Date()): Date | null {
  const limits = parseObservedLimits(value);
  if (!limits) return null;
  const spent = limits.windows.filter((w) => remainingPercentNow(w, now) <= 0);
  if (spent.length === 0) return null;
  return new Date(Math.max(...spent.map((w) => w.resetsAt
    ? new Date(w.resetsAt).getTime()
    : new Date(w.observedAt).getTime() + (w.windowMinutes ?? WEEK_MINUTES) * 60_000)));
}

/** The accounts worth trying next, best first: an account its own sessions last
 *  saw spent is left out until its window resets, the rest are ordered by the
 *  allowance they were last seen with. An account never observed ranks as half
 *  full, so a fresh account is tried before a nearly spent one. Given a `model`,
 *  an account that recently refused it (`refusedModel`) is left out too. */
export function rankSubscriptionCandidates<T extends { observedLimits: unknown }>(accounts: T[], now: Date = new Date(), model?: string): T[] {
  return accounts
    .filter(account => observedExhaustedUntil(account.observedLimits, now) === null)
    .filter(account => !model || !refusedModel(account.observedLimits, model, now))
    .map((account, order) => ({ account, order, headroom: observedHeadroom(account.observedLimits, now) ?? 50 }))
    .sort((a, b) => b.headroom - a.headroom || a.order - b.order)
    .map(({ account }) => account);
}

function allowanceLapsesAt(value: unknown, now: Date): number | null {
  const running = (parseObservedLimits(value)?.windows ?? [])
    .filter((w) => w.resetsAt && new Date(w.resetsAt).getTime() > now.getTime())
    .sort((a, b) => (b.windowMinutes ?? 0) - (a.windowMinutes ?? 0)
      || new Date(b.resetsAt!).getTime() - new Date(a.resetsAt!).getTime());
  return running[0]?.resetsAt ? new Date(running[0].resetsAt).getTime() : null;
}

/** The account to spend first, so a plan about to end is not left unused: the
 *  soonest future plan end, then the soonest allowance reset for an account
 *  whose end is unknown. A spent account is left out, and null means nothing
 *  known separates the accounts. A plan end in the past says only that the
 *  stored sign-in is older than the last renewal, so it counts as unknown. */
export function soonestEndingSubscription<T extends { observedLimits: unknown; planEndsAt: Date | null }>(
  accounts: readonly T[],
  now: Date = new Date(),
): T | null {
  const dated = accounts
    .filter((account) => observedExhaustedUntil(account.observedLimits, now) === null)
    .map((account, order) => {
      const end = account.planEndsAt?.getTime();
      return { account, order, end: end !== undefined && end > now.getTime() ? end : null, reset: allowanceLapsesAt(account.observedLimits, now) };
    })
    .filter(({ end, reset }) => end !== null || reset !== null);
  dated.sort((a, b) => (a.end ?? Infinity) - (b.end ?? Infinity) || (a.reset ?? Infinity) - (b.reset ?? Infinity) || a.order - b.order);
  return dated[0]?.account ?? null;
}

/** The earliest instant one of a provider's accounts is expected to have
 *  allowance again, or null when no future reset is known. An account seen
 *  spent counts from its own reset; an account that has just failed on quota
 *  without a spent window on record (its last report may predate the refusal)
 *  counts from the reset of its most-used window. */
export function subscriptionResetAt(
  accounts: readonly { observedLimits: unknown; failed?: boolean }[],
  now: Date = new Date(),
): Date | null {
  const resets: number[] = [];
  for (const account of accounts) {
    const until = observedExhaustedUntil(account.observedLimits, now);
    if (until) { resets.push(until.getTime()); continue; }
    if (!account.failed) continue;
    const pending = (parseObservedLimits(account.observedLimits)?.windows ?? [])
      .filter((w) => w.resetsAt && new Date(w.resetsAt).getTime() > now.getTime())
      .sort((a, b) => b.usedPercent - a.usedPercent || new Date(b.resetsAt!).getTime() - new Date(a.resetsAt!).getTime());
    if (pending[0]?.resetsAt) resets.push(new Date(pending[0].resetsAt).getTime());
  }
  const future = resets.filter((t) => t > now.getTime());
  return future.length ? new Date(Math.min(...future)) : null;
}

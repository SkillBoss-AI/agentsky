// Leaf formatters for the three comparison metrics. Interactive session rows,
// Compare, and exported Compare images all read these functions so one stored
// fact cannot acquire three different labels or rounding rules.

export type TokenMetricParts = {
  input: number;
  output: number;
  cachedInput: number;
  /** Cache-creation tokens are a per-turn fact; session-level aggregates may
   * not carry them (the ledger stores them in per-row metadata only). No
   * displayed projection reads them, so an absent value is not a fabricated
   * zero. */
  cacheCreation?: number;
};

export type FormattedTokenMetric = {
  /** Stored input + output. Cached input is reported separately because some
   * provider reporters include it inside input while others do not. */
  total: number;
  cached: number;
  hasUsage: boolean;
  headline: string;
  totalText: string;
  breakdownText: string;
};

const compactTokens = new Intl.NumberFormat("en-US", {
  notation: "compact",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const usdByFractionDigits = new Map<number, Intl.NumberFormat>();

function usd(fractionDigits: number): Intl.NumberFormat {
  let format = usdByFractionDigits.get(fractionDigits);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
      useGrouping: false,
    });
    usdByFractionDigits.set(fractionDigits, format);
  }
  return format;
}

/** Compact token count: 1.2M / 3.4k / 512. */
export function formatTokens(n: number): string {
  if (n < 1_000) return String(n);
  return compactTokens.format(n).replace("K", "k");
}

/** Billed USD formatted to a precision scaled to magnitude:
 * $0.01–$9.99 → 2dp (consistent decimal column for comparison rail/table),
 * $10–$99 → 1dp, $100+ → whole dollars, sub-cent → 4dp (avoids $0.00 rounding).
 * Aligns price columns when mixed magnitudes (e.g. $0.07 vs $2.52) appear together. */
export function formatUsd(n: number): string {
  if (n === 0) return "$0";
  if (n > 0 && n < 0.0001) return "<$0.0001";
  return usd(n >= 100 ? 0 : n >= 10 ? 1 : n >= 0.01 ? 2 : 4).format(n);
}

/** Unknown/unrun is not a verified zero-dollar turn. */
export function formatBilledCost(usd: number, hasTurns = true): string {
  return hasTurns ? formatUsd(usd) : "—";
}

/** One token projection for session metrics, Compare, and share.
 *
 * `total` deliberately stays input + output. Cache reads are visible but not
 * added again: Codex-style reporters can expose cached input as a subset of
 * input, while other harnesses report it as a separate class. Cache creation
 * is a different event and is not mislabeled as cached input. */
export function formatTokenMetric(tokens: TokenMetricParts): FormattedTokenMetric {
  const total = tokens.input + tokens.output;
  const cached = tokens.cachedInput;
  return {
    total,
    cached,
    hasUsage: total > 0 || cached > 0,
    headline: formatTokens(total),
    totalText: `${formatTokens(total)} I/O`,
    breakdownText:
      `${formatTokens(tokens.input)} in · ${formatTokens(cached)} cached · ${formatTokens(tokens.output)} out`,
  };
}

export type CacheHit = {
  /** Input tokens the provider served from its prompt cache. */
  hitTokens: number;
  /** Every input token sent: uncached input, cache reads and cache writes. */
  inputTokens: number;
  /** Whole percent of `inputTokens` that were hits. */
  percent: number;
};

/** Prompt-cache hits as a share of all input sent.
 *
 * Ledger and gateway rows store `input` as uncached input only, so the
 * denominator adds the cache reads and, where the row carries them, the cache
 * writes. Null when no input was recorded: an unknown rate is not 0%. */
export function cacheHit(tokens: {input: number; cachedInput: number; cacheCreation?: number}): CacheHit | null {
  const hitTokens = tokens.cachedInput;
  const inputTokens = tokens.input + hitTokens + (tokens.cacheCreation ?? 0);
  if (![hitTokens, inputTokens].every((value) => Number.isFinite(value) && value >= 0) || inputTokens === 0) return null;
  return {hitTokens, inputTokens, percent: Math.round((100 * hitTokens) / inputTokens)};
}

/** `9,000 / 10,000 input (90%)`, or a dash when no input was recorded. */
export function formatCacheHit(tokens: {input: number; cachedInput: number; cacheCreation?: number}): string {
  const hit = cacheHit(tokens);
  return hit
    ? `${hit.hitTokens.toLocaleString("en-US")} / ${hit.inputTokens.toLocaleString("en-US")} input (${hit.percent}%)`
    : "—";
}

/** Active engine time: `2h 05m` from an hour on, `1m 05s` past a minute, `21s` under it. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${(minutes % 60).toString().padStart(2, "0")}m`;
  return minutes > 0 ? `${minutes}m ${seconds.toString().padStart(2, "0")}s` : `${seconds}s`;
}

/** Elapsed display from observed tool timestamps, never a completed call's age. */
export function toolElapsedMs(
  tool: {done: boolean; startedAt?: string; completedAt?: string},
  now: number,
): number | undefined {
  if (!tool.startedAt || (tool.done && !tool.completedAt)) return undefined;
  const start = Date.parse(tool.startedAt);
  const end = tool.done ? Date.parse(tool.completedAt!) : now;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? end - start
    : undefined;
}

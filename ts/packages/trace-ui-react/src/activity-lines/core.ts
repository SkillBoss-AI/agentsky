/**
 * Layer 1: pure types — zero runtime dependencies.
 *
 * Ported from tyny/ts/packages/activity-lines (EXTRACTION-READY origin).
 * This package is the canonical home in guild; the tyny version was the
 * extraction prototype.
 *
 * Consumer contract:
 *   - Call `renderActivity(event)` to get a locale key + params.
 *   - Register new tool renderers with `registerActivity(canonical, renderer)`.
 *   - Pass the returned `ActivityLine` to a display layer that resolves keys
 *     via its own i18n runtime (next-intl, i18next, …) or via the bundled
 *     `createTranslate(locale)` default resolver.
 *
 * Key stability: once published, a key never changes meaning. Add a new key
 * to extend; keep the old key for compatibility.
 *
 * Plural / complex forms: the core emits raw values in `params`
 * (e.g. `count: 3`). ICU-grade pluralisation belongs to the host i18n
 * runtime. The bundled minimal resolver does `{param}` substitution only,
 * plus an optional `_plural` fallback key when count > 1.
 */

// ── Types ──────────────────────────────────────────────────────────────────

/**
 * A normalized tool/action event. Produced by an adapter specific to the
 * host system. The package never learns about any host's stream format.
 *
 * The adapter should extract as many fields as the host's stream exposes.
 * Fields are optional; renderers degrade gracefully when absent.
 *
 * Design goal: same level of factual detail as Claude Code's tool lines —
 * "Read competitor.md · 2.1k", "Searched · 12 results" — derived entirely
 * from the action event, never from model prose.
 */
export type ActivityEvent = {
  /** Tool or action name (case-insensitive). */
  tool: string;
  /** "start" = invocation begun; "end" = invocation finished. */
  phase: "start" | "end";
  /**
   * Human-readable target: filename, URL, command snippet, query, skill name.
   * Keep it SHORT — the display layer truncates if needed.
   */
  target?: string;
  /**
   * Count of items: result count (search hits, rows found), repeat count, etc.
   * Not the same as `repeatCount` on ActivityLine which is about coalesced display.
   */
  count?: number;
  /** Approximate file size in KB, for read/write events. Rounded to 1 decimal. */
  sizeKB?: number;
  /** For phase "end": whether the call succeeded. Absent = unknown/neutral. */
  ok?: boolean;
  /** For phase "end" + ok=false: error category string. Not displayed verbatim. */
  errorKind?: string;
  /** Previous value, for metric/update events (e.g. "12.1%"). */
  before?: string;
  /** New value, for metric/update events (e.g. "12.8%"). */
  after?: string;
};

/**
 * Locale-key + interpolation params output of `renderActivity`.
 * The display layer resolves the key against an i18n bundle.
 */
export type ActivityLine = {
  /** Full dotted key — e.g. "activity.read.start". */
  key: string;
  /** Interpolation params for `{placeholder}` replacement. */
  params?: Record<string, string | number>;
  /** Hint for visual treatment. */
  tone?: "default" | "success" | "error";
  /**
   * When > 1, this line represents multiple consecutive same-tool events
   * coalesced into one display row. The component may render a badge (e.g. "×3").
   * The `target` param still refers to the most recent event's target.
   */
  repeatCount?: number;
};

/** Function that maps one ActivityEvent to one ActivityLine. */
export type ActivityRenderer = (event: ActivityEvent) => ActivityLine;

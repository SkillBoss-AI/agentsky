/**
 * Activity renderer registry.
 *
 * Tools register a renderer once (usually as a module-level side effect).
 * `renderActivity` normalises the incoming tool name to its canonical form
 * (via toCanonical) before registry lookup, so renderers only need to
 * register by canonical name.
 *
 * The registry is a global module-level singleton so it works without a
 * React provider or context — any caller can use it.
 *
 * Usage counting: every call to `renderActivity` increments the counter for
 * the resolved canonical name. `getRendererUsageCounts()` returns the current
 * counts and `getZeroUseCanonicals()` returns the registered capabilities that
 * have not been invoked yet — zero-use dead capabilities are the target
 * signal. Both are page-lifetime in-memory counters; publishing them is the
 * host app's job (asteroids emits the `renderer_inventory` and `renderer_used`
 * GA4 events from src/lib/communication/tool-invocation-summary.ts).
 */

import type { ActivityEvent, ActivityLine, ActivityRenderer } from "./core";
import { toCanonical } from "./canonical-tools";

const REGISTRY: Map<string, ActivityRenderer> = new Map();

/**
 * Per-canonical invocation counts.
 * Initialised to 0 when a renderer is registered; incremented by renderActivity.
 * The "__generic__" fallback is counted separately — it indicates a tool name
 * that has no specific renderer, which is useful observability in itself.
 */
const USAGE_COUNTS: Map<string, number> = new Map();

/**
 * Register a renderer for a tool.
 *
 * @param tool - Canonical tool name (from CANONICAL_TOOL_ALIASES keys) or
 *   the sentinel "__generic__". The value is lowercased and trimmed.
 * @param renderer - Function mapping an ActivityEvent to an ActivityLine.
 */
export function registerActivity(tool: string, renderer: ActivityRenderer): void {
  const key = tool.trim().toLowerCase();
  if (key) {
    REGISTRY.set(key, renderer);
    // Initialise count at 0 for every newly registered capability so that
    // getZeroUseCanonicals() can surface it even before the first invocation.
    if (!USAGE_COUNTS.has(key)) USAGE_COUNTS.set(key, 0);
  }
}

/** Look up the renderer for a canonical name. FOR TESTS ONLY. */
export function getRenderer(canonical: string): ActivityRenderer | undefined {
  return REGISTRY.get(canonical.trim().toLowerCase());
}

/**
 * Return all registered non-generic canonical names. FOR TESTS ONLY.
 * Used by the derived-vs-declared coverage test.
 */
export function _getRegisteredCanonicalNames(): readonly string[] {
  return [...REGISTRY.keys()].filter((k) => k !== "__generic__");
}

/**
 * Map one ActivityEvent to one ActivityLine.
 *
 * Tool name is normalised to its canonical form before registry lookup, so
 * raw event tool names from any harness ("read_file", "Read", "Bash", …)
 * resolve to their renderer without each renderer registering every alias.
 *
 * Falls back to the generic renderer for unknown tools. The generic renderer
 * includes the tool name so the output is always informative.
 *
 * NEVER falls through to model prose. The key is always an `activity.*` key.
 */
export function renderActivity(event: ActivityEvent): ActivityLine {
  const canonical = toCanonical(event.tool);
  // Increment the usage counter for the resolved canonical name.
  // Uses the specific canonical when a renderer is registered for it;
  // falls through to "__generic__" when no specific renderer is found.
  const hasSpecific = REGISTRY.has(canonical);
  const countKey = hasSpecific ? canonical : "__generic__";
  USAGE_COUNTS.set(countKey, (USAGE_COUNTS.get(countKey) ?? 0) + 1);

  if (event.phase === "end" && event.ok === undefined) {
    return {key: "activity.end.unknown", tone: "default"};
  }

  const renderer = REGISTRY.get(canonical) ?? REGISTRY.get("__generic__");
  if (renderer) return renderer(event);
  // Absolute fallback if __generic__ is not registered (should not happen
  // after builtin-renderers.ts is imported, but defensive):
  return {
    key:
      event.phase === "end" && event.ok === false
        ? "activity.generic.end.error"
        : event.phase === "end"
          ? "activity.generic.end"
          : "activity.generic.start",
    params: { tool: event.tool || "tool" },
    tone: event.phase === "end" && event.ok === false ? "error" : "default",
  };
}

/**
 * Return a snapshot of per-canonical invocation counts.
 *
 * The keys are the full registered inventory, so iterating them names every
 * capability whether or not it has ever been invoked.
 *
 * Zero-use capabilities (dead capabilities) are visible as canonicals present
 * in the map with a value of 0. Call getZeroUseCanonicals() to enumerate them.
 */
export function getRendererUsageCounts(): ReadonlyMap<string, number> {
  // Return a copy so callers get a stable snapshot rather than a reference to
  // the live singleton (whose values change after each renderActivity call).
  return new Map(USAGE_COUNTS);
}

/**
 * Return canonical names that have been registered but never invoked.
 *
 * A registered capability with zero invocations is a dead capability: its
 * renderer exists but is never reached by real traffic. This is the signal
 * the P3 acceptance criterion requires to be visible.
 *
 * Only non-generic canonicals are included. The "__generic__" fallback
 * accumulates counts for all unrecognised tool names and is not a dead
 * capability in the same sense.
 */
export function getZeroUseCanonicals(): string[] {
  return [...USAGE_COUNTS.entries()]
    .filter(([name, count]) => name !== "__generic__" && count === 0)
    .map(([name]) => name);
}

/**
 * Reset the registry. FOR TESTS ONLY — not exported from the public barrel.
 */
export function _resetRegistry(): void {
  REGISTRY.clear();
  USAGE_COUNTS.clear();
}

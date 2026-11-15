/**
 * activity-lines public barrel — Layer 1: pure logic, zero React dependency.
 *
 * Provides the ActivityEvent → ActivityLine rendering pipeline used by the
 * session transcript UI to show what an agent is doing.
 *
 * Layer 1 is intentionally dependency-free so it can be used in non-React
 * contexts (workers, tests, server-side rendering) without pulling in the
 * full React tree. UI components that consume ActivityLine values live in
 * the parent package's component layer.
 *
 * Import only from this barrel. Internal module paths are implementation detail.
 */

// Locale bundles must load before any createTranslate() call.
import "./locales/index";

// Built-in renderers seed the registry as a side effect.
import "./builtin-renderers";

// ── Core types ──────────────────────────────────────────────────────────────
export type { ActivityEvent, ActivityLine, ActivityRenderer } from "./core";

// ── Canonical tool table ────────────────────────────────────────────────────
export {
  CANONICAL_TOOL_ALIASES,
  TOOL_LOOKUP,
  toCanonical,
  toCanonicalApp,
} from "./canonical-tools";

// ── Registry ────────────────────────────────────────────────────────────────
export {
  registerActivity,
  renderActivity,
  getRenderer,
  getRendererUsageCounts,
  getZeroUseCanonicals,
} from "./registry";
// Note: _resetRegistry and _getRegisteredCanonicalNames are test-only;
// import from ./registry directly in tests.

// ── Locale resolver ─────────────────────────────────────────────────────────
export {
  createTranslate,
  resolveLocale,
  registerLocale,
  getRegisteredLocales,
} from "./locale-resolver";

// ── Coalescing ──────────────────────────────────────────────────────────────
export { activityLinesToDisplay } from "./coalesce";

export { traceTurnSummary, traceWordingFamily, hasTraceSummaryPhrase } from "./trace-summary";
export { inflectDescription, workRunTitle } from "./work-summary";
export type { DescriptionTense, WorkRunStep } from "./work-summary";

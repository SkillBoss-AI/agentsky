/* AUTO-GENERATED — DO NOT EDIT
 * Single writer: scripts/generate-trace-tokens.mjs
 */

import type { CSSProperties } from "react";

/**
 * Every trace-theme token, as inline custom properties for one subtree.
 *
 * Use this when the kit's tokens should NOT be declared globally: spread it on
 * the element that wraps the panels. The values resolve through the host's own
 * `--ast-*` / `--fs-*` tokens where those exist and fall back to the kit's
 * standalone defaults where they do not, exactly as `tokens.css` does.
 *
 * Dark mode: the source tokens flip under `.dark`, so most entries need no
 * dark counterpart. `TRACE_TOKEN_BRIDGE_DARK` carries the few that resolve to
 * a different source variable in dark and must be applied under that ancestor.
 *
 * @example
 * <div style={TRACE_TOKEN_BRIDGE}>
 *   <FencedChart … />
 * </div>
 */
export const TRACE_TOKEN_BRIDGE = {
  "--tk-surface": "var(--ast-panel, #ffffff)",
  "--tk-canvas": "var(--ast-canvas, #f9f9f9)",
  "--tk-inset": "var(--ast-surface, #dfdfdf)",
  "--tk-page": "var(--ast-panel, #ffffff)",
  "--tk-text": "var(--ast-ink, #1a1c1f)",
  "--tk-text-2": "var(--ast-secondary-ink, #4d5157)",
  "--tk-text-3": "var(--ast-muted-ink, #4d5157)",
  "--tk-line": "var(--ast-line, color-mix(in oklab, #1a1c1f 8%, transparent))",
  "--tk-line-strong": "var(--ast-line-strong, color-mix(in oklab, #1a1c1f 12%, transparent))",
  "--tk-divider": "var(--ast-divider, color-mix(in oklab, #1a1c1f 5%, transparent))",
  "--tk-accent": "var(--ast-brand, #1683f3)",
  "--tk-accent-soft": "var(--ast-sky-soft, #e7f4fe)",
  "--tk-positive": "var(--ast-positive, #0a6e42)",
  "--tk-positive-bg": "color-mix(in srgb, var(--tk-positive) 12%, transparent)",
  "--tk-warning": "var(--ast-warning, #7d4900)",
  "--tk-warning-bg": "color-mix(in srgb, var(--tk-warning) 12%, transparent)",
  "--tk-danger": "var(--ast-danger, #b42318)",
  "--tk-danger-bg": "color-mix(in srgb, var(--tk-danger) 12%, transparent)",
  "--tk-text-caption": "var(--fs-caption, 11px)",
  "--tk-text-caption-lh": "var(--lh-caption, 16px)",
  "--tk-text-meta": "var(--fs-meta, 12px)",
  "--tk-text-meta-lh": "var(--lh-meta, 16px)",
  "--tk-text-ui": "var(--fs-ui, 13px)",
  "--tk-text-ui-lh": "var(--lh-ui, 20px)",
  "--tk-text-prose": "var(--fs-prose, 14px)",
  "--tk-text-prose-lh": "var(--lh-prose, 22px)",
  "--tk-text-subhead": "var(--fs-subhead, 15px)",
  "--tk-text-subhead-lh": "var(--lh-subhead, 20px)",
  "--tk-text-title": "var(--fs-title, 18px)",
  "--tk-text-title-lh": "var(--lh-title, 24px)",
  "--tk-text-display": "var(--fs-display, 24px)",
  "--tk-text-display-lh": "var(--lh-display, 29px)",
  "--tk-text-metric": "var(--fs-metric, 32px)",
  "--tk-text-metric-lh": "var(--lh-metric, 36px)",
  "--tk-radius-tiny": "calc(var(--corner-tiny, 4px) * var(--corner-radius-scale, 1))",
  "--tk-radius-control": "calc(var(--corner-control, 8px) * var(--corner-radius-scale, 1))",
  "--tk-radius-card": "calc(var(--corner-card, 10px) * var(--corner-radius-scale, 1))",
  "--tk-radius-bubble": "calc(var(--corner-bubble, 20px) * var(--corner-radius-scale, 1))",
  "--tk-radius-pill": "var(--radius-pill, 9999px)",
  "--tk-pad-xs": "var(--pad-xs, 4px)",
  "--tk-pad-sm": "var(--pad-sm, 8px)",
  "--tk-pad-md": "var(--pad-md, 12px)",
  "--tk-pad-lg": "var(--pad-lg, 16px)",
  "--tk-pad-xl": "var(--pad-xl, 24px)",
  "--tk-gap-xs": "var(--gap-xs, 4px)",
  "--tk-gap-sm": "var(--gap-sm, 8px)",
  "--tk-gap-md": "var(--gap-md, 12px)",
  "--tk-gap-lg": "var(--gap-lg, 16px)",
  "--tk-gap-xl": "var(--gap-xl, 24px)",
  "--tk-space-1": "var(--tk-pad-xs)",
  "--tk-space-2": "var(--tk-pad-sm)",
  "--tk-space-3": "var(--tk-pad-md)",
  "--tk-space-4": "var(--tk-pad-lg)",
  "--tk-space-6": "var(--tk-pad-xl)",
  "--tk-dur-fast": "var(--dur-fast, 60ms)",
  "--tk-dur-snap": "var(--dur-snap, 150ms)",
  "--tk-dur-base": "var(--dur-base, 200ms)",
  "--tk-ease-standard": "var(--ease-standard, cubic-bezier(0, 0, 0.2, 1))",
  "--tk-ease-snap": "var(--ease-snap, cubic-bezier(0.32, 0.72, 0, 1))",
  "--tk-weight-normal": "var(--font-weight-normal, 400)",
  "--tk-weight-medium": "var(--font-weight-medium, 500)",
  "--tk-weight-semibold": "var(--font-weight-semibold, 600)",
  "--tk-weight-bold": "var(--font-weight-bold, 700)",
  "--tk-font-mono": "var(--font-mono, var(--font-code, ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace))",
} as CSSProperties;

/** Dark-mode source overrides; apply under a `.dark` ancestor. */
export const TRACE_TOKEN_BRIDGE_DARK = {
  "--tk-surface": "var(--ast-panel, #212121)",
  "--tk-canvas": "var(--ast-canvas, #181818)",
  "--tk-inset": "var(--ast-surface, #282828)",
  "--tk-page": "var(--ast-panel, #212121)",
  "--tk-text": "var(--ast-ink, #eeece5)",
  "--tk-text-2": "var(--ast-secondary-ink, #b0ada5)",
  "--tk-text-3": "var(--ast-muted-ink, #b0ada5)",
  "--tk-line": "var(--ast-line, oklch(1 0 0 / 9%))",
  "--tk-line-strong": "var(--ast-line-strong, oklch(1 0 0 / 13%))",
  "--tk-divider": "var(--ast-divider, oklch(1 0 0 / 7%))",
  "--tk-accent": "var(--ast-brand, #55b8ff)",
  "--tk-accent-soft": "var(--ast-sky-soft, #0d2940)",
  "--tk-positive": "var(--ast-positive, #2dd47f)",
  "--tk-warning": "var(--ast-warning, #f0ab25)",
  "--tk-danger": "var(--ast-danger, #ff9080)",
} as CSSProperties;

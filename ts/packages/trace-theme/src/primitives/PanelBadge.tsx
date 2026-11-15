import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

export type PanelBadgeIntent = "neutral" | "accent" | "success" | "warning" | "error";

export interface PanelBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /**
   * Semantic colour intent for the badge.
   * - `neutral` (default): inset background, muted text
   * - `accent`: brand-accent tint
   * - `success`, `warning`, `error`: status signals
   */
  intent?: PanelBadgeIntent;
  children?: ReactNode;
}

/**
 * Opinionated badge styles keyed by intent. For accent/success/warning/error
 * intents, text uses --tk-text (the primary foreground token) rather than the
 * status colour itself, so contrast is governed by the host's --tk-text
 * definition. The status identity is carried by the background tint
 * (--tk-*-bg) and a color-mix() border. The neutral intent uses --tk-text-2
 * on an inset background with an explicit line border.
 */
const INTENT_STYLES: Record<PanelBadgeIntent, CSSProperties> = {
  neutral: {
    background: "var(--tk-inset)",
    color: "var(--tk-text-2)",
    border: "1px solid var(--tk-line)",
  },
  accent: {
    background: "var(--tk-accent-soft)",
    color: "var(--tk-text)",
    border: "1px solid color-mix(in srgb, var(--tk-accent) 35%, transparent)",
  },
  success: {
    background: "var(--tk-positive-bg)",
    color: "var(--tk-text)",
    border: "1px solid color-mix(in srgb, var(--tk-positive) 35%, transparent)",
  },
  warning: {
    background: "var(--tk-warning-bg)",
    color: "var(--tk-text)",
    border: "1px solid color-mix(in srgb, var(--tk-warning) 35%, transparent)",
  },
  error: {
    background: "var(--tk-danger-bg)",
    color: "var(--tk-text)",
    border: "1px solid color-mix(in srgb, var(--tk-danger) 35%, transparent)",
  },
};

/**
 * PanelBadge — a small pill-shaped label for status, categories, or counts.
 *
 * Only consumes `--tk-*` CSS custom properties and intent-specific safe
 * fallbacks. Zero imports from the host application.
 *
 * @example
 * ```tsx
 * <PanelBadge intent="success">running</PanelBadge>
 * <PanelBadge intent="neutral">14 tools</PanelBadge>
 * ```
 */
export function PanelBadge({
  intent = "neutral",
  children,
  style,
  ...rest
}: PanelBadgeProps) {
  const badgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    borderRadius: "var(--tk-radius-pill)",
    padding: "1px var(--tk-space-2)",
    fontSize: "var(--tk-text-meta)",
    lineHeight: "var(--tk-text-meta-lh)",
    fontWeight: "var(--tk-weight-semibold)" as CSSProperties["fontWeight"],
    whiteSpace: "nowrap",
    ...INTENT_STYLES[intent],
    ...style,
  };
  return (
    <span {...rest} style={badgeStyle}>
      {children}
    </span>
  );
}

PanelBadge.displayName = "PanelBadge";

import type { CSSProperties, ReactNode } from "react";

export interface PanelEmptyStateProps {
  /** Short headline — what is empty. */
  title: string;
  /** Optional one-line explanation or call to action. */
  description?: ReactNode;
  /**
   * Optional icon slot. Pass an SVG element or emoji string.
   * Rendered at 24 px above the title.
   */
  icon?: ReactNode;
}

/**
 * PanelEmptyState — a centred, vertically-stacked empty-state block for
 * use inside a PanelShell when a panel has no content to show.
 *
 * Only reads `--tk-*` CSS custom properties. Zero imports from the host
 * application.
 *
 * @example
 * ```tsx
 * <PanelEmptyState
 *   title="No tools called yet"
 *   description="Tool calls appear here as the agent runs."
 *   icon="🔧"
 * />
 * ```
 */
export function PanelEmptyState({
  title,
  description,
  icon,
}: PanelEmptyStateProps) {
  const wrapStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    gap: "var(--tk-space-2)",
    padding: "var(--tk-space-6)",
    color: "var(--tk-text-3)",
  };

  const iconStyle: CSSProperties = {
    fontSize: "var(--tk-text-display)",
    lineHeight: 1,
    marginBottom: "var(--tk-space-1)",
  };

  const titleStyle: CSSProperties = {
    fontSize: "var(--tk-text-ui)",
    lineHeight: "var(--tk-text-ui-lh)",
    fontWeight: "var(--tk-weight-semibold)" as CSSProperties["fontWeight"],
    color: "var(--tk-text-2)",
    margin: 0,
  };

  const descStyle: CSSProperties = {
    fontSize: "var(--tk-text-meta)",
    lineHeight: "var(--tk-text-meta-lh)",
    color: "var(--tk-text-3)",
    margin: 0,
    maxWidth: "18rem",
  };

  return (
    <div style={wrapStyle} role="status" aria-live="polite">
      {icon !== undefined && <span style={iconStyle}>{icon}</span>}
      <p style={titleStyle}>{title}</p>
      {description !== undefined && <p style={descStyle}>{description}</p>}
    </div>
  );
}

PanelEmptyState.displayName = "PanelEmptyState";

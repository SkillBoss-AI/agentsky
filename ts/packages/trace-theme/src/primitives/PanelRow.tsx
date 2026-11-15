import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

export interface PanelRowProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Left-side label rendered in --tk-text-3 (muted text).
   * Omit for a label-free full-width row.
   */
  label?: ReactNode;
  /** Right-side content. */
  children?: ReactNode;
  /** When true, draws a top border to separate from the previous row. */
  divider?: boolean;
}

/**
 * PanelRow — a single row inside a PanelShell.
 *
 * Renders a horizontal flex row with an optional label column on the left
 * and a content column on the right. All spacing and colour values come
 * exclusively from `--tk-*` tokens.
 *
 * @example
 * ```tsx
 * <PanelRow label="Model">claude-code</PanelRow>
 * <PanelRow label="Cost" divider>$0.002</PanelRow>
 * ```
 */
export function PanelRow({
  label,
  children,
  divider = false,
  style,
  ...rest
}: PanelRowProps) {
  const rowStyle: CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: "var(--tk-space-3)",
    padding: "var(--tk-space-2) var(--tk-space-4)",
    borderTop: divider ? "1px solid var(--tk-divider)" : undefined,
    fontSize: "var(--tk-text-ui)",
    lineHeight: "var(--tk-text-ui-lh)",
    ...style,
  };

  const labelStyle: CSSProperties = {
    flexShrink: 0,
    minWidth: "6rem",
    color: "var(--tk-text-3)",
    fontWeight: "var(--tk-weight-medium)" as CSSProperties["fontWeight"],
  };

  const valueStyle: CSSProperties = {
    flex: 1,
    color: "var(--tk-text)",
    overflowWrap: "break-word",
    wordBreak: "break-word",
  };

  if (label === undefined) {
    return (
      <div {...rest} style={rowStyle}>
        <div style={valueStyle}>{children}</div>
      </div>
    );
  }

  return (
    <div {...rest} style={rowStyle}>
      <div style={labelStyle}>{label}</div>
      <div style={valueStyle}>{children}</div>
    </div>
  );
}

PanelRow.displayName = "PanelRow";

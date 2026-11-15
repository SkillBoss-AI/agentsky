import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

export interface PanelShellProps extends HTMLAttributes<HTMLDivElement> {
  /** Content rendered inside the shell. */
  children?: ReactNode;
  /**
   * Visual variant.
   * - `default`: uses --tk-surface (the panel itself)
   * - `canvas`: uses --tk-canvas (the ground a panel sits on, one step below)
   * - `page`: uses --tk-page (the host's card background)
   *
   * `default` and `page` resolve to the same value now that the kit reads the
   * product's surfaces instead of a palette of its own. They were already
   * identical in light mode; the difference only ever existed in dark, and it
   * existed because the kit had a navy of its own. Kept as distinct names for
   * callers, and a candidate for removal once nothing distinguishes them.
   */
  variant?: "default" | "canvas" | "page";
}

const BG: Record<NonNullable<PanelShellProps["variant"]>, string> = {
  default: "var(--tk-surface)",
  canvas: "var(--tk-canvas)",
  page: "var(--tk-page)",
};

/**
 * PanelShell — the outermost container for a right-panel or inline panel.
 *
 * Only reads `--tk-*` CSS custom properties; zero imports from the host
 * application. Hosts retheme the entire kit by overriding tokens on `:root`.
 *
 * @example
 * ```tsx
 * <PanelShell variant="canvas">
 *   <PanelRow label="Status">running</PanelRow>
 * </PanelShell>
 * ```
 */
export function PanelShell({
  children,
  variant = "default",
  style,
  ...rest
}: PanelShellProps) {
  const shellStyle: CSSProperties = {
    background: BG[variant],
    color: "var(--tk-text)",
    borderRadius: "var(--tk-radius-card)",
    border: "1px solid var(--tk-line)",
    fontFamily: "inherit",
    fontSize: "var(--tk-text-ui)",
    lineHeight: "var(--tk-text-ui-lh)",
    overflow: "hidden",
    ...style,
  };
  return (
    <div {...rest} style={shellStyle}>
      {children}
    </div>
  );
}

PanelShell.displayName = "PanelShell";

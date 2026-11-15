import type { CSSProperties, HTMLAttributes } from "react";

export interface PanelCodeBlockProps extends HTMLAttributes<HTMLPreElement> {
  /**
   * Source code or terminal output to display.
   * Whitespace and newlines are preserved verbatim.
   */
  code: string;
  /**
   * Optional language tag shown in the top-right corner (e.g. `"bash"`,
   * `"json"`, `"typescript"`). Pure display only — no syntax highlighting.
   */
  language?: string;
  /**
   * Maximum visible height in pixels before the block becomes scrollable.
   * Defaults to 320 (roughly 16 lines at 20 px each).
   */
  maxHeight?: number;
}

/**
 * PanelCodeBlock — a scrollable, monospace code/output block for use inside
 * a panel.
 *
 * Uses `--tk-inset` as background and `--tk-line` for the border — both
 * derived from `--tk-*` tokens. Zero imports from the host application.
 *
 * No syntax highlighting is applied; the primitive is intentionally minimal
 * so a tool module can layer a highlighter on top without fighting this
 * component's own opinions.
 *
 * @example
 * ```tsx
 * <PanelCodeBlock code={shellOutput} language="bash" />
 * ```
 */
export function PanelCodeBlock({
  code,
  language,
  maxHeight = 320,
  style,
  ...rest
}: PanelCodeBlockProps) {
  const wrapStyle: CSSProperties = {
    position: "relative",
    borderRadius: "var(--tk-radius-control)",
    border: "1px solid var(--tk-line)",
    overflow: "hidden",
  };

  const preStyle: CSSProperties = {
    margin: 0,
    padding: "var(--tk-space-3) var(--tk-space-4)",
    background: "var(--tk-inset)",
    color: "var(--tk-text)",
    fontFamily: "var(--tk-font-mono)",
    fontSize: "var(--tk-text-meta)",
    lineHeight: "var(--tk-text-meta-lh)",
    overflowX: "auto",
    overflowY: "auto",
    maxHeight: `${maxHeight}px`,
    whiteSpace: "pre",
    wordBreak: "normal",
    ...style,
  };

  const langStyle: CSSProperties = {
    position: "absolute",
    top: "var(--tk-space-1)",
    right: "var(--tk-space-2)",
    fontSize: "var(--tk-text-meta)",
    lineHeight: "var(--tk-text-meta-lh)",
    color: "var(--tk-text-3)",
    fontFamily: "inherit",
    userSelect: "none",
    pointerEvents: "none",
  };

  return (
    <div style={wrapStyle}>
      {language !== undefined && (
        <span style={langStyle} aria-hidden="true">
          {language}
        </span>
      )}
      <pre {...rest} style={preStyle}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

PanelCodeBlock.displayName = "PanelCodeBlock";

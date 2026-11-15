"use client";

import type { ReactNode } from "react";
import { cn } from "./utils";

/**
 * Compatibility alias — palette selection is callable but all agents share
 * the canonical AgentSky blue identity mark.
 */
export type OrbColors = readonly [string, string, string];

// CSS custom-property references, not raw hex, so the palette stays in sync
// with the token sheet (--ast-sky-soft / --ast-brand / --ast-brand-deep).
const CANONICAL_MARK = [
  "var(--ast-sky-soft)",
  "var(--ast-brand)",
  "var(--ast-brand-deep)",
] as const;

export const orbPalettes = {
  astra: CANONICAL_MARK,
  green: CANONICAL_MARK,
  terracotta: CANONICAL_MARK,
  violet: CANONICAL_MARK,
  blue: CANONICAL_MARK,
  rose: CANONICAL_MARK,
  gold: CANONICAL_MARK,
} as const satisfies Record<string, OrbColors>;

export type OrbPalette = keyof typeof orbPalettes;

/** Always returns "astra" — all agent identities share the canonical blue mark. */
export function paletteForAgent(_label: string | null | undefined): OrbPalette {
  return "astra";
}

/**
 * LiquidOrb — the canonical agent identity mark for AgentSky.
 *
 * Renders a round pill using the `.liquid-orb` CSS class (defined in
 * globals.css). The class applies the brand blue background and the
 * inset shadow hairline that together define the "liquid glass" identity.
 *
 * Use `paletteForAgent(label)` to derive a palette key — it always returns
 * "astra" so all agents share the same canonical mark.
 *
 * @example
 * ```tsx
 * <LiquidOrb size={40} aria-label="Astra" />
 * ```
 */
export function LiquidOrb({
  size = 32,
  className,
  children,
  "aria-label": ariaLabel,
  "aria-hidden": ariaHidden,
}: {
  palette?: OrbPalette;
  colors?: OrbColors;
  size?: number;
  className?: string;
  /** A glyph laid over the orb — an icon that names what the mark stands for. */
  children?: ReactNode;
  "aria-label"?: string;
  "aria-hidden"?: boolean;
}) {
  return (
    <span
      role={ariaHidden ? undefined : "img"}
      aria-label={ariaHidden ? undefined : ariaLabel}
      aria-hidden={ariaHidden}
      className={cn("liquid-orb relative block shrink-0", className)}
      style={{ width: size, height: size }}
    >
      {children}
    </span>
  );
}

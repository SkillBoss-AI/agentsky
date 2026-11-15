/**
 * annotation-design-types.ts
 *
 * Shared types for Codex-format design tweaks.
 *
 * These are used by the design editor (host-side), the preview picker runtime
 * (applies changes live to the page), and the brief assembler (generates the
 * Requested changes block sent to the agent).
 */

/**
 * The 19 scalar / colour CSS properties from Codex's `Cs` array (verbatim,
 * byte ~2,641,000 of app.asar). Exposed in the design editor.
 */
export const SCALAR_PROPS = [
  "color",
  "background-color",
  "font-size",
  "font-family",
  "font-weight",
  "border-radius",
  "border-color",
  "border-width",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "width",
  "height",
  "opacity",
] as const;

/**
 * The 6 flex layout properties from Codex's `ws` array (verbatim,
 * byte ~2,641,000 of app.asar). Shown below the scalar section.
 */
export const FLEX_PROPS = [
  "flex-direction",
  "justify-content",
  "align-items",
  "gap",
  "row-gap",
  "column-gap",
] as const;

export type ScalarProp = (typeof SCALAR_PROPS)[number];
export type FlexProp = (typeof FLEX_PROPS)[number];
export type DesignProp = ScalarProp | FlexProp;

/** All 25 properties together, for iterating or as a Set. */
export const ALL_DESIGN_PROPS: readonly DesignProp[] = [
  ...SCALAR_PROPS,
  ...FLEX_PROPS,
];

/**
 * One modified property in a design tweak session.
 * Matches the shape Codex's `s7t()` function produces (byte ~27,396,000).
 */
export type DesignTweak = {
  property: DesignProp;
  previousValue: string;
  nextValue: string;
};

/**
 * The design-editor state for one annotated element.
 * Keyed by the selection id of the primary `design-at` selection.
 */
export type DesignEditorState = {
  /** CSS selector that re-finds the element in the preview document. */
  selector: string | null;
  /** Computed CSS values at the moment the user clicked (alt+click). */
  computed: Record<string, string>;
  /** User-modified values in the current session (property → new value). */
  draft: Record<string, string>;
};

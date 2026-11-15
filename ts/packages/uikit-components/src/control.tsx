/**
 * Control geometry: the one height scale and the one set of surfaces every
 * button-like and field-like control is built from, so any two controls that
 * share a row share a height and a corner.
 *
 * Heights are 44px on touch screens (the touch-target floor) and the listed
 * size on a fine pointer: xs 28, sm 32, md 36, lg 40. Every field corner is
 * `rounded-control`; only icon-only buttons are round.
 */
export const controlHeightClassName = {
  xs: "h-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:h-7 [@media(hover:hover)_and_(pointer:fine)]:min-h-0",
  sm: "h-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:h-8 [@media(hover:hover)_and_(pointer:fine)]:min-h-0",
  md: "h-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:h-9 [@media(hover:hover)_and_(pointer:fine)]:min-h-0",
  lg: "h-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:h-10 [@media(hover:hover)_and_(pointer:fine)]:min-h-0",
} as const;

export type ControlSize = keyof typeof controlHeightClassName;

/**
 * Field surfaces. `field` is the raised card surface toolbars use (search,
 * sort, filters); `form` is the flat surface of a field inside a form.
 */
export const controlSurfaceClassName = {
  field: "rounded-control border border-border bg-card shadow-[var(--shadow-control)]",
  form: "rounded-control border border-input bg-transparent",
} as const;

export type ControlSurface = keyof typeof controlSurfaceClassName;

/** Disabled controls keep readable ink and a quiet surface across native and Base UI state attributes. */
export const disabledControlClassName =
  "[&:is(:disabled,[aria-disabled=true],[data-disabled])]:opacity-100! [&:is(:disabled,[aria-disabled=true],[data-disabled])]:bg-surface! [&:is(:disabled,[aria-disabled=true],[data-disabled])]:text-muted-ink! [&:is(:disabled,[aria-disabled=true],[data-disabled])]:border-line! [&:is(:disabled,[aria-disabled=true],[data-disabled]):is([aria-pressed=true],[aria-selected=true],[data-active])]:border-muted-ink!";

"use client";

// RailRow — the one row in the playground rail.
//
// Every entry in that column is the same shape: a leading mark, a label that
// truncates, and an optional trailing figure. Before this component each of
// them was written by hand at its own call site, and measured on the rendered
// page the rail had four right edges (272 / 297 / 266 / 260 — one of them past
// the 236px rail itself), three left edges (68 / 76 / 141), and two different
// vocabularies for "selected": a filled background on the nav rows and a white
// card with a shadow on the session rows. None of that was a mistake anyone
// made; it is what happens when the same job is implemented five times.
//
// So the geometry lives here and nowhere else. A caller chooses a variant and
// supplies content; it cannot set its own height, padding or selected state,
// because those are exactly the things that drifted.

import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "./utils";

/** How deep the row sits in the rail's hierarchy.
 *
 *  `nav` and `group` are top level and share one left edge; `option` is a
 *  child of a group and is inset by one step. The inset is the ONLY geometric
 *  difference between them — depth is expressed by indentation, not by giving
 *  each level its own height or its own selected treatment. */
export type RailRowDepth = "top" | "child";

type RailRowProps = {
  /** Leading mark: a lucide icon at 16px, or a provider tile. Always present —
   *  a row without one breaks the label's left edge for every row after it. */
  lead: ReactNode;
  /** The row's primary text. Truncates; an optional subtitle is the only
   *  supported second line. */
  label: ReactNode;
  subtitle?: ReactNode;
  subtitleTone?: "muted" | "error";
  /** Optional trailing figure — a price, a count. Content-sized and
   *  right-aligned against the row's shared right edge, so sibling figures
   *  align without reserving a fixed column: a fixed 56px column cost every
   *  label 56px of text in a ~220px rail whether or not a figure existed. */
  trailing?: ReactNode;
  /** Icon-only rail collapse, owned here rather than by call-site geometry. */
  compact?: boolean;
  depth?: RailRowDepth;
  active?: boolean;
  /** Optional selected emphasis. Default preserves the product-wide rail
   *  treatment; dense session rows may opt into the quieter surface. */
  activeTone?: "default" | "soft";
  disabled?: boolean;
  href?: string;
  /** Next.js link prefetching for this row. Rows in a list that opens all at
   *  once pass false; the route behind them renders dynamically. */
  prefetch?: boolean;
  /** Tab order, for rows that are options in a composite widget whose focus
   *  stays on its own input. */
  tabIndex?: number;
  /** Opens in a new tab, with the rel a new tab needs. */
  newWindow?: boolean;
  onClick?: () => void;
  /** Escape hatch for layout the parent owns (margins, grid placement). Cannot
   *  reach the row's own geometry: height, padding and selected state are not
   *  overridable, which is the point of the component. */
  className?: string;
  title?: string;
  /** Identity for callers that place a row inside a composite widget, such as
   *  a listbox option an owning combobox points at. */
  id?: string;
  role?: string;
  "aria-selected"?: boolean;
  "aria-label"?: string;
  "aria-current"?: "page" | undefined;
} & Record<`data-${string}`, unknown>;

/** One shared geometry for every row in the rail.
 *
 *  44px is the touch floor and the rail's vertical rhythm. `px-2` on a row
 *  inside the rail's `px-3` container puts every label's left edge on the same
 *  x. `grid-cols-[auto_minmax(0,1fr)_auto]` makes the trailing figure a real
 *  column: `minmax(0,…)` is what lets the label actually shrink, and without
 *  it the row sizes to its content and the figures stop lining up — measured,
 *  that is exactly how three prices ended at 308 / 302 / 325. */
/** 28px on a mouse, 44px on a finger.
 *
 *  A rail row is a line in a list, not a button in a form: at 44px everywhere,
 *  five nav rows and four comparisons filled the column and the bottom third of
 *  the rail sat empty (chairman, 2026-08-24: 这个太丑恶了). Codex and Linear
 *  run this list at 28-30px. The touch floor still applies where it means
 *  something — a coarse pointer keeps the 44. */
const ROW =
  "grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 " +
  "rounded-[var(--app-rail-row-radius)] px-2 text-left text-[length:var(--app-rail-nav-size)] leading-5 font-normal transition-colors " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** One line: the fixed 28/44px line height above.
 *
 *  Two lines: the same rhythm cannot hold 20px of label plus 16px of subtitle
 *  inside 32px, and it did not — the two lines were clipped together with no
 *  air between them. A two-line row keeps the 44px touch floor as its MINIMUM
 *  and pads instead of clipping. */
const ROW_LINES = {
  one: "h-11 [@media(hover:hover)_and_(pointer:fine)]:h-[var(--app-rail-row-height)]",
  two: "min-h-11 py-1",
} as const;

/** One vocabulary for "selected", used by every depth. A filled surface — not
 *  a card with a shadow, which reads as a different kind of object, and never
 *  a brand fill (D2). */
const STATE = {
  active: "bg-[var(--app-rail-active)] text-[var(--app-rail-active-ink)]",
  activeSoft: "bg-[var(--app-rail-active)] text-[var(--app-rail-active-ink)]",
  idle: "text-[var(--app-rail-ink)] hover:bg-[var(--app-rail-hover)] active:bg-surface",
  disabled: "cursor-default bg-surface text-muted-ink",
} as const;

export function RailRow({
  lead,
  label,
  subtitle,
  subtitleTone = "muted",
  trailing,
  compact = false,
  depth = "top",
  active = false,
  activeTone = "default",
  disabled = false,
  href,
  prefetch,
  tabIndex,
  newWindow = false,
  onClick,
  className,
  ...rest
}: RailRowProps) {
  const classes = cn(
    ROW,
    ROW_LINES[subtitle && !compact ? "two" : "one"],
    depth === "child" && "pl-3",
    compact && "grid-cols-1 justify-items-center px-0",
    disabled
      ? STATE.disabled
      : active
        ? activeTone === "soft" ? STATE.activeSoft : STATE.active
        : STATE.idle,
    className,
  );

  const body = (
    <>
      <span className="grid size-4 shrink-0 place-items-center text-current">{lead}</span>
      {!compact && (
        <>
          <span className={cn("min-w-0", subtitle ? "leading-[1.25]" : "truncate")}>
            <span className={cn(subtitle && "block truncate font-medium")}>{label}</span>
            {subtitle && (
              <span className={cn("block truncate text-meta", subtitleTone === "error" ? "text-destructive" : "text-faint")}>
                {subtitle}
              </span>
            )}
          </span>
          {trailing ? (
            <span className="shrink-0 text-right font-mono text-meta tabular-nums">
              {trailing}
            </span>
          ) : null}
        </>
      )}
    </>
  );

  if (href && !disabled) {
    return (
      <Link
        href={href}
        prefetch={prefetch}
        tabIndex={tabIndex}
        className={classes}
        onClick={onClick}
        {...(newWindow ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        {...rest}
      >
        {body}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      aria-disabled={disabled || undefined}
      className={classes}
      {...rest}
    >
      {body}
    </button>
  );
}

/** The row's own geometry, for the two call sites whose content is richer than
 *  lead + label + trailing (a group header carries a disclosure chevron; the
 *  footer carries an avatar menu). They compose their own children but must not
 *  restate the height, padding, radius or focus ring — that restatement is what
 *  produced four right edges. Selected state is appended by the caller from
 *  RAIL_ROW_ACTIVE so there is still one spelling of it. */
/**
 * Rail row geometry with no colour: the grid, the height (28 under a mouse, 44
 * under a finger), the padding, the gap and the focus ring. Rows that paint
 * their own resting and selected states — the session rows, which dim while
 * pending and carry a filled selected state — compose this and add colour.
 */
export const RAIL_ROW_GEOMETRY = cn(ROW, ROW_LINES.one);

/** Text-only chat rows: no lead column, so a chat's title starts on the left edge of the list heading above it, as
 *  the Mac's rail and Claude Code's sidebar align them. */
export const RAIL_ROW_TEXT_GEOMETRY =
  cn(RAIL_ROW_GEOMETRY, "grid-cols-[minmax(0,1fr)_auto]");

/** Geometry for a row whose label may wrap to a second line (the task list):
 *  the same grid, padding and focus ring, with the fixed height relaxed to a
 *  minimum so a wrapped label grows the row instead of overflowing it. */
export const RAIL_ROW_WRAP_GEOMETRY =
  cn(ROW, "min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-[var(--app-rail-row-height)] py-1");

/** Geometry plus the default rail skin: quiet by default, surface on hover. */
export const RAIL_ROW_SHELL =
  RAIL_ROW_GEOMETRY + " text-[var(--app-rail-ink)] hover:bg-[var(--app-rail-hover)]";

/** One spelling of "this row is selected", shared with RailRow. */
export const RAIL_ROW_ACTIVE = STATE.active;

/**
 * The air around the rail's one primary action.
 *
 * `RailList` spaces rows by 1px because a row's height IS the rhythm. A
 * filled control is not a row and cannot take that contract: the New Chat
 * button carries a solid ink fill, and butting the first nav row against its
 * bottom edge left them touching at exactly 0px — measured on the live rail,
 * New Chat ended at y=84 and Arena began at y=84. Two things of different
 * weight sharing an edge read as one crowded object, which is the opposite of
 * what the fill is for.
 *
 * So the action is bounded on BOTH sides by the same 8px, and that symmetry
 * is the point: equal air is how a band says "I am my own group" without
 * spending a label on it. `RailSectionLabel` remains the break between two
 * lists of rows; this is the break between the action and the list.
 */
export const RAIL_ACTION_BAND = "my-2";

/**
 * The rhythm of a column of rows.
 *
 * `RailRow` owns the row. Nothing owned the LIST, so the space between rows
 * was written at each call site and came out three different ways inside one
 * 200px column: 2px between the nav rows, 6px between the threads, and the
 * section label's own padding between groups. Measured on the live rail that
 * is a 34 / 36 / 38px pitch — three lists that happen to be stacked, which is
 * what reads as clutter long before any individual row looks wrong.
 *
 * The list owns the one gap between rows: 1px, so a 28px row lands on a
 * 29px pitch of the Omnigent sidebar this rail is measured against, and two
 * adjacent hover or selected fills never merge into one slab. The row's own
 * height is the rest of the rhythm — 28px on a mouse, 44px under a finger.
 *
 * Vertical breaks come from `RailSectionLabel`, the one element entitled to
 * spend space on saying where a group starts. A caller that wants air between
 * two groups adds a label, not a gap. The one exception is a filled control,
 * which is not a row: it wears `RAIL_ACTION_BAND` and stands outside the list.
 */
export function RailList({
  as: Tag = "div",
  className,
  children,
  ref,
  ...rest
}: {
  /** `nav` for a group of destinations, `div` for a list of content. */
  as?: "nav" | "div";
  className?: string;
  children: ReactNode;
  ref?: React.Ref<HTMLElement>;
} & Record<`aria-${string}`, unknown> & Record<`data-${string}`, unknown>) {
  return (
    <Tag ref={ref as never} className={cn("flex min-w-0 flex-col gap-px", className)} {...rest}>
      {children}
    </Tag>
  );
}

/**
 * The quiet label above a group of rows ("Comparisons", "Chats").
 *
 * It starts on the same x as the text it introduces, and which x that is
 * depends on whether those rows carry a mark. A row with a lead icon puts its
 * words at the row's `px-2` plus a 16px cell and `gap-2` — 32px, which
 * `pl-8` spells on the 4px grid. A row with no mark leads with its own words
 * at 8px. Matching the wrong one puts the label under the marks instead of
 * under the words, which is the defect this prop exists to prevent; measured
 * before, they were 8px apart.
 *
 * The rail's chat list used to carry its own copy of this element, differing
 * only in that padding and in case. Two implementations of one job is how a
 * column ends up with two label treatments, so there is one here and the
 * difference is a prop.
 *
 */
export function RailSectionLabel({
  align = "marks",
  action,
  first = false,
  children,
}: {
  /** The first label in its column: no gap above it, since nothing precedes it
   *  to be separated from. */
  first?: boolean;
  /** `words` sits under the labels of rows that carry a lead mark; `marks`
   *  sits on the row's own left padding. */
  align?: "words" | "marks";
  /** A quiet control at the label's right edge, such as the list filter. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-7 min-w-0 items-center gap-1 pr-1 text-[length:var(--app-rail-label-size)] leading-[18px] font-normal text-[color:var(--app-rail-muted)]",
        !first && "mt-[var(--app-rail-section-gap)]",
        align === "words" ? "pl-8" : "pl-2",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {action}
    </div>
  );
}

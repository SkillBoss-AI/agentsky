"use client";

// Tooltip — the product's hover/focus tooltip, built on Base UI.
//
// Its three exports and their contracts are unchanged; what is gone is the
// floating layer underneath them. That layer was ~150 lines of this file doing
// what a positioning engine does: createPortal, a getBoundingClientRect pass
// per side, viewport clamping with its own 8px margin, a manual top↔bottom
// flip, capture-phase scroll and resize listeners to re-anchor a fixed-position
// box, and a two-pass layout effect whose own comment records the infinite
// loop it had to be written around ("Maximum update depth exceeded").
//
// Base UI owns all of that. What stays here is the part that is ours: the
// wrapper span every call site styles, the trigger's element-cloning contract,
// and the popup's skin.
//
// The behaviours this file must keep, taken from the implementation it
// replaces rather than from what the new one happens to do:
//
//   1. opens on hover AND on focus, closes on leave and blur
//   2. no open delay
//   3. escapes ancestor overflow: hidden/clip (it is portaled)
//   4. stays inside the viewport, with 8px of margin, flipping side when the
//      requested one has no room
//   5. 6px between trigger and popup — align and sideOffset were already
//      being passed by tools-entry, where BOTH implementations spread them
//      onto the div and neither honoured them; they reach the positioner now
//   6. never eats a pointer event
//   7. side: top | right | bottom | left, default top
//   8. the wrapper span MERGES the caller's className rather than replacing
//      `relative inline-flex` — a rail row makes it `flex w-full min-w-0`
//   9. `render={<button/>}` keeps the element's own children when it has any
//      and receives TooltipTrigger's children when it does not
//  10. role="tooltip", wired to the trigger by aria-describedby
//  11. data-slot="tooltip" / "tooltip-trigger" / "tooltip-content", and
//      data-side on the content

import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useId,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";

import { cn } from "./utils";

type TooltipSide = "top" | "right" | "bottom" | "left";

type TooltipTriggerDomProps = HTMLAttributes<HTMLElement> & {
  "data-slot"?: string;
};

/** The id shared by a trigger's aria-describedby and its content.
 *
 *  Base UI does not wire these together — measured, its trigger carries an id
 *  and a data attribute but no aria-describedby, open or closed. The
 *  implementation this replaces described the trigger unconditionally, which
 *  is what keeps a control whose only name is its tooltip reachable from the
 *  markup alone, so that contract is kept here rather than dropped. */
const TooltipIdContext = createContext<string | null>(null);

/** Gap between the trigger and the tooltip, in px. */
const TOOLTIP_OFFSET = 6;
/** Clear space kept between the tooltip and the viewport edge, in px. */
const VIEWPORT_MARGIN = 8;

/** Hover/focus tooltip with a portaled, viewport-clamped body. */
export function Tooltip({
  children,
  className,
  ...props
}: { children?: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  const contentId = `tooltip-${useId()}`;
  return (
    // disableHoverablePopup: this popup is a label, not a surface to move the
    // pointer into. Base UI otherwise keeps it open while the pointer travels
    // toward it, which for a pointer-events: none label means it lingers.
    <BaseTooltip.Root disableHoverablePopup>
      <TooltipIdContext.Provider value={contentId}>
      <span
        data-slot="tooltip"
        // Merged, not overwritten: spreading props after a bare className let a
        // caller's class silently drop `relative inline-flex`, which is what
        // anchors the tooltip. A caller that needs the wrapper to fill its row
        // (a grid trigger whose columns must line up across rows) also has to
        // be able to add `flex-1` without losing the anchor.
        className={cn("relative inline-flex", className)}
        {...props}
      >
        {children}
      </span>
      </TooltipIdContext.Provider>
    </BaseTooltip.Root>
  );
}

export function TooltipTrigger({
  render,
  children,
  ...props
}: {
  render?: ReactElement | ((props: TooltipTriggerDomProps) => ReactNode);
  children?: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  // delay={0}: Base UI waits before opening. The tooltip this replaces
  // appeared on the first mouseenter, and these are labels on icon-only
  // controls — a control whose only name is its tooltip cannot make the user
  // wait to learn it.
  const contentId = useContext(TooltipIdContext);
  const common = {
    delay: 0,
    closeDelay: 0,
    "data-slot": "tooltip-trigger",
    "aria-describedby": contentId ?? undefined,
    ...props,
  };

  if (typeof render === "function") {
    return <BaseTooltip.Trigger {...common} render={(p) => render(p) as ReactElement} />;
  }

  if (isValidElement(render)) {
    const element = render as ReactElement<{ children?: ReactNode }>;
    // The `render` element supplies the DOM node (e.g. a <button>); the
    // TooltipTrigger children supply its CONTENT (e.g. the icon). Without
    // this, every `render={<button/>}>{icon}` control renders an empty,
    // icon-less button.
    const withContent =
      element.props.children != null ? element : cloneElement(element, undefined, children);
    return <BaseTooltip.Trigger {...common} render={withContent} />;
  }

  return <BaseTooltip.Trigger {...common} render={<span />}>{children}</BaseTooltip.Trigger>;
}

export function TooltipContent({
  className,
  side = "top",
  align,
  sideOffset = TOOLTIP_OFFSET,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  side?: TooltipSide;
  /** Where the popup lines up along the side. */
  align?: "start" | "center" | "end";
  /** Gap between trigger and popup, in px. Defaults to the product's 6. */
  sideOffset?: number;
}) {
  const contentId = useContext(TooltipIdContext);
  return (
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={VIEWPORT_MARGIN}
        className="z-tooltip"
      >
        <BaseTooltip.Popup
          // Base UI does not set this itself: its popup is generic, and a
          // tooltip that is not announced as one is just a floating div.
          role="tooltip"
          id={contentId ?? undefined}
          data-slot="tooltip-content"
          className={cn(
            "pointer-events-none z-tooltip inline-flex w-max max-w-[min(20rem,var(--available-width),calc(100vw-16px))] items-center gap-2 rounded-control border border-line bg-panel px-2 py-1.5 text-meta text-ink shadow-[var(--shadow-overlay)] origin-(--transform-origin) transition-[scale,opacity] duration-fast data-starting-style:scale-[.98] data-starting-style:opacity-0 data-ending-style:scale-[.98] data-ending-style:opacity-0",
            className,
          )}
          {...props}
        >
          {children}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  );
}

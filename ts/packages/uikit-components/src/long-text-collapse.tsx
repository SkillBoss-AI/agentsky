"use client";

// A cap on how much vertical space one message may take before the reader
// gets a say. A 16k-character answer is not more readable for being fully
// expanded — it buries every turn after it, and in a comparison deck it
// pushes the next column's answer off the screen entirely.

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "./button";
import { cn } from "./utils";

/** Below this a message is never even measured. Raw length is a cheap way to
 *  skip the obviously-short; it is not what decides whether to clip. */
const CHAR_THRESHOLD = 1000;

/** Above this an overflowing message additionally *starts* clipped, so a very
 *  long reply opens as a preview rather than a wall. Between the two it stays
 *  open with a Collapse control. */
const COLLAPSE_BY_DEFAULT_THRESHOLD = 3000;

type Measurement = { overflows: boolean };

const DEFAULT_LABELS = { expand: "See all", collapse: "Collapse" };

export function LongTextCollapse({
  rawText,
  children,
  defaultExpanded,
  charThreshold = CHAR_THRESHOLD,
  collapseThreshold = COLLAPSE_BY_DEFAULT_THRESHOLD,
  collapsedHeightPx = 352,
  labels = DEFAULT_LABELS,
  buttonClassName,
  className,
}: {
  /** The message text. Used only to skip measuring obviously-short messages;
   *  whether to clip is decided by what the browser actually laid out. */
  rawText: string;
  children: ReactNode;
  /** Force the initial state. Omitted: long text starts clipped, the rest open. */
  defaultExpanded?: boolean;
  charThreshold?: number;
  collapseThreshold?: number;
  /** Height of the clipped preview, in pixels. A number rather than a class
   *  because overflow has to be computable while the content is *not* clamped:
   *  reading it back from a class means it can only be known in one of the two
   *  states, and the control disappears in the other. */
  collapsedHeightPx?: number;
  /** The control's two labels. */
  labels?: { expand: string; collapse: string };
  /** Merged onto the control, for a surface whose ink is not `muted-ink`. */
  buttonClassName?: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  // Raw length counts markdown syntax the reader never sees. One short
  // sentence carrying a 1200-character signed URL cleared the old threshold
  // and was clipped, faded and made inert with nothing to reveal. Only the
  // laid-out height can answer this, so it is measured — before paint, so a
  // message that turns out to fit is never seen clipped.
  const eligible = rawText.length > charThreshold;
  const measure = useCallback(() => {
    const el = contentRef.current;
    if (!el) return;
    // The inner box is never clamped, so its height is the content's natural
    // height in every state. Comparing that against the limit answers "would
    // this overflow" whether the message is currently clipped or expanded —
    // which is what keeps the Collapse control from vanishing on expand, and
    // what lets a later narrowing bring the control back.
    setMeasurement({ overflows: el.getBoundingClientRect().height > collapsedHeightPx + 1 });
  }, [collapsedHeightPx]);

  // Until measured, and whenever the content fits, nothing is clipped and no
  // control is offered. Clipping is applied only to something proven to
  // overflow, so `inert` can never hide reachable content.
  const overflows = measurement?.overflows ?? false;
  const expanded =
    userExpanded ?? defaultExpanded ?? rawText.length <= collapseThreshold;
  const clipped = eligible && overflows && !expanded;

  useLayoutEffect(() => {
    // Not eligible: the children render untouched below, so there is no clip,
    // no control, and nothing to measure.
    if (!eligible) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // Observed for the component's whole life, in both states. A message that
    // fits today overflows after the panel narrows or a late image lands, and
    // one that overflows can come to fit — both directions have to be caught,
    // so the observer is never disconnected while the message is mounted.
    const observer = new ResizeObserver(measure);
    const el = contentRef.current;
    if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [eligible, measure, rawText]);

  const toggle = () => {
    setUserExpanded(!expanded);
    // Collapsing from the bottom of a long message would leave the reader
    // below the text they just folded; bring its start back into view.
    if (expanded) requestAnimationFrame(() => rootRef.current?.scrollIntoView({ block: "nearest" }));
  };

  if (!eligible) return <>{children}</>;

  return (
    <div ref={rootRef} className={cn("min-w-0", className)}>
      <div
        {...(clipped ? { inert: true } : {})}
        // `inert` while clipped: `overflow-hidden` only hides pixels, so every
        // link and control below the fold stayed in the tab order. The fade is
        // a mask, not an overlay, so it ends in whatever surface is behind the
        // text — a translucent bubble included — with no colour to keep in step.
        className={clipped ? "overflow-hidden [mask-image:linear-gradient(to_bottom,black_calc(100%_-_3rem),transparent)]" : undefined}
        style={clipped ? { maxHeight: collapsedHeightPx } : undefined}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {overflows && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={toggle}
          aria-expanded={expanded}
          className={cn("mt-1.5 text-muted-ink", buttonClassName)}
        >
          {expanded ? (
            <ChevronUp aria-hidden className="size-3" />
          ) : (
            <ChevronDown aria-hidden className="size-3" />
          )}
          {expanded ? labels.collapse : labels.expand}
        </Button>
      )}
    </div>
  );
}

import type { ReactNode } from "react";
import { TooltipContent } from "./tooltip";
import { cn } from "./utils";

/**
 * HoverCard — what a list row says about itself on hover, as a card rather
 * than a tooltip.
 *
 * Codex's thread card, taken as the reference (Xiaoyin, 2026-09-10: make the
 * thread row's hover tooltip the white Codex card, pixel for pixel, and make
 * it part of the design system): a white surface on the hairline with the
 * overlay shadow, the context radius, 320px wide, 16/12 padding; the first
 * line is the thing's name in semibold with its age at the right edge, and
 * every line after it is a fact about where it lives — a mark and a few words
 * (`HoverCardRow`).
 *
 * `TooltipContent` stays the word-or-two black tooltip for controls; this is
 * the same positioned popup with a card's surface and typography, so a row
 * that has more to say than a label does not get a black column of prose.
 * Compose it inside a `Tooltip` exactly like `TooltipContent`.
 */
export function HoverCard({
  title,
  meta,
  side = "right",
  align = "start",
  sideOffset = 8,
  className,
  children,
  ...props
}: Omit<Parameters<typeof TooltipContent>[0], "title"> & {
  /** The name of the thing, one line, semibold. */
  title: ReactNode;
  /** Its age or count, at the right edge of the title line — "24m", "1d". */
  meta?: ReactNode;
}) {
  return (
    <TooltipContent
      side={side}
      align={align}
      sideOffset={sideOffset}
      data-slot="hover-card"
      className={cn(
        "flex w-[320px] max-w-[min(20rem,calc(100vw-16px))] flex-col items-stretch gap-2 rounded-context border-line bg-canvas px-4 py-3 text-ui text-ink",
        className,
      )}
      {...props}
    >
      <span className="flex items-baseline gap-3">
        <span className="line-clamp-2 min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{title}</span>
        {meta != null && meta !== "" && (
          <span className="shrink-0 whitespace-nowrap text-meta tabular-nums text-faint">{meta}</span>
        )}
      </span>
      {children}
    </TooltipContent>
  );
}

/** One fact line under a HoverCard's title: an 18px mark, then the words. */
export function HoverCardRow({ icon, className, children }: { icon?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <span data-slot="hover-card-row" className={cn("flex min-w-0 items-center gap-2", className)}>
      {icon && <span className="flex size-[18px] shrink-0 items-center justify-center text-secondary-ink [&>svg]:size-[18px]">{icon}</span>}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

import { cn } from "./utils"

/**
 * Truncate in the middle, so the end survives.
 *
 * `truncate` cuts the tail, which is the wrong end for almost everything this
 * product shows: `src/components/playground/comparison-rail.tsx` becomes
 * `src/components/play…` and every path in the list looks identical;
 * `claude-opus-5-20260514` becomes `claude-opus-5-2…`. The informative part of
 * a path, a model id, a branch name or a session id is its end.
 *
 * Pure CSS, no measurement: the head flexes and ellipsises, the tail is pinned
 * at its natural width. That means it is correct on the server, correct before
 * hydration, and correct while the container is animating — none of which is
 * true of a JavaScript implementation that measures.
 *
 * `title` carries the whole string, so hovering still shows it in full.
 */
function MiddleTruncate({
  children,
  tail = 12,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "children"> & {
  children: string
  /** Characters kept at the end. Long enough for a file name, short enough to leave room. */
  tail?: number
}) {
  const text = children ?? ""
  // Nothing to cut: one span, no seam for a selection or a screen reader to
  // trip over. The split only happens when it can actually save room.
  if (text.length <= tail + 4) {
    return (
      <span className={cn("truncate", className)} title={text} {...props}>
        {text}
      </span>
    )
  }

  const cut = text.length - tail
  return (
    <span
      data-slot="middle-truncate"
      className={cn("flex min-w-0 items-baseline", className)}
      title={text}
      {...props}
    >
      <span className="truncate">{text.slice(0, cut)}</span>
      <span className="shrink-0 whitespace-pre">{text.slice(cut)}</span>
    </span>
  )
}

export { MiddleTruncate }

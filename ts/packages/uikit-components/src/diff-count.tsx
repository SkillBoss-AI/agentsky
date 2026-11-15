import { cn } from "./utils";

/**
 * Lines added and removed by a change: "+12 −3", added in success green and
 * removed in destructive red, with tabular figures. A zero side is left out.
 * A count that changes over time (unread, waiting) is a NumberBadge instead.
 */
export function DiffCount({
  added,
  removed,
  className,
}: {
  added: number;
  removed: number;
  className?: string;
}) {
  return (
    <span data-slot="diff-count" className={cn("inline-flex shrink-0 gap-2 text-meta tabular-nums", className)}>
      {added > 0 && <span className="text-success-foreground">+{added}</span>}
      {removed > 0 && <span className="text-destructive">−{removed}</span>}
    </span>
  );
}

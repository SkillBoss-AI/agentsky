// Ported from tyny: ts/apps/tycoon/components/ui/NumberBadge.tsx
// A compact numeric badge used in rail rows and list headers.

import { cn } from "./utils";
import { badgeVariants } from "./badge";

export function NumberBadge({
  count,
  ariaLabel,
  decorative = false,
  className,
}: {
  count: number;
  ariaLabel?: string;
  decorative?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-label={decorative ? undefined : ariaLabel}
      aria-hidden={decorative ? "true" : undefined}
      className={cn(
        badgeVariants({ variant: "outline" }),
        "min-w-5 font-semibold tabular-nums leading-none",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

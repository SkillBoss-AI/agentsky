import { cn } from "./utils";

// Skeleton loading primitives with a theme-correct shimmer sweep.
//
// The sweep is a moving highlight, so its brightness has to differ by theme:
// a light band that reads as a gentle sheen on a light skeleton becomes a
// harsh white bar on a dark one. We use a strong-ish white in light mode and a
// very faint white in dark mode (`dark:via-white/[0.06]`) — subtle in both.
// Keyframe `ui-shimmer` lives in globals.css.

/** Animated sweep overlay. Parent must be `relative overflow-hidden`. */
export function Shimmer({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -translate-x-full motion-reduce:hidden",
        "bg-gradient-to-r from-transparent via-white/45 to-transparent",
        "dark:via-white/[0.06]",
        className,
      )}
      style={{ animation: "ui-shimmer 1.4s infinite" }}
    />
  );
}

/** A muted skeleton block on the tertiary surface — use for text/lines inside
 *  a card. A capsule, which is the shape the reference draws its loading rows
 *  in; a 4px corner on a 12px bar reads as a clipped rectangle. */
export function SkeletonBar({ className }: { className?: string }) {
  return <div className={cn("rounded-full bg-surface", className)} />;
}

/**
 * Content still on its way, drawn as grey bars in the shape it will take: `rows` SkeletonBars, every other one
 * shorter, announced once as `label`. Use it for a list, a panel or a dialog that takes over about 300ms, never a
 * "Loading…" line. The Mac draws the same rows (`SkeletonRows` in parts.mjs).
 */
export function SkeletonRows({ rows = 4, label, className, ...props }: { rows?: number; label: string; className?: string } & Record<`data-${string}`, unknown>) {
  return (
    <div role="status" aria-label={label} className={cn("flex flex-col gap-3 px-3 py-2", className)} {...props}>
      {Array.from({ length: rows }, (_, row) => <SkeletonBar key={row} className={cn("h-3", row % 2 ? "w-2/3" : "w-5/6")} />)}
    </div>
  );
}

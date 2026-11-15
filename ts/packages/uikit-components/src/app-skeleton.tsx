"use client";

import { cn } from "./utils";

/**
 * AppSkeleton — animated placeholder for content that is still loading.
 *
 * Wrap the shape you want to reserve: a rectangle for a text line, a circle
 * for an avatar, a full card for a complex surface. The shimmer sweeps across
 * so the user sees activity rather than a frozen gap.
 *
 * Uses the `.app-skeleton` CSS class (defined in globals.css) which carries the
 * `ui-shimmer` animation keyframe already registered there.
 */
export function AppSkeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("app-skeleton", className)} {...props} />;
}

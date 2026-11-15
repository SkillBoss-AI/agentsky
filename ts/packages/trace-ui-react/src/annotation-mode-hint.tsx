"use client";

/**
 * Comment-count pill shown in the preview-pane header while annotation mode is
 * active. Renders nothing until a comment exists — mode guidance is the
 * coachmark's job, and the active Annotate toggle already marks the mode.
 */
export function AnnotationModeHint({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="rounded-full bg-brand/10 px-2 py-0.5 text-meta font-medium text-brand-deep">
      {count} {count === 1 ? "comment" : "comments"}
    </span>
  );
}

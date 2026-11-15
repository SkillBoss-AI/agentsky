"use client";

import { AppSkeleton } from "@uikit/components/ds";

/** Three placeholder cards of text lines: the body of a Settings or
 *  Developer page while it loads. `label` names what is loading. */
export function HubContentSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={`Loading ${label}`} className="flex flex-col gap-4">
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-3 rounded-card border border-line p-5">
          <AppSkeleton className="h-3 w-40 rounded-full" />
          <AppSkeleton className="h-3 w-3/4 rounded-full" />
          <AppSkeleton className="h-3 w-1/2 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** The quiet subtitle line a loading hub page shows under its title. */
export function HubSubtitleSkeleton() {
  return <AppSkeleton aria-hidden className="inline-block h-3.5 w-72 max-w-full rounded-full align-middle" />;
}

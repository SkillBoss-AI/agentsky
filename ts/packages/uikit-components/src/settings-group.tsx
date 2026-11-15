import type { ComponentProps, ReactNode } from "react";
import { cn } from "./utils";

/** One group of a Settings page, as the Mac draws it: an optional muted heading over a card of
 *  {@link SettingsRow}s divided by hairlines. `action` sits at the heading's trailing edge. */
export function SettingsGroup({ title, action, className, children, ...rest }: Omit<ComponentProps<"section">, "title"> & { title?: ReactNode; action?: ReactNode }) {
  return (
    <section {...rest} className={cn("mt-6 first:mt-2", className)}>
      {(title || action) && (
        <div className="mb-2 flex min-h-7 flex-wrap items-center justify-between gap-2 px-1">
          {title && <h2 className="text-meta font-medium text-muted-ink">{title}</h2>}
          {action}
        </div>
      )}
      <div data-settings-card className="flex flex-col divide-y divide-line rounded-card border border-line px-4">{children}</div>
    </section>
  );
}

/** One row of a {@link SettingsGroup}: the setting's name (and a muted line under it) on the left, its control at the
 *  right edge. `column` stacks the control under the name, for a control too wide to share the line. */
export function SettingsRow({ title, description, column = false, className, children, ...rest }: Omit<ComponentProps<"div">, "title"> & { title?: ReactNode; description?: ReactNode; column?: boolean }) {
  return (
    <div {...rest} data-settings-row className={cn("flex min-h-14 gap-x-4 gap-y-2 py-3", column ? "flex-col" : "flex-wrap items-center justify-between", className)}>
      {(title || description) && (
        <div className="min-w-0 flex-1 basis-48">
          {title && <div className="text-ui text-ink">{title}</div>}
          {description && <div className="mt-0.5 text-meta text-muted-ink">{description}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

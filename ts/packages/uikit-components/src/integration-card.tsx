import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./utils";

/**
 * IntegrationCard — the one compact row for every connectable app/service
 * (channels, connectors, API credentials). Ported from tyny's
 * IntegrationCard (2026-08-26 snapshot); the AppListRow base it extends there
 * is inlined here as the row shell since AgentSky's list rows carry their
 * border chrome per call site.
 *
 *   ┌─────────────────────────────────────────────┐
 *   │ [logo•]  Name                     action ──▶ │
 *   │          one-line description                │
 *   └─────────────────────────────────────────────┘
 *
 * Connected state is a quiet green "active" dot on the logo tile (not a loud
 * "Connected" pill — the description line / absent Connect button already say
 * it). The header is a single row (logo · identity+metadata · action);
 * `children` (e.g. a connected account list) expands below.
 */
export function IntegrationCard({
  icon,
  connected,
  name,
  badges,
  description,
  action,
  children,
  className,
  wrapContent = false,
  ...props
}: Omit<HTMLAttributes<HTMLLIElement>, "title"> & {
  /** Brand logo node (raw <img>/<svg>); the tile chrome is supplied here. */
  icon: ReactNode;
  /** When true, a small green "active" dot is shown on the logo tile. */
  connected?: boolean;
  name: ReactNode;
  /** Keep identity and descriptions readable in narrow rows instead of truncating them. */
  wrapContent?: boolean;
  /** Inline after the name — account/status chips, etc. */
  badges?: ReactNode;
  description?: ReactNode;
  /** Trailing action: Connect for available, Manage/Disconnect for connected. */
  action?: ReactNode;
  /** Expanded body (e.g. a connected account list) — renders below the header. */
  children?: ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex min-h-14 w-full flex-col items-stretch gap-0 overflow-hidden border-b border-line/70 py-2 last:border-b-0",
        className,
      )}
      {...props}
    >
      <div className={cn("min-w-0 items-center gap-3", wrapContent ? "grid grid-cols-[auto_minmax(0,1fr)_auto] gap-y-1" : "flex")}>
        <span className="relative shrink-0">
          <span className="grid size-8 place-items-center overflow-hidden rounded-[var(--radius-card)] bg-surface [&_img]:size-5 [&_img]:object-contain [&_svg]:size-5">
            {icon}
          </span>
          {connected ? (
            <>
              <span
                aria-hidden
                className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-success"
              />
              <span className="sr-only">Connected</span>
            </>
          ) : null}
        </span>

        <span className={wrapContent ? "contents" : "min-w-0 flex-1"}>
          <span className={cn("flex min-w-0 items-center gap-2", wrapContent && "col-start-2 row-start-1 flex-wrap")}>
            <span className={cn("text-ui font-medium text-ink", wrapContent ? "min-w-0 break-words" : "truncate")}>{name}</span>
            {badges ? (
              <span className="flex min-w-0 shrink-0 items-center gap-2 text-meta text-muted-ink">
                {badges}
              </span>
            ) : null}
          </span>
          {description ? (
            <span className={cn("block text-meta text-muted-ink", wrapContent ? "col-span-2 col-start-2 row-start-2 break-words" : "truncate")}>{description}</span>
          ) : null}
        </span>

        {action ? <span className={cn("flex shrink-0 items-center gap-2", wrapContent && "col-start-3 row-start-1")}>{action}</span> : null}
      </div>

      {children}
    </li>
  );
}

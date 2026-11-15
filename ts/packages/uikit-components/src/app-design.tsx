"use client";

import {
  useId,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { X } from "lucide-react";

import { cn } from "./utils";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/**
 * Shared hierarchy frame for an authenticated workspace page. The surrounding
 * shell owns navigation; this component owns the title, context/actions and
 * content rhythm.
 */
export function PageShell({
  title,
  titleContext,
  navigation,
  subtitle,
  breadcrumb,
  actions,
  toolbar,
  compactHeader = false,
  wide = false,
  className,
  children,
}: {
  title: ReactNode;
  /** Scope picker or equivalent context beside a compact page title. */
  titleContext?: ReactNode;
  /** Page-level section navigation above the heading and content. */
  navigation?: ReactNode;
  subtitle?: ReactNode;
  breadcrumb?: ReactNode;
  actions?: ReactNode;
  /** Caller-owned secondary navigation, rendered between the hierarchy and content. */
  toolbar?: ReactNode;
  /** The compact horizontal header used by workspace library and hub pages. */
  compactHeader?: boolean;
  wide?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-page-shell
      className={cn(
        "mx-auto flex w-full min-w-0 flex-col px-4 py-6 sm:px-8 sm:py-9",
        wide ? "max-w-[1180px] lg:px-12 lg:py-11" : compactHeader ? "max-w-[856px] lg:px-12 lg:py-11" : "max-w-[760px] sm:px-6 sm:py-10",
        className,
      )}
    >
      {navigation ? <div className="mb-6">{navigation}</div> : null}
      <header
        data-page-shell-header
        className={cn(
          "flex gap-5",
          compactHeader ? "mb-6 min-h-11 flex-wrap items-start gap-x-4 gap-y-3 [@media(hover:hover)_and_(pointer:fine)]:min-h-8" : "flex-col lg:flex-row lg:items-start lg:justify-between",
          !compactHeader && (toolbar ? "mb-0" : "mb-11"),
        )}
      >
        <div className={cn("min-w-0", compactHeader && "mr-auto flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 [@media(hover:hover)_and_(pointer:fine)]:min-h-8")}>
          {breadcrumb ? (
            <nav className={cn("flex items-center gap-1.5 text-ui font-medium", compactHeader ? "w-full" : "mb-8")} aria-label="Breadcrumb">
              {breadcrumb}
            </nav>
          ) : null}
          <h1 className={cn("font-medium text-ink", compactHeader ? "truncate text-title" : "text-display")}>{title}</h1>
          {titleContext}
          {subtitle && !compactHeader ? (
            <p className="mt-3 max-w-[58ch] text-item text-pretty leading-relaxed text-muted-ink">
              {subtitle}
            </p>
          ) : null}
        </div>
        {actions ? <div className={cn("flex shrink-0 flex-wrap items-center gap-3", compactHeader && "ml-auto min-w-0 max-w-full")}>{actions}</div> : null}
      </header>
      {subtitle && compactHeader ? <p className="mb-6 text-meta text-muted-ink -mt-3">{subtitle}</p> : null}
      {toolbar ? (
        <div className="mb-6">{toolbar}</div>
      ) : null}
      {compactHeader && !wide ? <div className="w-full max-w-[760px]">{children}</div> : children}
    </div>
  );
}

/** The geometry of one Setting Row, for a control that must lay out its own rows. */
export const settingRowClass = "flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2.5";

/** One setting or fact in a Settings card: its name, at most one short line under it, its value or control at the end. */
export function AppSettingRow({ label, line, children, className, ...props }: Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  label: ReactNode;
  line?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div {...props} className={cn(settingRowClass, "border-t border-line first:border-t-0", className)}>
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-ui text-ink">{label}</div>
        {line ? <div className="mt-0.5 text-meta text-muted-ink">{line}</div> : null}
      </div>
      {children ? <div className="flex min-w-0 max-w-full items-center justify-end gap-2 text-ui text-ink">{children}</div> : null}
    </div>
  );
}

/** One section of a Settings page: its name, then one card holding its Setting Rows. */
export function AppSettingsCard({ title, children, className, ...props }: Omit<HTMLAttributes<HTMLElement>, "title"> & { title?: ReactNode }) {
  return (
    <section {...props} className={cn("flex scroll-mt-6 flex-col gap-2", className)}>
      {title ? <h2 className="text-ui font-medium text-ink">{title}</h2> : null}
      <div className="rounded-card border border-line bg-panel">{children}</div>
    </section>
  );
}

/** One primary action column and one stable trailing icon column per list row. */
export function AppRowActions({ primary, trailing }: { primary?: ReactNode; trailing?: ReactNode }) {
  return <span className="grid shrink-0 grid-cols-[8rem_2rem] items-center gap-1">
    <span className="flex min-w-0 justify-end">{primary}</span>
    <span className="grid size-8 place-items-center">{trailing}</span>
  </span>;
}

/** Meta type — the smallest step on the scale, for counts and trailing detail. */
export function TypeMeta({ children, className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cn("text-meta leading-4 text-faint", className)} {...props}>
      {children}
    </span>
  );
}

// ─── AppPromo ───────────────────────────────────────────────────
// A feature promotion where the person already is — under a composer, at the
// head of a list. The shape ChatGPT and Codex use to surface a new capability:
// a round mark, a title over a short description, one action, a quiet close.
// It never blocks the surface it sits by, and it always closes: a promotion
// with no way out is a nag, so `onDismiss` is required, not optional.
// The mark is the caller's — usually a LiquidOrb with a glyph — so one promo
// shape can carry any feature without growing a variant per feature.
// `tone="ink"` is the loud form, for the one thing a screen is pushing: the
// ground takes the primary ink, and its action is a Button of variant `onInk`.

export function AppPromo({
  mark,
  title,
  description,
  action,
  onDismiss,
  dismissLabel = "Dismiss",
  tone = "default",
  className,
  ...props
}: {
  /** The round mark on the left — a LiquidOrb, an icon in a disc. */
  mark: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** The one thing the promotion offers; a Button, or nothing while it runs. */
  action?: ReactNode;
  onDismiss: () => void;
  dismissLabel?: string;
  /** `ink` makes this the screen's one loud promo; its action takes the Button variant `onInk`. */
  tone?: "default" | "ink";
  className?: string;
} & Omit<HTMLAttributes<HTMLElement>, "title">) {
  const titleId = useId();
  const ink = tone === "ink";
  return (
    <section
      aria-labelledby={titleId}
      data-tone={tone}
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card",
        ink
          ? "bg-primary px-5 py-4 text-primary-foreground"
          : "border border-line bg-panel px-4 py-3 shadow-[var(--ast-shadow-panel)]",
        className,
      )}
      {...props}
    >
      <span aria-hidden className="relative shrink-0">{mark}</span>
      <div className="flex min-w-0 flex-1 basis-[14rem] flex-col gap-0.5">
        <h2 id={titleId} className={ink ? "text-prose font-medium" : "text-ui font-medium text-ink"}>
          {title}
        </h2>
        {description ? <p className={cn("max-w-[44ch] text-ui", ink ? "text-primary-foreground/75" : "text-secondary-ink")}>{description}</p> : null}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {action}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={dismissLabel}
                onClick={onDismiss}
                className={ink ? "text-primary-foreground/75 hover:bg-primary-foreground/15 hover:text-primary-foreground dark:hover:bg-primary-foreground/15" : "text-muted-ink"}
                data-promo-dismiss
              />
            }
          >
            <X />
          </TooltipTrigger>
          <TooltipContent>{dismissLabel}</TooltipContent>
        </Tooltip>
      </div>
    </section>
  );
}

/** Desktop column header for a stack of file Rows (`Row layout="file"`). */
export function AppFileListHeader({
  name,
  by,
  modified,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { name: ReactNode; by: ReactNode; modified: ReactNode }) {
  return (
    <div className={cn("@container", className)} {...props}>
      <div className="hidden grid-cols-[minmax(0,1fr)_140px_96px] gap-3 border-b border-line/40 px-4 py-2 @2xl:grid">
        <span className="text-meta text-muted-ink">{name}</span>
        <span className="text-meta text-muted-ink">{by}</span>
        <span className="text-meta text-muted-ink">{modified}</span>
      </div>
    </div>
  );
}

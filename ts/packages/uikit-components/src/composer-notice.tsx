"use client";

import { Info, type LucideIcon } from "lucide-react";
import type { AnchorHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { StatePanel } from "./state-panel";
import { Button, buttonVariants } from "./button";
import { cn } from "./utils";

/** The one action of a composer notice: a button that runs `run`, or a link drawn as a button (`link` holds its
 *  anchor attributes: `href`, `target`, tracking). `caption` is a small second line inside it ("with credits"). */
export type ComposerNoticeAction = {
  label: string;
  caption?: string;
  run?: () => void;
  link?: AnchorHTMLAttributes<HTMLAnchorElement> & Record<`data-${string}`, string | undefined>;
  disabled?: boolean;
  /** Drawn outlined: the quieter of two ways out. */
  quiet?: boolean;
};

/** What a composer notice says, as data: every notice above or under the composer is one of these. */
export type ComposerNoticeData = {
  tone?: "default" | "success" | "warning" | "danger";
  /** The mark before the words; `null` for none. Defaults to the information mark. */
  icon?: LucideIcon | null;
  title?: ReactNode;
  words?: ReactNode;
  /** The one action. */
  action?: ComposerNoticeAction;
  /** A second, outlined way out beside it, only where a notice offers two exits (install the Mac app, or add credit). */
  secondary?: ComposerNoticeAction;
  /** A line after the actions: what became of the blocked message. */
  note?: ReactNode;
  /** A quiet text link at the foot ("Manage subscriptions"). */
  more?: { label: string; href: string };
  /** `above` is the notice over the composer card; `below` is the one short line under it. */
  placement?: "above" | "below";
};

export type ComposerNoticeProps = ComposerNoticeData & Omit<HTMLAttributes<HTMLElement>, "title">;

function NoticeAction({ action, className }: { action: ComposerNoticeAction; className?: string }) {
  const accessibleLabel = action.caption ? `${action.label} ${action.caption}` : undefined;
  const shape = cn(action.caption ? "h-auto! flex-col gap-0.5 py-2" : undefined, className);
  const content = <><span>{action.label}</span>{action.caption && <span className="text-meta font-normal opacity-75">{action.caption}</span>}</>;
  const variant = action.quiet ? "outline" : "default";
  if (action.link) {
    return <a {...action.link} aria-label={accessibleLabel} className={buttonVariants({ variant, size: "sm", className: shape })}>{content}</a>;
  }
  return <Button variant={variant} size="sm" className={shape} aria-label={accessibleLabel} disabled={action.disabled} onClick={action.run}>{content}</Button>;
}

/**
 * Every note that changes what happens if the person sends now — out of credit, a subscription limit, a plan to
 * reconnect — drawn from data in one shape: a mark, a title over a few words, one action, and at most a quiet link.
 * `placement="below"` is the one short line under the composer, with its action as a link. Callers own the facts and
 * the behaviour; this only draws.
 */
export function ComposerNotice({ tone = "default", icon, title, words, action, secondary, note, more, placement = "above", className, ...rest }: ComposerNoticeProps) {
  if (placement === "below") {
    return (
      <p {...rest} className={cn("mt-2 flex items-center justify-center gap-2 text-meta", className)}>
        <span className={tone === "warning" ? "text-warning" : "text-muted-ink"}>{words ?? title}</span>
        {action && (action.link
          ? <a {...action.link} className={buttonVariants({ variant: "link", size: "sm", className: "h-auto p-0 text-meta font-medium text-brand-ink" })}>{action.label}</a>
          : <Button type="button" variant="link" size="sm" className="h-auto p-0 text-meta font-medium text-brand-ink" disabled={action.disabled} onClick={action.run}>{action.label}</Button>)}
      </p>
    );
  }
  const actions = action || secondary;
  return (
    <StatePanel inline icon={icon === null ? undefined : icon ?? Info} tone={tone} className={className} {...rest}>
      <div className="space-y-3">
        {(title || words) && <div>
          {title && <p className="font-medium text-ink">{title}</p>}
          {words && <p className={title ? "mt-1 text-muted-ink" : undefined}>{words}</p>}
        </div>}
        {actions && <div className="flex flex-wrap items-center gap-2">
          {action && <NoticeAction action={action} />}
          {secondary && <NoticeAction action={{ ...secondary, quiet: true }} />}
        </div>}
        {note && <p className="text-muted-ink">{note}</p>}
        {more && <p><a className="text-meta text-muted-ink underline underline-offset-2" href={more.href}>{more.label}</a></p>}
      </div>
    </StatePanel>
  );
}

"use client";

import Link from "next/link";
import { useId, type AnchorHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "./utils";
import { Menu, type MenuAction } from "./menu";

type DataAttributes = Record<`data-${string}`, string | boolean | undefined>;

/** A list row: the default layout. */
export type ListRowProps = {
  layout?: "list";
  /** Leading mark: a 16px icon, or a logo, avatar or file tile up to 32px. It sits in a 32px cell, so
   *  every title in a list starts on the same edge whatever its mark. */
  lead?: ReactNode;
  /** The item's name, in the UI role. Truncates to one line. */
  title: ReactNode;
  /** At most one short muted line under the name. Truncates. */
  line?: ReactNode;
  /** A status mark beside the name (a Badge, a credit). */
  badge?: ReactNode;
  /** Trailing meta: a time, a price, a state, a chevron. Part of the row's press target. */
  trailing?: ReactNode;
  /** The row's one control of its own (a menu, a remove button, a switch). It sits outside the
   *  press target, so pressing it never presses the row. */
  action?: ReactNode;
  /** The row is the current choice in its list: it keeps the hover fill and reports itself. */
  selected?: boolean;
  /** Which attribute reports `selected`: `aria-current` for destinations, `aria-pressed` for a
   *  choice the row toggles. */
  selectedAs?: "current" | "pressed";
  disabled?: boolean;
  /** Opens a page. Without it, `onSelect` makes the row a button. */
  href?: string;
  newWindow?: boolean;
  prefetch?: boolean;
  /** Loads `href` as a whole page (a sign-in redirect, a download) instead of a client navigation. */
  document?: boolean;
  onSelect?: () => void;
  /** Accessible name of the press target when its visible text is not enough. */
  label?: string;
  /** Attributes for the press target itself (test and analytics hooks). */
  pressData?: DataAttributes;
  /** `li` inside a `ul`/`ol`; `div` elsewhere. */
  as?: "div" | "li";
  /** Content that opens under the row, such as a pairing code. */
  children?: ReactNode;
  /** Layout the parent owns (margins, grid placement). */
  className?: string;
} & DataAttributes;

/**
 * `layout="file"`: a file in a Library list, in columns — tile, name with its line, who, when —
 * that collapse under the name in a narrow pane. `menu` is the row's ⋯ actions, revealed on
 * hover or focus on desktop and always shown on touch; `action` holds live controls that must
 * stay visible, such as an upload's pause and cancel.
 */
export type FileRowProps = Omit<HTMLAttributes<HTMLDivElement>, "title" | "onClick" | "onKeyDown" | "onSelect"> & {
  layout: "file";
  lead?: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  line?: ReactNode;
  byline?: ReactNode;
  timestamp?: ReactNode;
  menu?: readonly MenuAction[];
  /** The ⋯ trigger's accessible name, e.g. "More actions for notes.md". */
  menuLabel?: string;
  action?: ReactNode;
  onSelect?: () => void;
  target?: AnchorHTMLAttributes<HTMLAnchorElement>["target"];
  rel?: string;
  download?: AnchorHTMLAttributes<HTMLAnchorElement>["download"];
} & (
  // With href the stretched-link anchor is empty, so it needs `label` as its accessible name.
  | { href: string; label: string }
  | { href?: undefined; label?: string }
);

/**
 * `layout="disclosure"` (a management list) or `layout="trace"` (a step in a transcript): a row
 * that opens to show its children. Controlled: the caller owns `open`, and the trigger reports
 * it with `aria-expanded`.
 */
export type DisclosureRowProps = Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  layout: "disclosure" | "trace";
  open: boolean;
  onToggle: () => void;
  /** A static management header with the same row geometry and actions. */
  collapsible?: boolean;
  /** Nested management rows share the parent's columns without another inset. */
  contentPadding?: "default" | "none";
  /** Give names priority on narrow management lists. */
  metaPlacement?: "column" | "responsive";
  /** Leading visual — logo / avatar tile. */
  lead?: ReactNode;
  /** Name cluster — text + pills. Truncate long text inside. */
  title: ReactNode;
  /** Trailing meta — badge / pill on the header row. Actions go in children. */
  trailing?: ReactNode;
  /** Independent action rendered beside, never inside, the disclosure trigger. */
  action?: ReactNode;
  /** Independent line between the trigger and payload, for a truthful trace receipt. */
  supporting?: ReactNode;
  /** Expanded body. */
  children?: ReactNode;
};

export type RowProps = ListRowProps | FileRowProps | DisclosureRowProps;

/**
 * The Row block: one item in a list — a chat, a file, an app, a key, a member, a setting.
 *
 * Lead mark · name · at most one muted line · trailing meta, and optionally one action. With
 * `href` or `onSelect` the row is one link or button holding everything but the action, with
 * the focus ring drawn around the whole row; the action stays its own control. Hover and
 * selected share one neutral fill; there is no edge, no shadow and no lift. Mirrors the Mac
 * app's ResourceItem.
 *
 * `layout="file"` lays a file out in columns with a hover-revealed ⋯ menu; `layout="disclosure"`
 * and `layout="trace"` make the row open and close its children.
 */
export function Row(props: RowProps) {
  if (props.layout === "file") return <FileRow {...props} />;
  if (props.layout === "disclosure" || props.layout === "trace") return <DisclosureRow {...props} />;
  return <ListRow {...(props as ListRowProps)} />;
}

function ListRow({
  layout: _layout,
  lead,
  title,
  line,
  badge,
  trailing,
  action,
  selected = false,
  selectedAs = "current",
  disabled = false,
  href,
  newWindow = false,
  prefetch,
  document = false,
  onSelect,
  label,
  pressData,
  as: Tag = "div",
  children,
  className,
  ...rest
}: ListRowProps) {
  const body = (
    <>
      {lead != null ? <span className="flex size-8 shrink-0 items-center justify-center text-muted-ink">{lead}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col py-xs">
        <span className="flex min-w-0 items-center gap-sm">
          <span className={cn("truncate text-ui text-ink", line || selected ? "font-medium" : "font-normal")}>{title}</span>
          {badge}
        </span>
        {line ? <span className="truncate text-meta text-muted-ink">{line}</span> : null}
      </span>
      {trailing != null ? <span className="flex shrink-0 items-center gap-sm text-meta text-muted-ink">{trailing}</span> : null}
    </>
  );
  const state = selected ? (selectedAs === "current" ? { "aria-current": "page" as const } : { "aria-pressed": true }) : {};
  const press = {
    "aria-label": label,
    "data-row-press": "",
    className: "flex min-h-11 min-w-0 flex-1 items-center gap-md self-stretch px-sm text-left focus-visible:outline-none disabled:cursor-default",
    ...state,
    ...pressData,
  };
  const opens = newWindow ? { target: "_blank", rel: "noopener noreferrer" } : {};
  const pressable = !disabled && Boolean(href || onSelect);

  return (
    <Tag data-slot="row" data-selected={selected || undefined} data-disabled={disabled || undefined} className={cn("flex min-w-0 flex-col", className)} {...rest}>
      <div
        className={cn(
          "flex min-h-11 min-w-0 items-center rounded-control transition-colors",
          "has-[[data-row-press]:focus-visible]:ring-2 has-[[data-row-press]:focus-visible]:ring-ring",
          pressable && "hover:bg-surface",
          selected && "bg-surface",
          disabled && "bg-surface text-muted-ink",
        )}
      >
        {href && !disabled ? (
          document
            ? <a href={href} onClick={onSelect} {...opens} {...press}>{body}</a>
            : <Link href={href} prefetch={prefetch} onClick={onSelect} {...opens} {...press}>{body}</Link>
        ) : onSelect || href ? (
          <button type="button" onClick={disabled ? undefined : onSelect} disabled={disabled} {...press}>{body}</button>
        ) : (
          <span className={press.className}>{body}</span>
        )}
        {action != null ? <span className="flex shrink-0 items-center gap-sm pr-sm">{action}</span> : null}
      </div>
      {children}
    </Tag>
  );
}

function FileRow({
  layout: _layout,
  lead,
  title,
  badge,
  line,
  byline,
  timestamp,
  menu,
  menuLabel,
  action,
  onSelect,
  label,
  href,
  target,
  rel,
  download,
  className,
  ...props
}: FileRowProps) {
  const titleId = useId();
  const interactive = Boolean(href ?? onSelect);
  const trailing = action ?? (menu && menu.length > 0 ? menu : null);
  const rowClassName = cn(
    "@container group relative block text-left transition-colors",
    interactive &&
      "cursor-pointer hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    className,
  );

  const content = (
    <div className={cn(
      "grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-3 @2xl:grid-cols-[minmax(0,1fr)_140px_96px] @2xl:items-center",
      trailing && "@2xl:grid-cols-[minmax(0,1fr)_140px_96px_auto]",
    )}>
      <div className="flex min-w-0 items-center gap-3">
        {lead != null && (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-card)] border border-line/40 bg-muted/20 text-muted-ink/70">
            {lead}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span id={titleId} className="text-ui font-medium text-ink line-clamp-2 min-w-0 [overflow-wrap:anywhere] @2xl:truncate">{title}</span>
            {badge}
          </div>
          {line && (
            <span className="mt-0.5 text-meta text-muted-ink line-clamp-1 block">{line}</span>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 @2xl:hidden">
            {byline && <span className="text-meta text-muted-ink">{byline}</span>}
            {timestamp && <span className="text-meta text-faint">{timestamp}</span>}
          </div>
        </div>
      </div>
      <div className="hidden min-w-0 @2xl:block">
        {byline && <span className="text-meta text-muted-ink truncate block">{byline}</span>}
      </div>
      <div className="hidden items-center @2xl:flex">
        {timestamp && <span className="text-meta text-faint">{timestamp}</span>}
      </div>
      {action ? (
        <div className="z-10 flex items-center gap-1 justify-self-end" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          {action}
        </div>
      ) : menu && menu.length > 0 && (
        <div data-row-menu className="z-10 flex items-center justify-self-end @2xl:opacity-0 @2xl:transition-opacity @2xl:group-hover:opacity-100 @2xl:group-focus-within:opacity-100 @2xl:has-[[data-popup-open]]:opacity-100" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <Menu.Actions items={menu} label={menuLabel} />
        </div>
      )}
    </div>
  );

  if (href) {
    if (trailing) {
      return (
        <div className={cn(rowClassName, "relative", "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring")} {...props}>
          <a
            href={href}
            target={target}
            rel={rel}
            download={download}
            aria-label={label}
            className="absolute inset-0 rounded-[inherit] focus-visible:outline-none"
            tabIndex={0}
          />
          {content}
        </div>
      );
    }

    return (
      <a
        href={href}
        target={target}
        rel={rel}
        download={download}
        aria-label={label}
        className={rowClassName}
      >
        {content}
      </a>
    );
  }

  if (onSelect) {
    return (
      <div className={cn(rowClassName, "relative")} aria-label={label} {...props}>
        <button
          type="button"
          aria-label={label}
          aria-labelledby={label ? undefined : titleId}
          onClick={onSelect}
          className="absolute inset-0 rounded-[inherit] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          tabIndex={0}
        />
        {content}
      </div>
    );
  }

  return (
    <div className={rowClassName} aria-label={label} {...props}>
      {content}
    </div>
  );
}

const disclosureTriggerClasses = {
  disclosure:
    "min-h-11 gap-3 px-3 py-2 [@media(hover:hover)_and_(pointer:fine)]:min-h-10",
  trace:
    "min-h-11 gap-2 rounded-[var(--radius-card)] py-1 text-muted-ink hover:text-ink [@media(hover:hover)_and_(pointer:fine)]:min-h-8",
} as const;

const disclosureTriggerBaseClassName =
  "flex min-h-11! min-w-11! items-center text-left transition-colors [@media(hover:hover)_and_(pointer:fine)]:min-h-0! [@media(hover:hover)_and_(pointer:fine)]:min-w-0! focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function DisclosureRow({
  layout,
  open,
  collapsible = true,
  contentPadding = "default",
  metaPlacement = "column",
  onToggle,
  lead,
  title,
  trailing,
  action,
  supporting,
  children,
  className,
  ...props
}: DisclosureRowProps) {
  const panelId = useId();
  const trace = layout === "trace";
  const DisclosureChevron = trace ? ChevronRight : ChevronDown;
  const Trigger = collapsible ? "button" : "div";
  return (
    <div
      data-disclosure-variant={trace ? "trace" : "manage"}
      className={cn(
        "group/disclosure",
        !trace && "border-b border-line last:border-b-0",
        className,
      )}
      {...props}
    >
      <div className="flex items-center">
        <Trigger
          {...(collapsible ? { type: "button" as const, "aria-expanded": open, "aria-controls": panelId, onClick: onToggle } : {})}
          data-slot={collapsible ? "app-disclosure-trigger" : "app-management-header"}
          className={cn(
            disclosureTriggerBaseClassName,
            action ? "min-w-0 flex-1" : "w-full",
            disclosureTriggerClasses[layout],
          )}
        >
          {lead ? <span className="flex shrink-0 items-center">{lead}</span> : null}
          <span
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5",
              !trace && "flex-1",
            )}
          >
            {title}
            {trailing && metaPlacement === "responsive" ? <span className="w-full text-meta text-muted-ink sm:hidden">{trailing}</span> : null}
          </span>
          {trailing ? <span className={cn("shrink-0 items-center gap-2", metaPlacement === "responsive" ? "hidden sm:flex" : "flex")}>{trailing}</span> : null}
          {collapsible && <DisclosureChevron
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-faint transition-transform",
              trace &&
                !open &&
                "opacity-0 group-hover/disclosure:opacity-100 group-focus-within/disclosure:opacity-100",
              open ? (trace ? "rotate-90" : "rotate-180") : null,
            )}
          />}
        </Trigger>
        {action ? <span className={cn("flex shrink-0 items-center", !trace && "pr-3")}>{action}</span> : null}
      </div>
      {supporting ? <div data-disclosure-supporting="true">{supporting}</div> : null}
      {children ? <div id={panelId} hidden={collapsible && !open} className={contentPadding === "none" ? undefined : trace ? "px-2 pb-1" : "px-3 pb-3"}>
        {!collapsible || open ? children : null}
      </div> : null}
    </div>
  );
}

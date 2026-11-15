"use client"

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import Link from "next/link"
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"

import { cn, revealStripOption } from "./utils"
import { disabledControlClassName } from "./control"
import { filterControlButtonClassName } from "./filter-controls"
import { NumberBadge } from "./number-badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariantClasses = {
  default: "divide-border border border-border bg-panel group-data-horizontal/tabs:divide-x group-data-vertical/tabs:divide-y",
  line: "border-border bg-transparent group-data-horizontal/tabs:gap-8 group-data-horizontal/tabs:border-b group-data-vertical/tabs:gap-2 group-data-vertical/tabs:border-r",
  /* The filter strip. No container chrome at all — the selected tab is a
     filled rounded rect and every other tab is bare text. This is the third
     shape, not a tuning of the other two: `default` draws a bordered segmented
     box and `line` draws an underline, so a caller wanting this had to switch
     one of them off at the call site, which is how a strip ends up with a
     variant's behaviour suppressed class by class. */
  pill: "gap-1 border-0 bg-transparent p-0",
} as const

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-[var(--radius-card)] p-0 text-muted-foreground group-data-horizontal/tabs:min-h-11 [@media(hover:hover)_and_(pointer:fine)]:group-data-horizontal/tabs:min-h-0 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: tabsListVariantClasses,
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const tabsTriggerClassName =
  disabledControlClassName + " relative inline-flex h-auto min-h-11! min-w-11! group-data-horizontal/tabs:min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0! [@media(hover:hover)_and_(pointer:fine)]:min-w-0! [@media(hover:hover)_and_(pointer:fine)]:group-data-horizontal/tabs:min-h-0 flex-1 items-center justify-center gap-1.5 rounded-control border border-transparent px-4 py-1.5 text-ui font-medium whitespace-nowrap text-secondary-ink transition-colors group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-line-strong focus-visible:outline-1 disabled:pointer-events-none has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none dark:text-muted-foreground dark:hover:text-foreground group-data-[variant=default]/tabs-list:rounded-none group-data-horizontal/tabs:group-data-[variant=default]/tabs-list:first:rounded-l-control group-data-horizontal/tabs:group-data-[variant=default]/tabs-list:last:rounded-r-control group-data-vertical/tabs:group-data-[variant=default]/tabs-list:first:rounded-t-control group-data-vertical/tabs:group-data-[variant=default]/tabs-list:last:rounded-b-control group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** The row of tabs. The arrow keys select as they move, as on the Mac. */
function TabsList({
  className,
  variant = "default",
  activateOnFocus = true,
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      activateOnFocus={activateOnFocus}
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        tabsTriggerClassName,
        "group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:px-0 group-data-horizontal/tabs:group-data-[variant=line]/tabs-list:pb-2 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:pr-2 group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-secondary data-active:text-foreground dark:data-active:text-foreground",
        "group-data-[variant=pill]/tabs-list:flex-none group-data-[variant=pill]/tabs-list:rounded-control group-data-[variant=pill]/tabs-list:border-transparent group-data-[variant=pill]/tabs-list:px-3 group-data-[variant=pill]/tabs-list:data-active:after:opacity-0",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-0 group-data-horizontal/tabs:after:h-px group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-px group-data-vertical/tabs:after:w-px group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

/** One tab of a `Tabs.Route` strip. */
export type TabsRouteOption<T extends string = string> = {
  value: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  /**
   * Accessible name when the visible label is a bare noun that does not say
   * what the section is for.
   */
  ariaLabel?: string;
  /** Begin a new semantic family inside the same controlled tablist. */
  groupStart?: boolean;
  /**
   * One sentence saying what this section holds, shown on hover/focus.
   */
  hint?: string;
  /**
   * Ordered step position. Renders before the label; mutually exclusive with count.
   */
  stepNumber?: number;
  /**
   * When set, the tab renders as a Next.js Link instead of a button.
   * Enables route-based navigation while keeping the strip's look.
   * The Link receives aria-current="page" on the active destination so server-
   * rendered markup satisfies navigation landmark contracts.
   */
  href?: string;
};


function FilterControlContent({
  option,
  unreadBadge = false,
}: {
  option: TabsRouteOption<string>;
  unreadBadge?: boolean;
}) {
  return (
    <>
      {option.icon}
      {typeof option.stepNumber === "number" ? (
        <span className="shrink-0 tabular-nums text-faint" aria-hidden>
          {option.stepNumber}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{option.label}</span>
      {typeof option.stepNumber !== "number" && typeof option.count === "number" && unreadBadge ? (
        <NumberBadge
          count={option.count}
          decorative
          className="app-unread-count-badge ml-0.5"
        />
      ) : typeof option.stepNumber !== "number" && typeof option.count === "number" ? (
        <span className="text-meta tabular-nums opacity-60">{option.count}</span>
      ) : null}
    </>
  );
}

/** Fades whichever edge still has tabs behind it. */
function edgeMask(start: boolean, end: boolean): string | undefined {
  if (!start && !end) return undefined;
  const from = start ? "transparent 0, #000 24px" : "#000 0";
  const to = end ? "#000 calc(100% - 24px), transparent 100%" : "#000 100%";
  return `linear-gradient(to right, ${from}, ${to})`;
}

function useScrollableStrip<T extends string>(value: T, optionCount: number) {
  const optionRefs = useRef<Map<T, HTMLElement>>(new Map());
  const listRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const activeValue = useRef(value);
  activeValue.current = value;

  useEffect(() => {
    revealStripOption(listRef.current, optionRefs.current.get(value));
  }, [value]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      const start = el.scrollLeft > 1;
      const end = max > 1 && el.scrollLeft < max - 1;
      setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
        // A mobile-only strip can first become visible without a route/value
        // change. Reveal on resize, not scroll: browsing other tabs stays free.
        revealStripOption(el, optionRefs.current.get(activeValue.current));
        update();
      });
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [optionCount]);

  const mask = edgeMask(edges.start, edges.end);
  return {
    listRef,
    maskStyle: mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined,
    setOptionRef(option: T, element: HTMLElement | null) {
      if (element) optionRefs.current.set(option, element);
      else optionRefs.current.delete(option);
    },
  };
}

/**
 * Keyboard handler for a tab strip. Navigates between all rendered options
 * using ArrowLeft / ArrowRight / Home / End.
 *
 * Targets `[data-filter-option]` inside the nearest tablist or navigation
 * container — works for both role="tab" buttons and nav-link elements that
 * do not carry role="tab".
 */
function handleTabKeyDown<T extends string>(
  event: KeyboardEvent<HTMLElement>,
  options: Array<TabsRouteOption<T>>,
  currentIndex: number,
  onChange: (value: T) => void,
) {
  if (options.length === 0) return;
  let nextIndex: number | null = null;
  if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % options.length;
  if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + options.length) % options.length;
  if (event.key === "Home") nextIndex = 0;
  if (event.key === "End") nextIndex = options.length - 1;
  if (nextIndex === null) return;
  event.preventDefault();
  const next = options[nextIndex];
  if (!next) return;
  onChange(next.value);
  // Query by data-filter-option (present on both link and button branches)
  // so navigation links without role="tab" are included in the live DOM set.
  const container = event.currentTarget.closest('[role="tablist"],[role="navigation"]');
  const tabs = container?.querySelectorAll<HTMLElement>("[data-filter-option]");
  (tabs?.[nextIndex] as HTMLElement | undefined)?.focus();
}

/** A `TabsRouteOption` that carries a required route href for navigation mode. */
export type TabsRouteNavigationOption<T extends string = string> = TabsRouteOption<T> & {
  href: string;
};

type CommonProps<T extends string> = {
  value: T;
  "aria-label"?: string;
  className?: string;
  variant?: "default" | "underline";
  /** Full route data on hover/focus, only for internal same-tab destinations. */
  prefetchOnIntent?: boolean;
};

/**
 * Discriminated-union props: `navigationMode={true}` requires every option to
 * carry `href` (enforced at the TypeScript call site). Omitting `navigationMode`
 * or passing `false` uses WAI-ARIA tabs semantics with button elements.
 */
type ModeProps<T extends string> =
  | {
      navigationMode: true;
      /** Routes navigate through their links; server callers need no callback. */
      onChange?: (value: T) => void;
      options: Array<TabsRouteNavigationOption<T>>;
      /** Trailing navigation links. All must supply `href`. */
      footerOptions?: Array<TabsRouteNavigationOption<T>>;
    }
  | {
      navigationMode?: false;
      onChange: (value: T) => void;
      options: Array<TabsRouteOption<T>>;
      /**
       * Trailing tabs that belong to the page but not the main flow (e.g. Trash).
       * Rendered after a visual separator.
       */
      footerOptions?: Array<TabsRouteOption<T>>;
    };

/**
 * `Tabs.Route`: section navigation for page shells, and in-page tabs drawn the same way.
 *
 * With `navigationMode` every option carries `href` and renders as a link, the current one
 * marked `aria-current="page"`; without it the options are WAI-ARIA tabs. Every option stays
 * directly reachable in a horizontally scrolling strip whose hidden edges fade, never behind a
 * "More" menu. An option's `hint` shows on hover and focus; `prefetchOnIntent` loads a route
 * when the pointer or focus reaches its link. Filters use FilterSegmented instead.
 */
function TabsRoute<T extends string>({
  value,
  onChange = () => {},
  options,
  footerOptions,
  "aria-label": ariaLabel = "Section tabs",
  className,
  variant = "default",
  navigationMode = false,
  prefetchOnIntent = false,
}: CommonProps<T> & ModeProps<T>) {
  const underline = variant === "underline";

  const allOptions =
    footerOptions && footerOptions.length > 0 ? [...options, ...footerOptions] : options;
  const strip = useScrollableStrip(value, allOptions.length);
  const [armed, setArmed] = useState<ReadonlySet<string>>(() => new Set());
  const arm = (href: string) => {
    if (!prefetchOnIntent || !href.startsWith("/") || href.startsWith("//")) return;
    setArmed((current) => current.has(href) ? current : new Set([...current, href]));
  };
  // A route outside this navigation has no current link, but the strip must
  // still have a keyboard entry point without marking a destination active.
  const navigationTabIndex = Math.max(0, allOptions.findIndex((option) => option.value === value));
  // navigationMode is a component-level discriminant: callers that supply hrefs
  // on all options must set navigationMode={true} so the container role and
  // individual element semantics are correct without runtime inference.
  const containerRole = navigationMode ? "navigation" : "tablist";

  const tabClassName = (active: boolean) =>
    underline
      ? cn(
          "relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-none border-0 px-0 py-3 text-ui text-muted-foreground outline-none transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-transparent focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:min-h-9 [@media(hover:hover)_and_(pointer:fine)]:min-w-0",
          active ? "font-medium text-foreground after:bg-foreground" : "hover:text-foreground",
        )
      : filterControlButtonClassName(
          active,
          cn(
            "px-3",
            // The plain strip is one segmented control: square inner corners,
            // rounded end caps, dividers from the list — the same frame
            // FilterSegmented draws.
            "rounded-none first:rounded-l-control last:rounded-r-control",
          ),
        );

  const renderTab = (option: TabsRouteOption<T>, indexInAll: number) => {
    const active = value === option.value;
    const cls = tabClassName(active);
    const content = <FilterControlContent option={option} unreadBadge />;
    const keyDownHandler = (event: KeyboardEvent<HTMLElement>) =>
      handleTabKeyDown(event, allOptions, indexInAll, onChange);

    // navigationMode is the component-level discriminant that selects the branch.
    // This avoids per-option inference which could produce mixed ARIA semantics
    // (some links, some tabs) inside the same container.
    const tab = navigationMode && option.href ? (
      // Navigation branch: preserve native link semantics (<a> role="link").
      // aria-current="page" marks the active destination; no role="tab" so
      // assistive tech does not expect a tabpanel or Space activation.
      <Link
        key={option.value}
        ref={(el: HTMLAnchorElement | null) => {
          strip.setOptionRef(option.value, el);
        }}
        href={option.href}
        prefetch={!option.href.startsWith("/") || option.href.startsWith("//") ? false : prefetchOnIntent && armed.has(option.href) ? true : undefined}
        onPointerEnter={() => arm(option.href!)}
        onFocus={() => arm(option.href!)}
        aria-current={active ? "page" : undefined}
        aria-label={option.ariaLabel}
        tabIndex={indexInAll === navigationTabIndex ? 0 : -1}
        data-filter-option={String(option.value)}
        onClick={() => onChange(option.value)}
        onKeyDown={keyDownHandler}
        className={cls}
      >
        {content}
      </Link>
    ) : (
      <button
        key={option.value}
        ref={(el: HTMLButtonElement | null) => {
          strip.setOptionRef(option.value, el);
        }}
        type="button"
        role="tab"
        aria-selected={active}
        aria-label={option.ariaLabel}
        tabIndex={active ? 0 : -1}
        data-filter-option={String(option.value)}
        onClick={() => onChange(option.value)}
        onKeyDown={keyDownHandler}
        className={cls}
      >
        {content}
      </button>
    );

    if (!option.hint) return tab;
    return (
      <Tooltip key={option.value} className="relative inline-flex shrink-0">
        <TooltipTrigger render={tab} />
        <TooltipContent side="bottom">{option.hint}</TooltipContent>
      </Tooltip>
    );
  };

  return (
    <div
      ref={strip.listRef}
      role={containerRole}
      aria-label={ariaLabel}
      style={strip.maskStyle}
      className={cn(
        "flex items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        underline
          ? "gap-8 border-b px-0 py-0"
          : "w-fit max-w-full divide-x divide-border rounded-[var(--radius-card)] border border-border bg-panel",
        className,
      )}
    >
      {options.map((option, i) => (
        <Fragment key={option.value}>
          {option.groupStart ? (
            <span
              aria-hidden="true"
              data-subtab-group-separator=""
              className="ml-1 h-4 w-px shrink-0 self-center bg-border/70"
            />
          ) : null}
          {renderTab(option, i)}
        </Fragment>
      ))}
      {footerOptions && footerOptions.length > 0 ? (
        <>
          <span
            aria-hidden="true"
            className="ml-1 h-5 w-px shrink-0 self-center bg-border/70"
          />
          {footerOptions.map((option, i) => (
            <Fragment key={option.value}>
              {option.groupStart ? (
                <span
                  aria-hidden="true"
                  data-subtab-group-separator=""
                  className="ml-1 h-4 w-px shrink-0 self-center bg-border/70"
                />
              ) : null}
              {renderTab(option, options.length + i)}
            </Fragment>
          ))}
        </>
      ) : null}
    </div>
  );
}

Tabs.Route = TabsRoute

export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  tabsListVariantClasses,
  tabsListVariants,
  tabsTriggerClassName,
}

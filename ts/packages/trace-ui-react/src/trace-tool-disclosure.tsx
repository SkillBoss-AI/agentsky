"use client";

import { Collapsible } from "@base-ui/react/collapsible";
import { Button } from "@uikit/components/ds";
import { ChevronRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createContext, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";
import { TraceToolIconSlot } from "./trace-tool-icon";

/** True for tool rows inside a run with its own one-line summary, which read as work steps. */
export const TraceWorkSteps = createContext(false);

export const traceTriggerClass = cn(
  "group/disclosure h-auto w-full justify-start gap-2 whitespace-normal rounded-card",
  "bg-transparent px-0 py-1 text-left font-normal text-muted-ink transition-colors",
  "[font-size:inherit]! [line-height:inherit]!",
  "[@media(hover:hover)_and_(pointer:fine)]:h-auto",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset",
  "focus-visible:ring-ring active:not-aria-[haspopup]:translate-none",
  "hover:bg-transparent hover:text-ink dark:hover:bg-transparent",
  "aria-expanded:bg-transparent aria-expanded:text-muted-ink",
);

export const traceWorkLogTriggerClass = cn(
  "group/disclosure h-auto min-h-6 [@media(hover:hover)_and_(pointer:fine)]:min-h-6! w-full items-center justify-start gap-1.5 whitespace-normal",
  "rounded-control bg-transparent px-0.5 py-0 text-left font-normal text-muted-ink",
  "transition-colors [font-size:inherit]! [line-height:inherit]!",
  "[@media(hover:hover)_and_(pointer:fine)]:h-auto",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset",
  "focus-visible:ring-ring active:not-aria-[haspopup]:translate-none",
  "hover:bg-muted/20 hover:text-ink dark:hover:bg-muted/20",
  "aria-expanded:bg-transparent aria-expanded:text-muted-ink",
);

export function TraceChevron({
  open,
  alwaysVisible = false,
  variant = "default",
}: {
  open: boolean;
  alwaysVisible?: boolean;
  variant?: "default" | "work-log";
}) {
  const workLog = variant === "work-log";
  return (
    <ChevronRight
      aria-hidden
      className={cn(
        "shrink-0 text-faint transition-transform",
        workLog ? "size-3 opacity-70" : "size-3.5",
        !workLog && !alwaysVisible && !open &&
          "opacity-0 group-hover/disclosure:opacity-100 group-focus-within/disclosure:opacity-100",
        open && "rotate-90",
      )}
    />
  );
}

export function TraceToolDisclosure({
  open,
  onToggle,
  title,
  meta,
  supporting,
  variant = "default",
  icon,
  iconFailed = false,
  children,
  className,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  open: boolean;
  onToggle: () => void;
  title: ReactNode;
  meta?: ReactNode;
  supporting?: ReactNode;
  variant?: "default" | "work-log";
  /** Optional 16 px Lucide icon shown before a work-log title label. */
  icon?: LucideIcon;
  /** Marks the row's icon as a failed call. */
  iconFailed?: boolean;
}) {
  const workLog = variant === "work-log";
  const [opened, setOpened] = useState(open);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) setOpened(true);
    else if (panel.current?.contains(panel.current.ownerDocument.activeElement)) {
      trigger.current?.focus();
    }
  }, [open]);

  return (
    <Collapsible.Root open={open} onOpenChange={onToggle} className={className} {...props}>
      <Collapsible.Trigger
        ref={trigger}
        data-slot="app-disclosure-trigger"
        className={workLog ? traceWorkLogTriggerClass : traceTriggerClass}
        render={<Button variant="ghost" />}
      >
        {workLog && icon && (
          <TraceToolIconSlot icon={icon} failed={iconFailed} />
        )}
        <span className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5",
          workLog && "flex-1",
        )}>{title}</span>
        {meta && <span className="flex shrink-0 items-center gap-2">{meta}</span>}
        <TraceChevron open={open} variant={workLog ? "work-log" : "default"} />
      </Collapsible.Trigger>
      {supporting && <div data-disclosure-supporting="true">{supporting}</div>}
      <Collapsible.Panel
        data-trace-tool-panel="true"
        ref={panel}
        keepMounted={opened}
        inert={!open}
        className={cn("pb-1", workLog && icon ? "ms-5.5" : "px-2")}
      >
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

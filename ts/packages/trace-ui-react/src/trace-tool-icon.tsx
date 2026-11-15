"use client";

import {
  AppWindow,
  Bot,
  Eye,
  Globe,
  Hammer,
  ListChecks,
  Search,
  SquarePen,
  Terminal,
  Wrench,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "./cn";

const BROWSER_PREFIX = /^browser(?:[_-]|$)/i;

/**
 * Lucide icon for a work-log row keyed by canonical tool family.
 *
 * Pass a value from `traceWordingFamily(call)`, or the raw tool name when
 * the call is a browser tool (browser tools are identified by prefix before
 * traceWordingFamily is called).
 */
export function traceToolFamilyIcon(family: string): LucideIcon {
  if (BROWSER_PREFIX.test(family)) return AppWindow;
  switch (family) {
    case "terminal":
    case "bashoutput":
    case "killshell":
      return Terminal;
    case "read":
      return Eye;
    case "edit":
    case "write":
    case "notebookedit":
      return SquarePen;
    case "glob":
    case "grep":
    case "search":
      return Search;
    case "web_search":
    case "web_fetch":
      return Globe;
    case "delegate":
      return Bot;
    case "skill":
      return Zap;
    case "todo":
      return ListChecks;
    default:
      return Wrench;
  }
}

/**
 * Icon for a fold-group header.
 *
 * Returns the icon its members share, counting file searches as reads the way
 * the folded summary words them, and Hammer when the members differ. Pass the
 * same keys you would pass to traceToolFamilyIcon.
 */
export function traceGroupFamilyIcon(families: readonly string[]): LucideIcon {
  if (families.length === 0) return Wrench;
  const icons = new Set(
    families.map((family) =>
      family === "glob" || family === "grep" ? Eye : traceToolFamilyIcon(family),
    ),
  );
  return icons.size === 1 ? [...icons][0]! : Hammer;
}

/**
 * The 16px icon slot that leads a work-log row. A failed call tints the icon
 * and names the failure for assistive technology.
 */
export function TraceToolIconSlot({
  icon: Icon,
  failed = false,
  className,
}: {
  icon: LucideIcon;
  failed?: boolean;
} & Pick<ComponentProps<"span">, "className">) {
  return (
    <span
      role={failed ? "img" : undefined}
      aria-label={failed ? "Failed" : undefined}
      data-trace-tool-failed={failed ? "true" : undefined}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center",
        failed ? "text-destructive/40" : "text-faint",
        className,
      )}
    >
      <Icon className="size-4 stroke-2" aria-hidden />
    </span>
  );
}

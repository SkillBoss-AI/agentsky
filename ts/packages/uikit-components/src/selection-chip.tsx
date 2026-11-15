"use client";

import * as React from "react";

import { cn } from "./utils";
import { disabledControlClassName } from "./control"

export interface SelectionChipProps
  extends Omit<React.ComponentPropsWithoutRef<"button">, "aria-pressed"> {
  /** Whether this answer is one the person has chosen. */
  selected: boolean;
  /** A glyph that leads the label — conventionally the affordance for what a
   *  click does now: add this answer, or take it back. */
  icon?: React.ReactNode;
}

/**
 * An outlined pill that stands for one answer a person can pick out of a set.
 *
 * It is the shape this product already used by hand wherever a short set of
 * answers is offered inline — pick your local agent, say what was wrong with a
 * turn. Those are not filters over a list (`FilterChipGroup` owns that, and
 * looks different on purpose): they are answers, so the chosen one fills with
 * ink rather than tinting, and the label carries the surface's own ink whether
 * or not it is chosen, because it is read either way.
 *
 * The control keeps a full touch target where there is no pointer and settles
 * to the 32px control height where there is one.
 */
export function SelectionChip({
  selected,
  icon,
  className,
  children,
  type = "button",
  ...props
}: SelectionChipProps) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={cn(
        disabledControlClassName,
        "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-ui transition-colors outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:pointer-events-none disabled:cursor-default ",
        "[@media(hover:hover)_and_(pointer:fine)]:min-h-8",
        selected
          ? "border-ink bg-ink text-panel"
          : "border-line text-ink hover:border-line-strong",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}

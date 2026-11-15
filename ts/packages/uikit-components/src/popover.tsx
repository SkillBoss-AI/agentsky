"use client";

import type { ComponentProps } from "react";
import { Popover as Primitive } from "@base-ui/react/popover";
import { cn } from "./utils";

function Popup({ className, ...props }: ComponentProps<typeof Primitive.Popup>) {
  return (
    <Primitive.Popup
      className={(state) => cn(
        "z-popover max-w-[calc(100vw-1rem)] max-h-[var(--available-height)] overflow-y-auto rounded-context bg-popover p-1 text-ink shadow-[var(--shadow-overlay)] outline-none origin-(--transform-origin) transition-[scale,opacity] duration-snap data-starting-style:scale-[.98] data-starting-style:opacity-0 data-ending-style:scale-[.98] data-ending-style:opacity-0",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function Positioner({ className, ...props }: ComponentProps<typeof Primitive.Positioner>) {
  return (
    <Primitive.Positioner align="start" sideOffset={4} collisionPadding={6}
      className={(state) => cn(
        "z-popover",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

export const Popover = { ...Primitive, Popup, Positioner };

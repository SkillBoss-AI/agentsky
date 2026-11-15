"use client";

import { useRef, useState, useEffect } from "react";
import { Search } from "lucide-react";
import { cn } from "./utils";
import { controlSurfaceClassName } from "./control";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/**
 * CollapsibleSearch — a magnifier that expands to a 48-unit (192px) input on click.
 * Expanded, it takes the `field` control surface and corner, as SearchField does.
 *
 * The icon trigger is 9-unit (36px) on desktop and 44px on mobile (touch target floor).
 * Both dimensions sit on the 4px spacing grid. The outer container receives the
 * focus ring via focus-within so no off-scale outline is needed on the input.
 * Pressing Escape clears the value and collapses. A non-empty value from the
 * caller keeps the control expanded automatically.
 */
export function CollapsibleSearch({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  const [open, setOpen] = useState(!!value);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (value && !open) setOpen(true);
  }, [value, open]);

  function expand() {
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 20);
  }

  return (
    <div
      className={cn(
        "flex flex-shrink-0 items-center rounded-control border border-transparent transition-all duration-base focus-within:ring-2 focus-within:ring-ring/40",
        open && cn(controlSurfaceClassName.field, "pr-2"),
        className,
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              ref={triggerRef}
              type="button"
              onClick={() => {
                if (!open) expand();
                else inputRef.current?.focus();
              }}
              className="grid h-11 w-11 flex-shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground/70 transition-colors hover:text-foreground md:h-9 md:w-9"
              aria-label={placeholder}
              aria-expanded={open}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          }
        />
        <TooltipContent side="bottom">{placeholder}</TooltipContent>
      </Tooltip>

      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onChange("");
            setOpen(false);
            // Return focus to the visible trigger so keyboard users are not stranded
            // on a now-hidden (aria-hidden/tabIndex=-1) input.
            triggerRef.current?.focus();
          }
        }}
        className={cn(
          "h-11 border-none bg-transparent text-ui text-foreground outline-none placeholder:text-placeholder md:h-9",
          "transition-[width,opacity]",
          open ? "w-48 opacity-100 duration-base" : "w-0 opacity-0 duration-snap",
        )}
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        suppressHydrationWarning
      />
    </div>
  );
}

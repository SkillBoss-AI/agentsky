"use client";

import { Search } from "lucide-react";
import { cn } from "./utils";
import { controlHeightClassName, controlSurfaceClassName, type ControlSize, type ControlSurface } from "./control";

/**
 * SearchField — the one always-visible search box: a magnifier and a text
 * field on the control scale. `size` and `surface` match the AppSelect,
 * Button and Input beside it (sm 32px / md 36px on a fine pointer, 44px on
 * touch; `rounded-control`), so a toolbar row never mixes heights or corners.
 */
export function SearchField({
  value,
  onChange,
  name,
  defaultValue,
  placeholder = "Search",
  label,
  size = "md",
  surface = "field",
  className,
}: {
  /** Controlled value; omit it, with `name`, for a field a plain form submits. */
  value?: string;
  onChange?: (value: string) => void;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  /** Accessible name; defaults to the placeholder. */
  label?: string;
  size?: ControlSize;
  surface?: ControlSurface;
  className?: string;
}) {
  return (
    <label
      data-slot="search-field"
      data-size={size}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 px-3 text-muted-foreground transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/24",
        controlHeightClassName[size],
        controlSurfaceClassName[surface],
        className,
      )}
    >
      <Search className="size-3.5 shrink-0" aria-hidden />
      <input
        type="search"
        name={name}
        value={value}
        defaultValue={defaultValue}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground outline-none placeholder:text-placeholder [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  );
}

"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { cn, revealStripOption } from "./utils";
import { Button } from "./button";
import { NumberBadge } from "./number-badge";

// ─── Types ─────────────────────────────────────────────────────────────────────

export type FilterOption<T extends string = string> = {
  value: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  /**
   * Accessible name when the visible label is a bare noun that does not say
   * what the section is for.
   */
  ariaLabel?: string;
};

// ─── Internal helpers ──────────────────────────────────────────────────────────

/** Shared visual treatment for selectable filters and section tabs. */
export function filterControlButtonClassName(active: boolean, className?: string) {
  return cn(
    "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-control border border-transparent px-3 py-1 text-ui leading-5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:min-h-9",
    active
      ? "bg-secondary font-medium text-foreground"
      : "text-muted-foreground hover:bg-muted hover:text-foreground",
    className,
  );
}

function FilterControlContent({ option }: { option: FilterOption<string> }) {
  return (
    <>
      {option.icon ? (
        <span className="shrink-0">{option.icon}</span>
      ) : null}
      <span className="truncate">{option.label}</span>
      {typeof option.count === "number" ? (
        <NumberBadge count={option.count} className="shrink-0" />
      ) : null}
    </>
  );
}

function selectAdjacentOption<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  options: Array<FilterOption<T>>,
  index: number,
  onChange: (value: T) => void,
  semantics: "tab" | "radio",
) {
  if (semantics === "tab") return;
  const delta =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (!delta) return;
  event.preventDefault();
  const next = (index + delta + options.length) % options.length;
  onChange(options[next].value);
  const btn = event.currentTarget
    .closest("[role='radiogroup']")
    ?.querySelector<HTMLButtonElement>(
      `[data-filter-option="${options[next].value}"]`,
    );
  btn?.focus();
}

function FilterOptionButton<T extends string>({
  option,
  active,
  multiple = false,
  disabled = false,
  onSelect,
  onKeyDown,
  buttonRef,
  className,
}: {
  option: FilterOption<T>;
  active: boolean;
  multiple?: boolean;
  disabled?: boolean;
  onSelect: (value: T) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  className?: string;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role={multiple ? undefined : "radio"}
      aria-label={option.ariaLabel}
      aria-pressed={multiple ? active : undefined}
      aria-checked={multiple ? undefined : active}
      tabIndex={multiple || active ? 0 : -1}
      disabled={disabled || undefined}
      onClick={() => onSelect(option.value)}
      onKeyDown={onKeyDown}
      data-filter-option={String(option.value)}
      className={filterControlButtonClassName(active, className)}
    >
      <FilterControlContent option={option} />
    </button>
  );
}

function edgeMask(start: boolean, end: boolean): string | undefined {
  if (!start && !end) return undefined;
  const from = start ? "transparent 0, #000 24px" : "#000 0";
  const to = end ? "#000 calc(100% - 24px), transparent 100%" : "#000 100%";
  return `linear-gradient(to right, ${from}, ${to})`;
}

function useScrollableStrip<T extends string>(value: T, optionRefs: RefObject<Map<T, HTMLButtonElement>>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    revealStripOption(listRef.current, optionRefs.current.get(value));
  }, [value, optionRefs]);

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
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, []);

  const mask = edgeMask(edges.start, edges.end);
  return {
    listRef,
    maskStyle: mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined,
  };
}

// ─── Public API ────────────────────────────────────────────────────────────────

/**
 * FilterToolbar — wrapper row for any combination of filter controls.
 *
 * Composes FilterSegmented, FilterChipGroup, FilterResetButton, or other
 * controls in a wrapping flex row.
 */
export function FilterToolbar({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>{children}</div>
  );
}

/**
 * FilterSegmented — pick-one facet strip inside a pill container.
 *
 * Long option sets stay horizontally discoverable through edge fades and
 * active-option auto-scrolling.
 */
export function FilterSegmented<T extends string>({
  value,
  onChange,
  options,
  icon,
  className,
  "aria-label": ariaLabel = "Filter options",
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<FilterOption<T>>;
  icon?: ReactNode;
  className?: string;
  "aria-label"?: string;
}) {
  const optionRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const strip = useScrollableStrip(value, optionRefs);

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex max-w-full items-center overflow-hidden rounded-[var(--radius-card)] border border-border bg-panel",
        className,
      )}
    >
      <div
        ref={strip.listRef}
        style={strip.maskStyle}
        data-filter-inline-options=""
        className="flex min-w-0 items-center divide-x divide-border overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {icon ? (
          <span className="ml-1 flex shrink-0 text-muted-foreground/70">{icon}</span>
        ) : null}
        {options.map((option, index) => (
          <FilterOptionButton
            key={option.value}
            option={option}
            active={value === option.value}
            onSelect={onChange}
            onKeyDown={(event) =>
              selectAdjacentOption(event, options, index, onChange, "radio")
            }
            className="rounded-none first:rounded-l-control last:rounded-r-control"
            buttonRef={(element) => {
              if (element) optionRefs.current.set(option.value, element);
              else optionRefs.current.delete(option.value);
            }}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * FilterChipGroup — pick-one or pick-many chip set without a container pill.
 *
 * Pass a single `value` for radio semantics, or an array for toggle semantics
 * (each click toggles just the option that was clicked). `strip` keeps a long
 * set on one row that scrolls sideways, with edge fades and the active chip
 * scrolled into view, instead of wrapping onto several rows.
 */
export function FilterChipGroup<T extends string>({
  value,
  onChange,
  options,
  className,
  disabled = false,
  strip = false,
  "aria-label": ariaLabel = "Filter options",
}: {
  value: T | readonly T[];
  onChange: (value: T) => void;
  options: Array<FilterOption<T>>;
  className?: string;
  disabled?: boolean;
  strip?: boolean;
  "aria-label"?: string;
}) {
  const multiple = Array.isArray(value);
  const selected: readonly T[] = multiple ? (value as readonly T[]) : [value as T];
  const optionRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const scroller = useScrollableStrip(selected[0] as T, optionRefs);
  return (
    <div
      ref={strip ? scroller.listRef : undefined}
      style={strip ? scroller.maskStyle : undefined}
      role={multiple ? "group" : "radiogroup"}
      aria-label={ariaLabel}
      data-filter-strip={strip ? "" : undefined}
      className={cn(
        "flex items-center gap-1",
        strip ? "flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" : "flex-wrap gap-2",
        className,
      )}
    >
      {options.map((option, index) => (
        <FilterOptionButton
          key={option.value}
          option={option}
          active={selected.includes(option.value)}
          multiple={multiple}
          disabled={disabled}
          onSelect={onChange}
          onKeyDown={
            multiple
              ? undefined
              : (event) => selectAdjacentOption(event, options, index, onChange, "radio")
          }
          className={strip ? undefined : "max-w-full"}
          buttonRef={(element) => {
            if (element) optionRefs.current.set(option.value, element);
            else optionRefs.current.delete(option.value);
          }}
        />
      ))}
    </div>
  );
}

/**
 * FilterResetButton — a secondary action button that clears all active filters.
 * Uses the shared Button primitive at "outline" variant to remain consistent
 * with the design system's control contract.
 */
export function FilterResetButton({
  onClick,
  children = "Reset",
}: {
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      {children}
    </Button>
  );
}

"use client";

// AppSelect — THE canonical dropdown primitive, built on Base UI.
//
// Its public API has not changed; its floating layer has. The previous version
// implemented that layer itself: createPortal, getBoundingClientRect,
// scroll/resize repositioning, a document mousedown listener, Escape, Tab,
// Home/End, arrow-key roving with a hand-maintained activeIndex, and manual
// focus restoration to the trigger — roughly 200 lines whose only job was to
// be a listbox. Each of those is a place a floating surface goes wrong in a
// way a screenshot does not show: clipped inside a scroll container, stale
// position after the page scrolls, focus lost on close.
//
// Base UI owns all of it now (@base-ui/react/select, and combobox for the
// searchable variant, which is what a filterable list actually is). What stays
// here is what is ours: the two trigger skins, the option row, the group
// header, the hint column, and the token classes the ds barrel exports.
//
// The width rule is unchanged and is now CSS rather than measurement — at
// least the trigger's width, at least 320px, never wider than the viewport's
// gutters. `--anchor-width` and `--available-height` come from the Positioner.

import { useState, type ReactNode } from "react";
import { Combobox } from "@base-ui/react/combobox";
import {
  Select, SelectTrigger, SelectContent, SelectItem,
  selectVariantTriggerClasses as appSelectTriggerClasses, selectControlBaseClassName as appSelectTriggerBaseClassName,
  selectOptionClassName as appSelectOptionClassName, selectPopupClassName as appSelectPopupClassName,
} from "./select";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "./utils";

const appSelectSearchClassName =
  "h-11 min-h-11! min-w-11! w-full border-none bg-transparent text-base text-foreground outline-none placeholder:text-placeholder [@media(hover:hover)_and_(pointer:fine)]:h-7 [@media(hover:hover)_and_(pointer:fine)]:min-h-0! [@media(hover:hover)_and_(pointer:fine)]:min-w-0! md:text-ui";

export interface AppSelectOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Right-aligned secondary text in both the trigger row and the menu row. */
  hint?: ReactNode;
  /** Optional section heading. Consecutive options sharing a `group` render
   *  under one non-interactive header (e.g. vendor names on a model list). */
  group?: string;
  /** Plain-text used for `searchable` filtering when `label` is a node. Falls
   *  back to `value` + `group` + string `hint`. */
  searchText?: string;
}

/** The one prop set every variant takes. Deliberately not exported: the
 *  barrel's public surface is unchanged by this rewrite. */
interface AppSelectProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<AppSelectOption<T>>;
  placeholder?: string;
  size?: "sm" | "md";
  /** `form` matches input geometry; `field` is the bordered pill for filters. `bare` drops the
   *  border, background and shadow so the trigger is just its current value +
   *  a chevron — for dense inline rows such as the composer action bar, where
   *  a bordered control would read as a form embedded in a chat. `size` does
   *  not apply to `bare`, which is always one line tall. */
  variant?: "field" | "bare" | "form";
  /** Menu edge that lines up with the trigger. */
  align?: "start" | "end";
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
  /** Show a filter input at the top of the menu (for long lists). Filters on
   *  `searchText` ?? value + group + string hint. */
  searchable?: boolean;
  searchPlaceholder?: string;
  noResultsLabel?: string;
  /** Static text shown in the trigger BEFORE the current value, e.g.
   *  `Thinking:`. Use it when the value alone does not say what dimension is
   *  being chosen — `Default` in a row of bare selects names no dimension at
   *  all. It never appears in the menu rows, where the group header does that
   *  job. */
  triggerLabel?: ReactNode;
  /** Opt in when the selected value must stay readable before a long prefix. */
  truncateTriggerLabel?: boolean;
  /** Names the control for screen readers when the visible value alone does not
   *  say what is being chosen — e.g. three `bare` selects sharing one row. */
  "aria-label"?: string;
  /** Replaces the entire TriggerBody with a custom node. Use when the trigger
   *  should show something other than the selected value — e.g. an icon-only
   *  agent trigger. The chevron is still appended by the component. */
  triggerOverride?: ReactNode;
}

/** The text a searchable menu matches one option against. */
function haystack<T extends string>(option: AppSelectOption<T>): string {
  return (
    option.searchText ??
    `${option.value} ${option.group ?? ""} ${typeof option.hint === "string" ? option.hint : ""}`
  );
}

/** The group header above `rendered[index]`, when it opens a new group.
 *
 *  The sequence passed in must be the one actually on screen. Comparing an
 *  option against its neighbour in the FULL list silently loses the header
 *  whenever filtering removes the earlier members of a group: the first match
 *  still looks like it follows a same-group row, so nothing labels it. */
function groupHeader<T extends string>(
  rendered: Array<AppSelectOption<T>>,
  index: number,
): string | null {
  const current = rendered[index]?.group;
  if (!current) return null;
  return current === rendered[index - 1]?.group ? null : current;
}

function TriggerBody<T extends string>({
  selected,
  placeholder,
  variant,
  triggerLabel,
  truncateTriggerLabel = false,
}: {
  selected: AppSelectOption<T> | null;
  placeholder: string;
  variant: "field" | "bare" | "form";
  triggerLabel?: ReactNode;
  /** Opt in when the selected value must stay readable before a long prefix. */
  truncateTriggerLabel?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center truncate",
        // The label and its value are one phrase ("Thinking: Default"); every
        // other trigger keeps the pair spacing it already had.
        triggerLabel ? "gap-1.5" : "gap-2",
      )}
    >
      {triggerLabel ? (
        <span className={cn("font-normal text-muted-foreground", truncateTriggerLabel ? "min-w-0 truncate" : "shrink-0")}>{triggerLabel}</span>
      ) : null}
      <span className={triggerLabel && truncateTriggerLabel ? "shrink-0" : "truncate"}>{selected ? selected.label : placeholder}</span>
      {selected?.hint && variant !== "bare" ? (
        <span className="shrink-0 text-muted-foreground">{selected.hint}</span>
      ) : null}
    </span>
  );
}

function TriggerChevron({ variant }: { variant: "field" | "bare" | "form" }) {
  return (
    <ChevronDown
      className={cn(
        "h-3.5 w-3.5 shrink-0 transition-transform group-data-[popup-open]/app-select:rotate-180",
        variant === "bare" ? "opacity-60" : "text-muted-foreground/70",
      )}
    />
  );
}

function OptionBody<T extends string>({
  option,
  selected,
}: {
  option: AppSelectOption<T>;
  selected: boolean;
}) {
  return (
    <>
      <span className="min-w-0 flex-1 break-words">{option.label}</span>
      {option.hint ? (
        <span className="min-w-0 max-w-[55%] truncate text-meta text-faint">{option.hint}</span>
      ) : null}
      {selected ? <Check className="h-3.5 w-3.5 shrink-0 text-foreground" /> : null}
    </>
  );
}

function GroupHeader({ children }: { children: ReactNode }) {
  return (
    <div className="px-3 pb-0.5 pt-2 text-meta text-muted-ink">
      {children}
    </div>
  );
}

/**
 * AppSelect — THE canonical dropdown/menu primitive.
 *
 * A real styled dropdown (not a native `<select>`): a button trigger plus a
 * portaled, viewport-aware floating panel of option rows with a check on the
 * selected one. Built on design-system tokens (border/card/shadow/radius), so
 * it looks identical everywhere and matches the rest of the app. Use this
 * anywhere you'd reach for a `<select>` — plan pickers, filters, settings.
 */
export function AppSelect<T extends string>(props: AppSelectProps<T>) {
  return props.searchable ? <SearchableSelect {...props} /> : <PlainSelect {...props} />;
}

function PlainSelect<T extends string>({
  value,
  onChange,
  options,
  placeholder = "Select…",
  size = "md",
  variant = "field",
  align = "start",
  disabled = false,
  className,
  menuClassName,
  noResultsLabel = "No matches",
  triggerLabel,
  truncateTriggerLabel = false,
  "aria-label": ariaLabel,
  triggerOverride,
}: AppSelectProps<T>) {
  const selected = options.find((option) => option.value === value) ?? null;
  return (
    <Select
      value={value}
      onValueChange={(next: unknown) => {
        if (next != null) onChange(next as T);
      }}
      disabled={disabled}
      // Base UI's Select defaults to modal: it locks document scroll and makes
      // everything outside the popup inert. This control is a picker inside a
      // page, not a dialog — the implementation it replaces repositioned itself
      // while the page scrolled underneath it, and the searchable variant next
      // to it has no modal mode at all. Two sibling pickers in one row must not
      // treat the rest of the page differently.
      modal={false}
    >
      <SelectTrigger
        aria-label={ariaLabel}
        data-slot="app-select-trigger"
        variant={variant}
        size={size === "md" ? "default" : "sm"}
        indicator={<TriggerChevron variant={variant} />}
        className={cn("group/app-select", appSelectTriggerClasses[variant][size], className)}
      >
        {triggerOverride ?? <TriggerBody
          selected={selected}
          placeholder={placeholder}
          variant={variant}
          triggerLabel={triggerLabel}
          truncateTriggerLabel={truncateTriggerLabel}
        />}
      </SelectTrigger>
      <SelectContent
        side="bottom"
        sideOffset={6}
        align={align}
        alignItemWithTrigger={false}
        scrollArrows={false}
        animated={false}
        aria-label={ariaLabel ?? placeholder}
        className={cn("w-[max(var(--anchor-width),320px)]", menuClassName)}
      >
        {/* A menu with nothing in it still has to say so. The searchable
            branch gets this from Combobox.Empty; the plain branch has no
            query to come up empty, only a caller whose list is empty. */}
        {options.length === 0 ? (
          <p className="px-3 py-4 text-center text-meta text-faint">
            {noResultsLabel}
          </p>
        ) : null}
        {options.map((option, index) => {
          const header = groupHeader(options, index);
          return (
            <div key={option.value}>
              {header ? <GroupHeader>{header}</GroupHeader> : null}
              <SelectItem
                value={option.value}
                data-slot="app-select-option"
                className={cn(
                  appSelectOptionClassName,
                  option.value === value
                    ? "font-medium text-foreground"
                    : "text-foreground",
                )}
              >
                <OptionBody option={option} selected={false} />
              </SelectItem>
            </div>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/** The rendered rows of a searchable menu.
 *
 *  It reads the filtered items from Base UI rather than the caller's full
 *  list, because a group header is a statement about what is ON SCREEN: with
 *  the full list, filtering away the earlier members of a group takes that
 *  group's header with them. */
function FilteredRows<T extends string>({ value }: { value: T }) {
  const rendered = Combobox.useFilteredItems<AppSelectOption<T>>();
  return (
    <>
      {rendered.map((option, index) => {
        const header = groupHeader(rendered, index);
        return (
          <div key={option.value}>
            {header ? <GroupHeader>{header}</GroupHeader> : null}
            <Combobox.Item
              value={option}
              data-slot="app-select-option"
              className={cn(
                appSelectOptionClassName,
                option.value === value ? "font-medium text-foreground" : "text-foreground",
              )}
            >
              <OptionBody option={option} selected={option.value === value} />
            </Combobox.Item>
          </div>
        );
      })}
    </>
  );
}

/** A list long enough to need filtering is a combobox, not a select: the search
 *  field is what takes focus, while the trigger stays a button showing the
 *  current value. */
function SearchableSelect<T extends string>({
  value,
  onChange,
  options,
  placeholder = "Select…",
  size = "md",
  variant = "field",
  align = "start",
  disabled = false,
  className,
  menuClassName,
  searchPlaceholder = "Search…",
  noResultsLabel = "No matches",
  triggerLabel,
  truncateTriggerLabel = false,
  "aria-label": ariaLabel,
  triggerOverride,
}: AppSelectProps<T>) {
  const selected = options.find((option) => option.value === value) ?? null;
  const filter = Combobox.useFilter({ sensitivity: "base" });
  // The search field is ours to control, so that "a menu opens on an empty
  // query" is a property of this component rather than of whichever shape Base
  // UI infers. The implementation this replaces reset the query in openMenu for
  // the same reason; measured, the uncontrolled field already opened empty in
  // this shape, but it is not a thing to leave to inference.
  const [query, setQuery] = useState("");
  return (
    <Combobox.Root<AppSelectOption<T>, false>
      items={options}
      value={selected}
      onValueChange={(next) => {
        if (next) onChange(next.value);
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={(open) => {
        if (open) setQuery("");
      }}
      // No itemToStringLabel: that callback names an option for DISPLAY, and
      // the only string this component has for an option is its filtering
      // haystack — value + group + hint, which is not a label anyone should
      // ever read. The haystack stays where it belongs, in filter().
      filter={(option, query) => filter.contains(haystack(option), query)}
      disabled={disabled}
    >
      <Combobox.Trigger
        aria-label={ariaLabel}
        data-slot="app-select-trigger"
        className={cn(
          "group/app-select",
          appSelectTriggerBaseClassName,
          appSelectTriggerClasses[variant][size],
          className,
        )}
      >
        {triggerOverride ?? <TriggerBody
          selected={selected}
          placeholder={placeholder}
          variant={variant}
          triggerLabel={triggerLabel}
          truncateTriggerLabel={truncateTriggerLabel}
        />}
        <TriggerChevron variant={variant} />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          side="bottom"
          sideOffset={6}
          align={align}
          className="isolate z-popover"
        >
          <Combobox.Popup
            aria-label={ariaLabel ?? placeholder}
            className={cn(appSelectPopupClassName, menuClassName)}
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-border/60 bg-popover px-2 pb-2 pt-1">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
              <Combobox.Input
                placeholder={searchPlaceholder}
                data-slot="app-select-search"
                className={appSelectSearchClassName}
              />
            </div>
            {/* Base UI empties this element rather than unmounting it, so
                without `empty:hidden` its padding left a 32px gap above the
                matches on every filtered list. */}
            <Combobox.Empty className="px-3 py-4 text-center text-meta text-faint empty:hidden">
              {noResultsLabel}
            </Combobox.Empty>
            <Combobox.List className="min-h-0 flex-1 overflow-y-auto">
              <FilteredRows value={value} />
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

export {
  appSelectOptionClassName,
  appSelectSearchClassName,
  appSelectTriggerBaseClassName,
  appSelectTriggerClasses,
};

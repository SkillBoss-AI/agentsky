"use client"

import * as React from "react"
import { Select as SelectPrimitive } from "@base-ui/react/select"

import { cn } from "./utils"
import { disabledControlClassName, controlHeightClassName, controlSurfaceClassName } from "./control"
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from "lucide-react"

const SelectRequiredContext = React.createContext(false)

/** A select. `required` also marks its trigger `aria-required`, so assistive tech says the field must be filled. */
function Select<Value, Multiple extends boolean | undefined = false>(props: SelectPrimitive.Root.Props<Value, Multiple>) {
  return (
    <SelectRequiredContext.Provider value={Boolean(props.required)}>
      <SelectPrimitive.Root {...props} />
    </SelectRequiredContext.Provider>
  )
}

const selectVariantTriggerClasses = {
  form: {
    sm: cn(controlHeightClassName.sm, controlSurfaceClassName.form, "px-3 text-ui text-foreground hover:bg-muted/40"),
    md: cn(controlHeightClassName.md, controlSurfaceClassName.form, "px-3 text-ui text-foreground hover:bg-muted/40"),
  },
  bare: {
    sm: "h-11 min-h-11 gap-1 rounded-control px-1 text-ui text-muted-foreground hover:text-foreground",
    md: "h-11 min-h-11 gap-1 rounded-control px-1 text-ui text-muted-foreground hover:text-foreground",
  },
  field: {
    sm: cn(controlHeightClassName.sm, controlSurfaceClassName.field, "px-3 text-ui text-foreground hover:bg-muted/40"),
    md: cn(controlHeightClassName.md, controlSurfaceClassName.field, "px-3 text-ui text-foreground hover:bg-muted/40"),
  },
} as const;

const selectControlBaseClassName =
  disabledControlClassName + " inline-flex min-h-11! min-w-11! items-center justify-between gap-2 font-medium transition-colors [@media(hover:hover)_and_(pointer:fine)]:min-h-0! [@media(hover:hover)_and_(pointer:fine)]:min-w-0! focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed aria-invalid:border-destructive data-placeholder:text-muted-foreground select-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const selectOptionClassName =
  "flex min-h-11! min-w-11! w-full items-center gap-2 rounded-control px-3 py-2 text-left text-ui transition-colors data-highlighted:bg-muted/60 [@media(hover:hover)_and_(pointer:fine)]:min-h-8! [@media(hover:hover)_and_(pointer:fine)]:min-w-0!";

/** Shared floating surface for ordinary and searchable selection. */
const selectPopupClassName =
  "z-popover flex max-h-(--available-height) w-[max(var(--anchor-width),320px)] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[var(--radius-card)] border border-border bg-popover p-1 shadow-[var(--shadow-overlay)]";


const selectTriggerSizeClasses = {
  default: controlHeightClassName.md,
  sm: controlHeightClassName.sm,
} as const

const selectTriggerBaseClassName = selectControlBaseClassName

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-1 p-1", className)}
      {...props}
    />
  )
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("flex flex-1 text-left", className)}
      {...props}
    />
  )
}

function SelectTrigger({
  className,
  size = "default",
  children,
  variant = "field",
  indicator,
  ...props
}: SelectPrimitive.Trigger.Props & {
  variant?: "field" | "bare" | "form"
  indicator?: React.ReactNode
  size?: "sm" | "default"
}) {
  const required = React.useContext(SelectRequiredContext)
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      aria-required={required || undefined}
      className={cn(
        selectControlBaseClassName,
        // The variant table owns the trigger height for both sizes; the size
        // table below is kept for callers that style a bare Base UI trigger.
        selectVariantTriggerClasses[variant][size === "default" ? "md" : "sm"],
        className
      )}
      {...props}
    >
      {children}
      {indicator ?? <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
        }
      />}
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  scrollArrows = true,
  animated = true,
  ...props
}: SelectPrimitive.Popup.Props & {
  scrollArrows?: boolean
  animated?: boolean
} &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  >) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        className="isolate z-popover"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger}
          className={cn(
            selectPopupClassName,
            "w-(--anchor-width) min-w-36 origin-(--transform-origin)",
            animated && "duration-100 data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
        >
          {scrollArrows && <SelectScrollUpButton />}
          <SelectPrimitive.List className="min-h-0 flex-1 overflow-y-auto">{children}</SelectPrimitive.List>
          {scrollArrows && <SelectScrollDownButton />}
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        selectOptionClassName,
        disabledControlClassName,
        "cursor-default outline-none select-none data-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="flex min-w-0 flex-1 items-center gap-2">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none flex size-3.5 shrink-0 items-center justify-center" />
        }
      >
        <CheckIcon className="pointer-events-none size-3.5" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronUpIcon
      />
    </SelectPrimitive.ScrollUpArrow>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronDownIcon
      />
    </SelectPrimitive.ScrollDownArrow>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  selectTriggerBaseClassName,
  selectTriggerSizeClasses,
  selectVariantTriggerClasses,
  selectControlBaseClassName,
  selectOptionClassName,
  selectPopupClassName,
}

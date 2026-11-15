"use client"

import { Progress as ProgressPrimitive } from "@base-ui/react/progress"

import { cn } from "./utils"

/** A meter's fill colour: how the measured amount is going. */
export type ProgressTone = "neutral" | "success" | "brand" | "warning" | "danger"

const progressToneFill: Record<ProgressTone, string> = {
  neutral: "bg-ink",
  success: "bg-success",
  brand:   "bg-brand-ink",
  warning: "bg-warning",
  danger:  "bg-destructive",
}

/**
 * A progress bar. With `tone` it is a meter: a single 6px rounded bar whose
 * fill takes the tone's colour and eases to each new value; the value is
 * clamped to 0–100.
 */
function Progress({
  className,
  children,
  value,
  tone,
  trackClassName,
  indicatorClassName,
  ...props
}: ProgressPrimitive.Root.Props & {
  tone?: ProgressTone
  trackClassName?: string
  indicatorClassName?: string
}) {
  const meter = tone !== undefined
  return (
    <ProgressPrimitive.Root
      value={meter && value != null ? Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0)) : value}
      data-slot="progress"
      className={cn(meter ? "block w-full" : "flex flex-wrap gap-3", className)}
      {...props}
    >
      {children}
      <ProgressTrack className={cn(meter && "h-1.5 rounded-full", trackClassName)}>
        <ProgressIndicator className={cn(meter && cn("rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none", progressToneFill[tone]), indicatorClassName)} />
      </ProgressTrack>
    </ProgressPrimitive.Root>
  )
}

function ProgressTrack({ className, ...props }: ProgressPrimitive.Track.Props) {
  return (
    <ProgressPrimitive.Track
      className={cn(
        "relative flex h-1 w-full items-center overflow-x-hidden rounded-full bg-muted",
        className
      )}
      data-slot="progress-track"
      {...props}
    />
  )
}

function ProgressIndicator({
  className,
  ...props
}: ProgressPrimitive.Indicator.Props) {
  return (
    <ProgressPrimitive.Indicator
      data-slot="progress-indicator"
      className={cn("h-full bg-primary transition-[width] motion-reduce:transition-none", className)}
      {...props}
    />
  )
}

function ProgressLabel({ className, ...props }: ProgressPrimitive.Label.Props) {
  return (
    <ProgressPrimitive.Label
      className={cn("text-ui font-medium", className)}
      data-slot="progress-label"
      {...props}
    />
  )
}

function ProgressValue({ className, ...props }: ProgressPrimitive.Value.Props) {
  return (
    <ProgressPrimitive.Value
      className={cn(
        "ml-auto text-ui text-muted-foreground tabular-nums",
        className
      )}
      data-slot="progress-value"
      {...props}
    />
  )
}

export {
  Progress,
  ProgressTrack,
  ProgressIndicator,
  ProgressLabel,
  ProgressValue,
}

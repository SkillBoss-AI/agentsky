import { Loader2 } from "lucide-react"

import { cn } from "./utils"

/**
 * The one busy indicator.
 *
 * Measured on the commit before this component existed: 58 hand-rolled spin
 * indicators across 34 files, using four different icons (`Loader2`,
 * `LoaderCircle`, `Loader2Icon`, a spun `RefreshCw`), six sizes including an
 * off-scale `size-[18px]` — and 6 of the 58 carrying a reduced-motion guard.
 * The other 52 animated regardless of the setting. That is what a missing
 * component costs: an accessibility decision made correctly six times and
 * missed fifty-two, on a product where something is always loading.
 *
 * The guarantees are enforced, not advertised. `cn` resolves later classes over
 * earlier ones, so the reduced-motion guard, `shrink-0` and the size come AFTER
 * `className`: a caller passing `animate-none` or `size-8` cannot replace them.
 * `...props` is spread BEFORE the role and ARIA attributes for the same reason —
 * a stray `aria-hidden` cannot undo a `label`.
 *
 * Sizes read the icon tokens, so a spinner inside `data-density="compact"`
 * shrinks with everything around it. Colour is deliberately NOT a guarantee:
 * `text-faint` and `text-brand-ink` from a caller are meant to win.
 */
const spinnerSizes = {
  xs: "size-icon-xs",
  sm: "size-icon-sm",
  md: "size-icon",
  lg: "size-icon-lg",
  /** Block busy states — an empty list, a full-panel load. */
  xl: "size-icon-xl",
} as const

export type SpinnerSize = keyof typeof spinnerSizes

/** A full track keeps a task's running state legible throughout the rotation. */
function RingGlyph(props: React.ComponentProps<"svg">) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="12" cy="12" r="7" stroke="currentColor" strokeWidth="2" opacity="0.3" />
      <path d="M12 5a7 7 0 1 1-7 7" stroke="currentColor" strokeWidth="2" />
    </svg>
  )
}

function Spinner({
  size = "md",
  variant = "arc",
  label,
  className,
  ...props
}: Omit<React.ComponentProps<typeof Loader2>, "size" | "role" | "aria-hidden"> & {
  size?: SpinnerSize
  /** Track + rotating arc for ongoing work; existing loading indicators stay unchanged.
   *  `dots` is three pulsing dots that sit inline after a line of words; `size` does not apply to it. */
  variant?: "arc" | "ring" | "dots"
  /**
   * What the user is waiting for. Given, the spinner announces itself as a live
   * status; omitted, it is decorative and hidden from assistive tech — which is
   * correct when a visible label already sits beside it.
   */
  label?: string
}) {
  if (variant === "dots") {
    return (
      <span
        data-slot="spinner"
        className={cn("inline-flex items-center gap-0.5", className)}
        {...(label ? { role: "status", "aria-label": label } : { "aria-hidden": true })}
      >
        {[1, 2, 3].map((i) => (
          <span key={i} className="working-dot h-1 w-1 rounded-full bg-ink/55" />
        ))}
      </span>
    )
  }
  const Glyph = variant === "ring" ? RingGlyph : Loader2
  return (
    <Glyph
      {...props}
      data-slot="spinner"
      className={cn(
        className,
        "shrink-0 animate-spin motion-reduce:animate-none",
        spinnerSizes[size]
      )}
      {...(label
        ? { role: "status", "aria-label": label }
        : { "aria-hidden": true })}
    />
  )
}

export { Spinner, spinnerSizes }

import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"

import { cn } from "./utils"
import { disabledControlClassName, controlHeightClassName, controlSurfaceClassName, type ControlSize } from "./control"

const inputClassName = cn(
  disabledControlClassName,
  controlHeightClassName.md,
  controlSurfaceClassName.form,
  "min-h-11! min-w-11! w-full px-2.5 py-1 text-base [@media(hover:hover)_and_(pointer:fine)]:min-h-0! [@media(hover:hover)_and_(pointer:fine)]:min-w-0! transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/24 [&:is(.border-0,.border-none)]:focus-visible:ring-0 disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50",
)

/** A text field. `size` follows the control scale; the default `md` matches a default Button and an AppSelect of size md. */
function Input({ className, type, size = "md", ...props }: Omit<React.ComponentProps<"input">, "size"> & { size?: ControlSize }) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      data-size={size}
      aria-required={props.required || undefined}
      className={cn(
        inputClassName,
        size !== "md" && controlHeightClassName[size],
        (size === "xs" || size === "sm") && "md:text-ui",
        className
      )}
      {...props}
    />
  )
}

export { Input, inputClassName }

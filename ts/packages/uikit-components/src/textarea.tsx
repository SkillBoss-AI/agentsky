import * as React from "react"

import { cn } from "./utils"
import { disabledControlClassName } from "./control"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      aria-required={props.required || undefined}
      className={cn(
        disabledControlClassName,
        "flex field-sizing-content min-h-16 w-full rounded-control border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/24 [&:is(.border-0,.border-none)]:focus-visible:ring-0 disabled:cursor-not-allowed aria-invalid:border-destructive md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "./utils"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-meta font-medium whitespace-nowrap transition-colors focus-visible:border-line-strong has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        success: "bg-success/12 text-success",
        destructive:
          "bg-destructive/10 text-destructive dark:bg-destructive/20 [a]:hover:bg-destructive/20",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

/** Where a piece of work stands. A status is its words, with a dot beside them. */
export type StatusVariant =
  | "planned" | "todo" | "scheduled" | "active"
  | "waiting" | "blocked" | "paused"
  | "done" | "failed" | "closed"

const statusBadgeClasses: Record<StatusVariant, string> = {
  planned:   "bg-muted text-muted-ink",
  todo:      "bg-muted text-muted-ink",
  scheduled: "bg-muted text-muted-ink",
  active:    "bg-muted text-ink",
  waiting:   "bg-muted text-muted-ink",
  blocked:   "bg-destructive/10 text-ink",
  paused:    "bg-muted text-muted-ink",
  done:      "bg-success/10 text-success",
  failed:    "bg-destructive/10 text-ink",
  closed:    "bg-muted/70 text-muted-ink",
}

const statusDotClasses: Record<StatusVariant, string> = {
  planned:   "bg-muted-ink/45",
  todo:      "bg-muted-ink/45",
  scheduled: "bg-muted-ink/45",
  active:    "bg-ink/55 working-dot",
  waiting:   "bg-muted-ink/45",
  blocked:   "bg-warning",
  paused:    "bg-muted-ink/45",
  done:      "bg-success",
  failed:    "bg-ink/55",
  closed:    "bg-muted-ink/35",
}

/**
 * A short label in a pill. With `status` it says where a piece of work stands:
 * the state's tint and its dot before the words, the same wherever a status is
 * shown. Running and failed are neutral ink, never amber or red: the words say
 * which, and `active` keeps its pulse. `dot={false}` drops the dot.
 */
function Badge({
  className,
  variant = "default",
  status,
  dot = true,
  render,
  children,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & {
  status?: StatusVariant
  dot?: boolean
}) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: status
          ? cn("inline-flex items-center gap-2 rounded-full px-3 py-0.5 text-meta font-semibold", statusBadgeClasses[status], className)
          : cn(badgeVariants({ variant }), className),
        children: status && dot
          ? <><span aria-hidden className={cn("inline-block size-1.5 shrink-0 rounded-full", statusDotClasses[status])} data-status={status} />{children}</>
          : children,
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }

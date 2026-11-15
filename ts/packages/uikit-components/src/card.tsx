import * as React from "react"

import { cn } from "./utils"

/** The one flat panel frame: a hairline and the panel ground. Every Card
 *  draws it; `variant="panel"` draws it alone. */
export const panelFrameClassName = "rounded-card border border-line bg-panel"

const cardTones = {
  default: "",
  subtle: "border-line/70 bg-canvas",
  accent: "border-brand/25 bg-brand/[0.04]",
} as const

/** The one card.
 *  - `variant="card"` (default): the structured card with header, content and
 *    footer slots and its own spacing.
 *  - `variant="panel"`: the bare frame alone, no padding or layout, for a
 *    section that lays out its own contents.
 *  - `tone` only changes the fill: `default` the panel frame, `subtle` the
 *    canvas ground with a lighter border (content nested inside a panel),
 *    `accent` a brand-tinted fill (upsell, confirmation prompts).
 *  - `as` picks the element drawn (a section, a form, an article). */
export type CardProps = React.ComponentProps<"div"> & {
  size?: "default" | "sm"
  variant?: "card" | "panel"
  tone?: keyof typeof cardTones
  as?: "div" | "section" | "article" | "header" | "aside" | "span" | "form"
}

function Card({
  className,
  size = "default",
  variant = "card",
  tone = "default",
  as = "div",
  ...props
}: CardProps) {
  const Tag = as as "div"
  if (variant === "panel") {
    return <Tag className={cn(panelFrameClassName, cardTones[tone], className)} {...props} />
  }
  return (
    <Tag
      data-slot="card"
      data-size={size}
      className={cn(
        panelFrameClassName,
        cardTones[tone],
        "group/card flex flex-col gap-(--card-spacing) overflow-hidden py-(--card-spacing) text-ui text-card-foreground [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-card *:[img:last-child]:rounded-b-card",
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-card px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "font-heading text-subhead font-medium group-data-[size=sm]/card:text-ui",
        className
      )}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-ui text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-(--card-spacing)", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-b-card border-t bg-muted/50 p-(--card-spacing)",
        className
      )}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}

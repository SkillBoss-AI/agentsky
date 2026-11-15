"use client";

import { Accordion as AccordionPrimitive } from "@base-ui/react/accordion"

import { cn } from "./utils"
import { disabledControlClassName } from "./control"
import { ChevronDownIcon, ChevronUpIcon, MinusIcon, PlusIcon } from "lucide-react"

function Accordion({ className, ...props }: AccordionPrimitive.Root.Props) {
  return (
    <AccordionPrimitive.Root
      data-slot="accordion"
      className={cn("flex w-full flex-col", className)}
      {...props}
    />
  )
}

function AccordionItem({ className, ...props }: AccordionPrimitive.Item.Props) {
  return (
    <AccordionPrimitive.Item
      data-slot="accordion-item"
      className={cn("not-last:border-b", className)}
      {...props}
    />
  )
}

/**
 * `indicator` picks which affordance the trigger shows. "chevron" is the
 * product default; "plus" is the marketing FAQ's, so the two surfaces stay one
 * component instead of one growing a local copy for the sake of an icon.
 */
function AccordionTrigger({
  className,
  children,
  indicator = "chevron",
  ...props
}: AccordionPrimitive.Trigger.Props & { indicator?: "chevron" | "plus" }) {
  const [ClosedIcon, OpenIcon] =
    indicator === "plus" ? [PlusIcon, MinusIcon] : [ChevronDownIcon, ChevronUpIcon];
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        data-slot="accordion-trigger"
        className={cn(
          disabledControlClassName,
          "group/accordion-trigger relative flex flex-1 items-start justify-between rounded-[var(--radius-card)] border border-transparent py-2.5 text-left text-sm font-medium transition-all outline-none hover:underline focus-visible:border-line-strong focus-visible:after:border-line-strong aria-disabled:pointer-events-none **:data-[slot=accordion-trigger-icon]:ml-auto **:data-[slot=accordion-trigger-icon]:size-4 **:data-[slot=accordion-trigger-icon]:text-muted-foreground",
          className
        )}
        {...props}
      >
        {children}
        <ClosedIcon data-slot="accordion-trigger-icon" className="pointer-events-none shrink-0 group-aria-expanded/accordion-trigger:hidden" />
        <OpenIcon data-slot="accordion-trigger-icon" className="pointer-events-none hidden shrink-0 group-aria-expanded/accordion-trigger:inline" />
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  )
}

function AccordionContent({
  className,
  children,
  ...props
}: AccordionPrimitive.Panel.Props) {
  return (
    <AccordionPrimitive.Panel
      data-slot="accordion-content"
      className="overflow-hidden text-sm data-open:animate-accordion-down data-closed:animate-accordion-up"
      {...props}
    >
      <div
        className={cn(
          "h-(--accordion-panel-height) pt-0 pb-2.5 data-ending-style:h-0 data-starting-style:h-0 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
          className
        )}
      >
        {children}
      </div>
    </AccordionPrimitive.Panel>
  )
}

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent }

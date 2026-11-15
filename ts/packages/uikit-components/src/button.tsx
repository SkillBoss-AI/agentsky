import type { ReactNode } from "react"
import { Children, isValidElement } from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "./utils"
import { disabledControlClassName } from "./control"
import { TooltipContent } from "./tooltip"
import { Spinner } from "./spinner"

const buttonVariantClasses = {
  form:
    "bg-primary text-primary-foreground hover:bg-action-hover",
  default:
    "bg-primary text-primary-foreground hover:bg-action-hover",
  outline:
    "border border-input bg-card hover:bg-accent hover:text-accent-foreground",
  secondary:
    "bg-secondary text-secondary-foreground hover:bg-muted",
  ghost:
    "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
  /* An icon-only control: the ghost ground in the muted ink. */
  icon:
    "hover:bg-muted aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50 text-muted-ink hover:text-ink",
  composer:
    "border border-line bg-transparent text-composer-ink font-normal hover:bg-transparent hover:border-line-strong hover:text-ink aria-expanded:bg-transparent aria-expanded:border-line-strong aria-expanded:text-ink",
  destructive:
    "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive",
  link: "text-primary underline-offset-4 hover:underline",
  /* The one action on an ink ground, such as a loud promo: the ground's inverse in either theme. */
  onInk: "bg-primary-foreground text-primary hover:opacity-90",
  /* The marketing page's inverted CTA: it only ever sits on the navy band,
     whose ground is the same in both themes, so it reads the band's own
     foreground token rather than a literal white. */
  inverse: "bg-band-foreground text-navy hover:opacity-90",
} as const

const buttonSizeClasses = {
  default:
    "h-11 px-5 py-2 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3 [@media(hover:hover)_and_(pointer:fine)]:h-9",
  xs: "h-11 gap-1 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3 [@media(hover:hover)_and_(pointer:fine)]:h-7",
  sm: "h-11 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5 [&_svg:not([class*='size-'])]:size-3.5 [@media(hover:hover)_and_(pointer:fine)]:h-8",
  icon: "size-11 rounded-full [@media(hover:hover)_and_(pointer:fine)]:size-9",
  /* Marketing pages read at arm's length: the CTA keeps its 44px target on
     every pointer and takes the roomier padding a hero action wants. Shape,
     type step and weight stay the base contract's, so a marketing CTA and the
     site header's own control on the same screen are one control. */
  marketing: "h-11 px-5",
  "icon-xs": "relative size-11 rounded-full after:absolute after:-inset-0.5 [&_svg:not([class*='size-'])]:size-3 [@media(hover:hover)_and_(pointer:fine)]:size-6",
  "icon-sm": "size-11 rounded-full [@media(hover:hover)_and_(pointer:fine)]:size-7",
} as const

const buttonVariants = cva(
  // AgentSky's Codex control contract: calm sentence case, token-based control corners,
  // one hairline of lift, and a 44px mobile target that becomes dense on desktop.
  // Base UI remains the interaction owner; this component owns only the shared
  // visual and sizing contract.
  disabledControlClassName + " group/button inline-flex min-h-11! min-w-11! shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full text-cta font-medium transition-all outline-none select-none [@media(hover:hover)_and_(pointer:fine)]:min-h-0! [@media(hover:hover)_and_(pointer:fine)]:min-w-0! focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:cursor-default aria-invalid:ring-destructive dark:aria-invalid:ring-destructive/70 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: buttonVariantClasses,
      size: buttonSizeClasses,
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function showsSpinner(children: unknown): boolean {
  return Children.toArray(children as React.ReactNode).some((child) => isValidElement(child) && child.type === Spinner)
}

/**
 * The one button. `variant="icon"` with `size="icon-sm"` is the icon-only
 * control: its `aria-label` is its name, and `tooltip` (its name, or more)
 * shows on hover and focus, so an icon's meaning is never guessed. With a
 * tooltip the button stays the root element, so it still works as another
 * trigger's `render`. While a `Spinner` is among its children it is `aria-busy`, so assistive tech hears that it is
 * working while its label stays; a caller's own `aria-busy` wins.
 */
function Button({
  className,
  variant = "default",
  size = "default",
  tooltip,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants> & { tooltip?: ReactNode }) {
  const button = (
    <ButtonPrimitive
      data-slot={variant === "icon" ? "icon-button" : "button"}
      aria-busy={showsSpinner(props.children) || undefined}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
  if (tooltip == null) return button
  return (
    <BaseTooltip.Root disableHoverablePopup>
      <BaseTooltip.Trigger delay={0} closeDelay={0} render={button} />
      <TooltipContent>{tooltip}</TooltipContent>
    </BaseTooltip.Root>
  )
}

/** The icon-only control's classes, for a trigger drawn without a Button. */
const iconButtonClassName = buttonVariants({ variant: "icon", size: "icon-sm" })

export { Button, buttonSizeClasses, buttonVariantClasses, buttonVariants, iconButtonClassName }

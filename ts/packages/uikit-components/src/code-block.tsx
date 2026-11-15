import { cn } from "./utils"

/** Shared code body for standalone blocks and callers that provide their own frame.
 * Wide code scrolls inside the container instead of widening the page. */
function CodeBlock({
  children,
  className,
  tone = "surface",
  ...props
}: Omit<React.ComponentProps<"pre">, "children"> & {
  children: React.ReactNode
  /**
   * `surface` sits in a panel — a bordered well on the app's inset surface.
   * `bare` has no chrome, for a caller that already draws the container.
   */
  tone?: "surface" | "bare"
}) {
  return (
    <pre
      data-slot="code-block"
      className={cn(
        "min-w-0 max-w-full overflow-x-auto font-mono text-meta leading-relaxed",
        tone === "surface" &&
          "rounded-card border border-line bg-surface p-md text-ink",
        className
      )}
      {...props}
    >
      {children}
    </pre>
  )
}

export { CodeBlock }

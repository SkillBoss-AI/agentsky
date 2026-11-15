"use client";

// Thin wrapper around react-resizable-panels, styled to this app's design
// tokens. Reproduces Claude Code / Codex's minimal handle style: a 1 px
// hairline that gains a slightly stronger tint on hover; no grip-dot widget.
//
// Usage matches the standard shadcn resizable API:
//   <ResizablePanelGroup direction="horizontal">
//     <ResizablePanel defaultSize={17}>...</ResizablePanel>
//     <ResizableHandle />
//     <ResizablePanel defaultSize={83}>...</ResizablePanel>
//   </ResizablePanelGroup>

import * as ResizablePrimitive from "react-resizable-panels";
import { cn } from "./utils";

const ResizablePanelGroup = ({
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.PanelGroup>) => (
  <ResizablePrimitive.PanelGroup
    className={cn(
      "flex h-full w-full data-[panel-group-direction=vertical]:flex-col",
      className,
    )}
    {...props}
  />
);

const ResizablePanel = ResizablePrimitive.Panel;

/** The drag divider between two panels.
 *
 * Renders as a 1 px hairline (var(--color-line)) with a 20 px invisible
 * hit-area overlay so the cursor target is comfortable. On hover the hairline
 * gains `bg-line-hover` tint; on keyboard focus it shows the standard ring.
 *
 * No grip-dot widget — matches Claude Code / Codex's handle style exactly. */
const ResizableHandle = ({
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.PanelResizeHandle>) => (
  <ResizablePrimitive.PanelResizeHandle
    className={cn(
      // Hairline visual — 1 px wide (or tall for vertical groups)
      "relative flex w-px shrink-0 items-center justify-center bg-line",
      "data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full",
      // Wider invisible hover target: 20 px centred on the 1 px line
      "after:absolute after:inset-y-0 after:left-1/2 after:w-5 after:-translate-x-1/2",
      "data-[panel-group-direction=vertical]:after:left-0 data-[panel-group-direction=vertical]:after:top-1/2 data-[panel-group-direction=vertical]:after:h-5 data-[panel-group-direction=vertical]:after:w-full data-[panel-group-direction=vertical]:after:-translate-y-1/2 data-[panel-group-direction=vertical]:after:translate-x-0",
      // Hover: hairline becomes slightly more visible
      "hover:bg-line-hover",
      // Active drag
      "data-[resize-handle-active]:bg-line-strong",
      // Keyboard focus ring
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-1",
      // Cursor
      "cursor-col-resize data-[panel-group-direction=vertical]:cursor-row-resize",
      // Respect reduced-motion preference (no transitions needed for a static hairline)
      className,
    )}
    {...props}
  />
);

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };

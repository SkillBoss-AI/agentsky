"use client";

import { PanelRight } from "lucide-react";
import type { ButtonHTMLAttributes, ComponentType, MouseEvent } from "react";
import { Button, Tooltip, TooltipContent, TooltipTrigger } from "@uikit/components/ds";
import { cn } from "@uikit/components/utils";

/**
 * The single affordance for showing and hiding a right-side panel.
 *
 * Codex's rule, adopted here: the glyph never changes between the two states.
 * A toggle that swaps its icon (`</>` closed, split-panel open) made the reader
 * work out whether the picture meant "what will happen" or "what is happening";
 * a fixed glyph with a pressed background (`aria-pressed`) says both at once
 * — the panel this button owns is open exactly when the button reads pressed.
 *
 * `icon` identifies WHICH panel the button owns (the split-panel mark for the
 * tool workspace, the code mark for the API panel); it is never a state cue.
 */
export function PanelDockToggle({
  open,
  onClick,
  panelLabel = "side",
  label: translatedLabel,
  icon: Icon = PanelRight,
  className,
  ...props
}: {
  open: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  panelLabel?: string;
  /** Host translation of the complete action, when available. */
  label?: string;
  /** Which panel this toggle owns. Defaults to the split-panel mark. */
  icon?: ComponentType<{ className?: string }>;
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "onClick" | "children" | "aria-label" | "title">) {
  const label = translatedLabel ?? `Toggle ${panelLabel} panel`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="icon"
            size="icon-sm"
            title={undefined}
            aria-label={label}
            tooltip={label}
            aria-pressed={open}
            onClick={onClick}
            className={cn(
              "size-11 [@media(hover:hover)_and_(pointer:fine)]:size-8 rounded-[var(--radius-control)] text-muted-ink hover:bg-surface hover:text-ink [&_svg]:size-4",
              open && "bg-surface text-ink",
              className,
            )}
            {...props}
          >
            <Icon className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent side="bottom" className="bg-panel text-ink">{label}</TooltipContent>
    </Tooltip>
  );
}

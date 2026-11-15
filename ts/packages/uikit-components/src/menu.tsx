"use client";

import type { ComponentProps, ComponentType } from "react";
import { Menu as Primitive } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import { cn } from "./utils";
import { Button } from "./button";
import { disabledControlClassName } from "./control"

function Popup({ className, ...props }: ComponentProps<typeof Primitive.Popup>) {
  return (
    <Primitive.Popup
      className={(state) => cn(
        "z-popover min-w-52 max-w-[calc(100vw-1rem)] max-h-[var(--available-height)] overflow-y-auto rounded-menu bg-popover p-1 text-ink shadow-[var(--shadow-overlay)] outline-none origin-(--transform-origin) transition-[scale,opacity] duration-snap data-starting-style:scale-[.98] data-starting-style:opacity-0 data-ending-style:scale-[.98] data-ending-style:opacity-0",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function Positioner({ className, ...props }: ComponentProps<typeof Primitive.Positioner>) {
  return (
    <Primitive.Positioner align="start" sideOffset={1} collisionPadding={6}
      className={(state) => cn(
        "z-popover",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function Item({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      className={(state) => cn(
        disabledControlClassName,
        "flex min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-8 cursor-pointer select-none items-center gap-1.5 rounded-context px-2 py-1.5 text-ui font-medium text-ink outline-none data-highlighted:bg-surface data-disabled:pointer-events-none ",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function Separator({ className, ...props }: ComponentProps<typeof Primitive.Separator>) {
  return (
    <Primitive.Separator
      className={(state) => cn(
        "my-1 h-px bg-line",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

/** One action on a file or row: rename, download, share, delete, history. */
export type MenuAction = {
  label: string;
  icon: ComponentType<{ className?: string }>;
  onClick?: () => void;
  /** A link instead of a callback, e.g. a download or a new tab. */
  href?: string;
  /** With `href`: save the file, under this name when it is a string. */
  download?: string | true;
  disabled?: boolean;
  /** Drawn as the current view, e.g. version history is open. */
  active?: boolean;
  destructive?: boolean;
};

/**
 * `Menu.Actions`: the one ⋯ menu every file row and every open file uses, drawn from data.
 *
 * @param items - The actions, in order; renders nothing when empty.
 * @param label - The trigger's accessible name (default "More actions").
 * @param triggerClassName - Tone of the trigger where it sits, e.g. a pane header.
 */
function Actions({ items, label = "More actions", triggerClassName }: {
  items: readonly MenuAction[];
  label?: string;
  triggerClassName?: string;
}) {
  if (items.length === 0) return null;
  return (
    <Primitive.Root>
      <Primitive.Trigger render={<Button variant="icon" size="icon-sm" aria-label={label} tooltip={label} className={triggerClassName}><Ellipsis className="size-3.5" /></Button>} />
      <Primitive.Portal>
        <Positioner align="end">
          <Popup>
            {items.map((item) => (
              <Item key={item.label} onClick={item.onClick} disabled={item.disabled} className={cn(item.destructive && "text-destructive")}
                render={item.href ? <a href={item.href} download={item.download === true ? "" : item.download} target={item.download ? undefined : "_blank"} rel={item.download ? undefined : "noreferrer"} /> : undefined}>
                <item.icon className="size-4" aria-hidden />
                {item.label}
                {item.active && <span className="ml-auto text-meta text-muted-ink">Open</span>}
              </Item>
            ))}
          </Popup>
        </Positioner>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export const Menu = { ...Primitive, Popup, Positioner, Item, Separator, Actions };

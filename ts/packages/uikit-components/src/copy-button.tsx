"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { cn } from "./utils";

/** How long a button reads "Copied" before it returns to its label. */
const COPY_CONFIRM_MS = 1500;

const COPY_FAILED = "Couldn’t copy — select the text and copy it yourself.";

/**
 * Put text on the clipboard.
 *
 * @returns true when the browser accepted the write, false when it refused
 *   (no permission, insecure context, no clipboard API). Never throws.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The copy state for a surface with one or several copy controls.
 *
 * `copy(text, key)` writes the text and marks `key` as copied for
 * {@link COPY_CONFIRM_MS}; a later copy replaces the earlier mark, and an
 * unmount cancels the pending reset. A refused write shows one error toast
 * (`errorMessage`, or a default asking the person to copy by hand) and
 * resolves false.
 *
 * @param options.errorMessage Toast text when the write is refused; `null` for no toast.
 * @param options.onCopied Called after every successful write, e.g. for analytics.
 */
export function useCopy(options: { errorMessage?: string | null; onCopied?: (key: string) => void } = {}) {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const generation = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => () => {
    generation.current += 1;
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const copy = useCallback(async (text: string, key = "default"): Promise<boolean> => {
    const mine = ++generation.current;
    const ok = await copyText(text);
    if (mine !== generation.current) return ok;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (!ok) {
      setCopied(null);
      const message = optionsRef.current.errorMessage === undefined ? COPY_FAILED : optionsRef.current.errorMessage;
      if (message) toast.error(message);
      return false;
    }
    optionsRef.current.onCopied?.(key);
    setCopied(key);
    timer.current = window.setTimeout(() => {
      setCopied((current) => (current === key ? null : current));
      timer.current = null;
    }, COPY_CONFIRM_MS);
    return true;
  }, []);

  return useMemo(() => ({ copied, copy, isCopied: (key = "default") => copied === key }), [copied, copy]);
}

type CopyButtonProps = Omit<ComponentPropsWithoutRef<typeof Button>, "value" | "onClick" | "children"> & {
  /** The text to copy, or a function that produces it at click time (may be async). */
  value: string | (() => string | Promise<string>);
  /** What the button says. Default "Copy". */
  label?: string;
  /** What it says for a moment after a successful copy. Default "Copied". */
  copiedLabel?: string;
  /** Names the value for a reader that cannot see what the button sits beside ("Copy" → "Copy invite link"). */
  describes?: string;
  /** Show only the icon; the label becomes the tooltip and accessible name. */
  iconOnly?: boolean;
  /** Toast text when the write is refused; `null` for none. */
  errorMessage?: string | null;
  /** Called after a successful copy. */
  onCopied?: () => void;
};

/**
 * The one copy control: writes `value`, swaps its icon and label to a check
 * and "Copied" for {@link COPY_CONFIRM_MS}, and toasts when the browser
 * refuses. Defaults to a small outline button; every Button variant and size
 * is accepted.
 */
export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  describes,
  iconOnly = false,
  errorMessage,
  onCopied,
  variant = "outline",
  size,
  className,
  ...props
}: CopyButtonProps) {
  const { copied, copy } = useCopy({ errorMessage, onCopied: onCopied ? () => onCopied() : undefined });
  const done = copied !== null;
  const accessibleName = describes ? `${label} ${describes}` : label;

  async function onClick() {
    let text: string;
    try {
      text = typeof value === "function" ? await value() : value;
    } catch {
      if (errorMessage !== null) toast.error(errorMessage ?? COPY_FAILED);
      return;
    }
    await copy(text);
  }

  const icon = done
    ? <Check data-icon="inline-start" className="size-3.5" aria-hidden />
    : <Copy data-icon="inline-start" className="size-3.5" aria-hidden />;

  if (iconOnly) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant={variant === "outline" ? "ghost" : variant}
              size={size ?? "icon-xs"}
              aria-label={done ? copiedLabel : accessibleName}
              data-copied={done || undefined}
              className={cn("shrink-0", className)}
              onClick={() => void onClick()}
              {...props}
            />
          }
        >
          {icon}
        </TooltipTrigger>
        <TooltipContent>{done ? copiedLabel : accessibleName}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size ?? "xs"}
      aria-label={describes ? accessibleName : undefined}
      data-copied={done || undefined}
      className={cn("shrink-0", className)}
      onClick={() => void onClick()}
      {...props}
    >
      {icon}
      <span aria-live="polite">{done ? copiedLabel : label}</span>
    </Button>
  );
}

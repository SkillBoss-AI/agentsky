"use client";

import { cn } from "./utils";
import type { HTMLAttributes } from "react";

/**
 * Bubble — a chat message bubble.
 *
 * Two tones:
 * - `user` (default): the person's own message. Uses `--bubble-user` background
 *   and `--bubble-user-foreground` text (tokens defined in globals.css). In dark
 *   mode these flip to foreground-on-card for strong contrast.
 * - `assistant`: the agent's reply. Uses `--bubble-assistant` background
 *   (a subtle muted tint defined in globals.css) with default foreground text.
 *
 * Both tones receive the `.type-prose` class (14px / 22px line-height) and the
 * `--radius-bubble` corner radius (20px) defined in globals.css.
 *
 * Note: chat-site adoption is deferred until PR #463 (design/trace-rendering-tyny)
 * is merged. This component is registered in the gallery for preview only.
 */
export function Bubble({
  tone = "user",
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  tone?: "user" | "assistant";
}) {
  return (
    <div
      className={cn(
        "type-prose rounded-bubble px-6 py-3",
        tone === "user"
          ? "bg-bubble-user text-[color:var(--bubble-user-foreground)]"
          : "bg-bubble-assistant",
        className,
      )}
      {...props}
    />
  );
}

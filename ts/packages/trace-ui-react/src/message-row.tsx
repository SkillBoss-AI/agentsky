"use client";

import { communicationTimestampMs as commentTimestampMs } from "./communication-timestamp";
import React, { useEffect, useState, type ReactNode } from "react";

function absoluteTitle(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

/**
 * MessageRow — single wrapper for one visible turn. It keeps thoughts, tool
 * calls, and text on one compact timeline and avoids replaying the entry
 * animation for messages that existed at first paint.
 *
 * Use `useHistoricalIds` to compute the `isHistorical` flag once per
 * timeline render and pass it down to each row.
 */
export const ENTRY_ANIMATION =
  "animate-in fade-in slide-in-from-bottom-2 duration-300 ease-out";

export interface MessageRowProps {
  /** Message id — also written to `data-message-id` for scroll queries. */
  messageId: string;
  /** "page" widens to `max-w-reading` for full-route surfaces. */
  variant?: "default" | "page";
  /** True if this id was present at the first non-empty mount of the list. */
  isHistorical: boolean;
  createdAt?: Date | string | null;
  /** Timeline-owned clock shared by every row; avoids one interval per message. */
  now: number;
  /** Suppress this row's own relative-time label when the timeline already groups it. */
  hideTimeLabel?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Returns a relative-time label ("just now", "5 minutes ago", "yesterday")
 * for display next to a message. Pass the current timestamp as `now` so the
 * caller controls update frequency and avoids per-row intervals.
 */
export function messageTimeLabel(
  createdAt: Date | string | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!createdAt) return null;
  const date = new Date(commentTimestampMs(createdAt));
  if (Number.isNaN(date.getTime())) return null;
  const diffSec = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (diffSec < 60) return "just now";
  // Always human-readable relative time, never a bare calendar date.
  // Intl.RelativeTimeFormat keeps the phrasing locale-aware and
  // `numeric: "auto"` yields "yesterday"/"last week" where natural.
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return rtf.format(-diffMin, "minute");
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return rtf.format(-diffHr, "hour");
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 7) return rtf.format(-diffDay, "day");
  const diffWeek = Math.round(diffDay / 7);
  if (diffWeek < 5) return rtf.format(-diffWeek, "week");
  const diffMonth = Math.round(diffDay / 30);
  if (diffMonth < 12) return rtf.format(-diffMonth, "month");
  return rtf.format(-Math.round(diffDay / 365), "year");
}

/**
 * Returns an absolute local-time string with timezone abbreviation for use
 * as a tooltip, e.g. "05/26/2026, 8:34 PM CST". Uses the browser's local
 * timezone; rendered with suppressHydrationWarning.
 */
export function messageTimeTitle(
  createdAt: Date | string | null | undefined,
): string | undefined {
  if (!createdAt) return undefined;
  const date = new Date(commentTimestampMs(createdAt));
  if (Number.isNaN(date.getTime())) return undefined;
  return absoluteTitle(date);
}

export function MessageRow({
  messageId,
  variant = "default",
  isHistorical,
  createdAt,
  now,
  hideTimeLabel = false,
  className = "",
  children,
}: MessageRowProps) {
  const animation = isHistorical ? "" : ENTRY_ANIMATION;
  const widthCap = variant === "page" ? "max-w-reading" : "";

  const timeLabel = hideTimeLabel ? null : messageTimeLabel(createdAt, now);

  return (
    <div
      data-message-id={messageId}
      data-role="assistant"
      className={`w-full min-w-0 ${widthCap} ${animation} ${className}`
        .replace(/\s+/g, " ")
        .trim()}
    >
      {timeLabel && (
        <div
          className="mb-1 pl-0.5 text-meta leading-none text-muted-foreground"
          title={messageTimeTitle(createdAt)}
          // title uses browser local timezone — suppress SSR/client mismatch
          suppressHydrationWarning
        >
          {timeLabel}
        </div>
      )}
      {/* space-y-4 (16px) rather than space-y-2 (8px): 27 items at
          8px collapse into a wall; 16px gives each element legible breathing
          room without any new chrome. Width is unchanged. */}
      <div className="assistant-turn-shell min-w-0 space-y-4">
        {children}
      </div>
    </div>
  );
}

/**
 * Snapshots the message ids visible at first non-empty mount of the
 * timeline. Returns a predicate `(id) => boolean` that's true for those
 * historical ids and false for messages that arrive after mount (SSE
 * deltas, the user's own send). Skip the entry animation for historical
 * ids so opening an existing thread doesn't mass-animate every prior turn.
 */
export function useHistoricalIds(
  allIds: readonly string[],
): (id: string) => boolean {
  // Snapshot ids at first non-empty render so subsequent re-mounts
  // (e.g. tab switch → URL navigation → component destroy/recreate)
  // don't mass-animate every turn. When the component first renders
  // with an empty list, snapshot the *next* batch as historical.
  const [firstSeen, setFirstSeen] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (firstSeen !== null) return;
    if (allIds.length === 0) return;
    setFirstSeen(new Set(allIds));
  }, [firstSeen, allIds]);

  // Until the snapshot is taken, treat all ids as historical (no animation).
  return (id) => firstSeen?.has(id) ?? true;
}

MessageRow.displayName = "MessageRow";

"use client";

import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * The transcript's marker column.
 *
 * Every row in a transcript — the agent's prose, a tool call, its output, a
 * thought, a usage receipt, the person's own message — is drawn by this one
 * component, so the whole column lines up and the eye can scan it. Before it,
 * every row started at the same x with no mark of its own, and "Starting the
 * SEO strategy…" and "Ran a command, used the browser…" were the same shape in
 * two greys (chairman, 2026-09-03: “没有标记列是它读起来像一坨的根因”).
 *
 * The marks are the ones Claude Code's transcript uses, and they mean the same
 * things here — this is a reproduction, not an interpretation:
 *
 *   ⏺  an action, and the agent's own prose (the turn speaking)
 *   ⎿  the output of the action above it
 *   ✻  a thought
 *
 * The set is closed. A new row type takes one of these or none; it does not
 * bring a fourth glyph. The person's own message carries no mark at all — the
 * desktop app draws it as a bubble, and the bubble is its identity.
 */
export type TranscriptMarker = "action" | "result" | "thinking" | "none";

const GLYPH: Record<Exclude<TranscriptMarker, "none">, string> = {
  action: "⏺",
  result: "⎿",
  thinking: "✻",
};

/** Tone per mark: the action dot carries the column, a result is subordinate to
 *  the row above it, and a thought is quieter still. */
const TONE: Record<Exclude<TranscriptMarker, "none">, string> = {
  action: "text-secondary-ink",
  result: "text-faint",
  thinking: "text-faint",
};

export function TranscriptRow({
  marker,
  children,
  className,
}: {
  marker: TranscriptMarker;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 gap-2", className)} data-transcript-marker={marker}>
      {/* Always occupied, never collapsed: a row without a mark still reserves
          the column, because a gutter that some rows skip is not a column and
          the text under it stops lining up. */}
      <span
        aria-hidden="true"
        className={cn(
          // text-prose: the mark shares the body's baseline, so it is the
          // body's size. At text-ui it sat a pixel high against the line it
          // marks and added a fourth size to a transcript that should have one.
          "w-4 shrink-0 select-none text-center font-mono text-[length:inherit] leading-[1.6]",
          marker === "none" ? "text-transparent" : TONE[marker],
        )}
      >
        {marker === "none" ? "" : GLYPH[marker]}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

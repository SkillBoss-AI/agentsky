

// Claude Code-style inline diff for file-editing tool calls, derived purely
// from the call's own args (old_string/new_string, edits[], content, or a
// codex apply_patch envelope). The diff math is the shared code-changes model
// the Mac also reads; this file holds the view.

import {
  EDIT_TOOL_NAMES,
  WRITE_TOOL_NAMES,
  editFiles,
  editHunks,
  isWholeFileWrite,
  looksLikeEdit as looksLikeEditCall,
  shownLines,
  type DiffLine,
  type FileEditDiff,
  type ShownLine,
} from "@uikit/components/code-changes";
import { cn } from "./cn";

export type { DiffLine, FileEditDiff };

/**
 * Tool names that {@link editDiffHunks} recognises by static name (not by
 * inspecting argument content). Exported for the renderer-coverage gate.
 *
 * Content-detected tools (those whose apply_patch envelope is found by
 * scanning argument values) are NOT listed here — they have no stable
 * name-level declaration.
 */
export const DIFF_RENDERABLE_NAMES: ReadonlySet<string> = new Set([...WRITE_TOOL_NAMES, ...EDIT_TOOL_NAMES]);

/** Diff hunks for a file-editing tool call — one hunk per edit (MultiEdit
 *  yields several), Write renders as pure additions, codex apply_patch parses
 *  per file. Null when the call is not an edit or carries no usable text. */
export function editDiffHunks(name: string, args: Record<string, unknown>): DiffLine[][] | null {
  return editHunks(name, args);
}

/** File-addressable projection of the shared edit parser. Unknown paths stay absent. */
export function editDiffFiles(name: string, args: Record<string, unknown>): FileEditDiff[] {
  return editFiles(name, args);
}

/** Cheap classification: does this call look like a file edit? Used while
 *  rendering every row, including collapsed ones, so it must not diff
 *  anything — a substring scan, never a parse. */
export function looksLikeEdit(name: string, args: Record<string, unknown>): boolean {
  return looksLikeEditCall(name, args);
}

/** One shown line of a hunk, with its line in the new file when numbered. */
export type RenderedLine = ShownLine;

/** Choose which of a hunk's lines to show, centred on its changes: long
 *  unchanged runs fold into a count, notes are always kept, and line numbers
 *  are assigned over the whole hunk first so folding does not renumber it. */
export function renderedLines(lines: DiffLine[], numbered: boolean): RenderedLine[] {
  return shownLines(lines, numbered);
}

/** The +/− view: added lines on a green wash, removed on a red wash, context
 *  muted; a gutter numbers the file after the edit (deletions blank). Returns
 *  null for non-editing tools so callers fall back to the raw payload view. */
export function EditDiffSnippet({
  toolName,
  args,
  variant = "snippet",
}: {
  toolName: string;
  args: Record<string, unknown>;
  /** Continuous workspace reading uses the same diff without a transcript card or inner scroll. */
  variant?: "snippet" | "panel";
}) {
  const hunks = editDiffHunks(toolName, args);
  if (!hunks) return null;
  // A gutter may only claim file line numbers when the text IS the file. A
  // Write carries whole content, so counting from 1 is true. An Edit carries
  // an excerpt with no offset in its arguments — an edit at line 251 would be
  // labelled line 1 — and an apply_patch hunk starts wherever its `@@` says.
  // Neither gets numbers rather than wrong ones.
  const numbered = isWholeFileWrite(toolName);
  return (
    <div className={variant === "panel" ? "overflow-x-auto bg-panel" : "overflow-hidden rounded-control border border-line bg-surface/40"}>
      {hunks.map((lines, hunkIndex) => {
        const shown = renderedLines(lines, numbered);
        return (
          <pre
            key={hunkIndex}
            className={cn(
              variant === "panel" ? "font-mono text-ui leading-5" : "max-h-[280px] overflow-auto font-mono text-meta leading-[1.55]",
              hunkIndex > 0 && "border-t border-line",
            )}
          >
            {shown.map(({ line, num }, lineIndex) => {
              return (
                <div
                  key={lineIndex}
                  className={cn(
                    "flex min-w-max whitespace-pre pr-3",
                    line.kind === "add" && (variant === "panel" ? "bg-success/10" : "bg-chart-hermes/12"),
                    line.kind === "del" && "bg-destructive/8 text-destructive",
                    line.kind === "ctx" && "text-ink",
                    line.kind === "note" && "text-faint",
                  )}
                >
                  <span className="w-9 shrink-0 select-none pr-2 text-right tabular-nums text-faint">
                    {num ?? ""}
                  </span>
                  <span
                    className={cn(
                      "w-4 shrink-0 select-none font-semibold",
                      line.kind === "add" && (variant === "panel" ? "text-success-foreground" : "text-brand-deep"),
                      line.kind === "del" && "text-destructive",
                    )}
                  >
                    {line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}
                  </span>
                  <span>{line.text}</span>
                </div>
              );
            })}
          </pre>
        );
      })}
    </div>
  );
}

// Pairs a hunk's lines into side-by-side rows.
//
// The panel holds hunks: excerpts around each change whose lines are already
// marked add, del, ctx or note. A side-by-side view must show those pairings,
// not recompute them — a re-diff over the concatenated hunks is free to align
// text across hunk boundaries, so two independent changes a→b and b→c become
// "deleted a, inserted c" and the reader is shown a change that never
// happened. Pairing per hunk cannot do that: nothing here compares text.
//
// Notes ("… 12 more lines") are elision markers rather than file content, so
// they stay whole rather than being paired against a line of code.

import type { DiffLine } from "./edit-diff";

/** One row of the two-column view. */
export type SplitDiffRow =
  /** Left is the pre-edit line, right the post-edit one; either may be absent. */
  | {kind: "pair"; left: DiffLine | null; right: DiffLine | null}
  /** An elision marker, spanning both columns. */
  | {kind: "note"; text: string};

/**
 * Pair one hunk's lines into rows.
 *
 * Context appears on both sides. A run of deletions is paired index-wise with
 * the run of additions that follows it, and the shorter run is padded with
 * empty cells, which is the alignment the hunk already asserts.
 */
export function splitDiffRows(hunk: readonly DiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let index = 0;

  while (index < hunk.length) {
    const line = hunk[index]!;

    if (line.kind === "note") {
      rows.push({kind: "note", text: line.text});
      index += 1;
      continue;
    }

    if (line.kind === "ctx") {
      rows.push({kind: "pair", left: line, right: line});
      index += 1;
      continue;
    }

    const deletions: DiffLine[] = [];
    while (index < hunk.length && hunk[index]!.kind === "del") deletions.push(hunk[index++]!);
    const additions: DiffLine[] = [];
    while (index < hunk.length && hunk[index]!.kind === "add") additions.push(hunk[index++]!);

    const height = Math.max(deletions.length, additions.length);
    for (let row = 0; row < height; row += 1) {
      rows.push({kind: "pair", left: deletions[row] ?? null, right: additions[row] ?? null});
    }
  }

  return rows;
}

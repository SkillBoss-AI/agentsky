/**
 * The code changes of a conversation, derived from its file-editing tool calls alone: the hunks each
 * call made (an edit's old and new text, a write's whole content, an apply_patch envelope's files),
 * and the changed-files list with its +N −M. One answer for the web and the Mac: this file is copied
 * to the Mac by desktop/ui/scripts/sync-web-code-changes.js, so it imports nothing and never touches
 * a framework.
 *
 * Every walk is bounded: a 30 MB generated file or a thousand-hunk patch becomes a truncated diff
 * that says so with a `note` line, never a frozen view.
 */

/** One line of a hunk: added, deleted, unchanged context, or a `note` written about the diff (a truncation), never a line of the file. */
export type DiffLine = { kind: "add" | "del" | "ctx" | "note"; text: string };

/** The changes one call made to one path. */
export type FileEditDiff = { path: string; hunks: DiffLine[][] };

/** One recorded file-editing call: its id, its tool name and its arguments. */
export type CodeChangeCall = { callId: string; name: string; args: unknown };

/** Where one hunk of a changed file came from, and whether that call wrote the whole file. */
export type CodeChangeSource = { callId: string; wholeWrite: boolean };

/** A changed file: its hunks across every call that touched it, `sources[i]` naming hunk `i`'s call, and the lines added and removed. */
export type ChangedFile = { path: string; hunks: DiffLine[][]; sources: CodeChangeSource[]; added: number; removed: number };

/** A hunk line chosen for display, its index in the hunk and, when numbered, its line in the new file. */
export type ShownLine = { line: DiffLine; index: number; num: number | null };

/** Tool names that write a whole file. */
export const WRITE_TOOL_NAMES: ReadonlySet<string> = new Set(["write", "write_file", "writefile", "create_file", "save_file"]);

/** Tool names that replace text in a file (old and new strings, or a list of them). */
export const EDIT_TOOL_NAMES: ReadonlySet<string> = new Set(["edit", "multiedit", "str_replace", "replace"]);

const MAX_DIFF_CELLS = 200_000;
const MAX_DIFF_INPUT_CHARS = 120_000;
const MAX_DIFF_LINES = 2_000;
const MAX_HUNKS = 50;
const MAX_RENDERED_LINES = 200;
const CONTEXT_LINES = 3;
const ENVELOPE_PEEK_CHARS = 4_000;
const BEGIN_MARKER = "*** Begin Patch";
const END_MARKER = "*** End Patch";
const TRUNCATED = "… truncated for display";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** A tool name as the sets above spell it: lower case, spaces and dashes as underscores. */
export function toolKey(name: unknown): string {
  return String(name ?? "").toLowerCase().replace(/[\s-]+/g, "_");
}

/** Whether a tool writes a whole file, so its text is the file and may be numbered from line 1. */
export function isWholeFileWrite(name: unknown): boolean {
  return WRITE_TOOL_NAMES.has(toolKey(name));
}

function boundedLines(text: unknown): { lines: string[]; truncated: boolean } {
  if (typeof text !== "string" || text.length === 0) return { lines: [], truncated: false };
  const clipped = text.length > MAX_DIFF_INPUT_CHARS;
  const lines = (clipped ? text.slice(0, MAX_DIFF_INPUT_CHARS) : text).split("\n");
  return lines.length > MAX_DIFF_LINES ? { lines: lines.slice(0, MAX_DIFF_LINES), truncated: true } : { lines, truncated: clipped };
}

/**
 * The lines of one change, each marked `ctx`, `del` or `add`, by longest common subsequence; null when
 * the two texts are too large to compare honestly.
 */
export function lineDiff(before: readonly string[], after: readonly string[]): DiffLine[] | null {
  const n = before.length;
  const m = after.length;
  if (n * m > MAX_DIFF_CELLS) return null;
  const table = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) { out.push({ kind: "ctx", text: before[i]! }); i += 1; j += 1; }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) { out.push({ kind: "del", text: before[i]! }); i += 1; }
    else { out.push({ kind: "add", text: after[j]! }); j += 1; }
  }
  while (i < n) out.push({ kind: "del", text: before[i++]! });
  while (j < m) out.push({ kind: "add", text: after[j++]! });
  return out;
}

function hunkOf(oldText: unknown, newText: unknown): DiffLine[] | null {
  const before = boundedLines(oldText);
  const after = boundedLines(newText);
  if (before.lines.length === 0 && after.lines.length === 0) return null;
  const hunk = lineDiff(before.lines, after.lines);
  if (!hunk) return null;
  if (before.truncated || after.truncated) hunk.push({ kind: "note", text: TRUNCATED });
  return hunk;
}

function envelopeStart(value: unknown): number {
  return typeof value === "string" ? value.slice(0, ENVELOPE_PEEK_CHARS + BEGIN_MARKER.length).indexOf(BEGIN_MARKER) : -1;
}

function patchEnvelope(name: unknown, args: Record<string, unknown>): { text: string; truncated: boolean } | null {
  for (const candidate of [name, args.command, args.cmd, args.script, args.shell, args.input, args.patch, args.arguments, args.text]) {
    const start = envelopeStart(candidate);
    if (start < 0) continue;
    const text = candidate as string;
    const window = text.slice(start, start + MAX_DIFF_INPUT_CHARS);
    const end = window.indexOf(END_MARKER);
    return end >= 0 ? { text: window.slice(0, end + END_MARKER.length), truncated: false } : { text: window, truncated: text.length > start + MAX_DIFF_INPUT_CHARS };
  }
  return null;
}

/** An apply_patch envelope's files; each file's header and `@@` locators are context lines so the hunk reads on its own. */
function patchFiles(envelope: { text: string; truncated: boolean }): FileEditDiff[] {
  const raws = envelope.text.split("\n", MAX_DIFF_LINES + 1);
  let truncated = raws.length > MAX_DIFF_LINES || envelope.truncated;
  const files: FileEditDiff[] = [];
  let current: DiffLine[] | null = null;
  for (const raw of raws.slice(0, MAX_DIFF_LINES)) {
    const line = raw.replace(/\r$/, "");
    if (/^\*\*\* (Begin|End) Patch/.test(line)) continue;
    const header = /^\*\*\* (Add|Update|Delete) File: (.*)$/.exec(line);
    if (header) {
      if (files.length >= MAX_HUNKS) { truncated = true; break; }
      current = [{ kind: "ctx", text: line.replace(/^\*\*\* /, "") }];
      if (header[1] === "Delete") current.push({ kind: "note", text: "File deleted" });
      files.push({ path: header[2] ?? "", hunks: [current] });
      continue;
    }
    const moved = /^\*\*\* Move to: (.+)$/.exec(line);
    if (moved && files.length > 0) files[files.length - 1]!.path = moved[1]!;
    if (/^\*\*\*/.test(line)) { current?.push({ kind: "ctx", text: line.replace(/^\*\*\* /, "") }); continue; }
    if (!current) continue;
    if (line.startsWith("+")) current.push({ kind: "add", text: line.slice(1) });
    else if (line.startsWith("-")) current.push({ kind: "del", text: line.slice(1) });
    else current.push({ kind: "ctx", text: line.startsWith(" ") ? line.slice(1) : line });
  }
  const kept = files.filter((file) => file.path);
  if (kept.length > 0 && truncated) kept[kept.length - 1]!.hunks.push([{ kind: "note", text: TRUNCATED }]);
  return kept;
}

function textHunks(normalized: string, args: Record<string, unknown>): DiffLine[][] {
  if (WRITE_TOOL_NAMES.has(normalized)) {
    const hunk = hunkOf(undefined, args.content ?? args.text ?? args.contents);
    return hunk ? [hunk] : [];
  }
  const edits = Array.isArray(args.edits) ? args.edits : [];
  const hunks = edits.slice(0, MAX_HUNKS)
    .map((edit) => hunkOf(record(edit).old_string ?? record(edit).old_str, record(edit).new_string ?? record(edit).new_str))
    .filter((hunk): hunk is DiffLine[] => hunk !== null);
  if (edits.length > MAX_HUNKS) hunks.push([{ kind: "note", text: `… ${edits.length - MAX_HUNKS} more edits not shown` }]);
  if (hunks.length > 0) return hunks;
  const hunk = hunkOf(args.old_string ?? args.old_str, args.new_string ?? args.new_str);
  return hunk ? [hunk] : [];
}

/**
 * The files one tool call changed, each with its hunks: one hunk per edit, a whole-file write as pure
 * additions, an apply_patch envelope per file. Empty when the call is not an edit, names no path or
 * carries no usable text.
 */
export function editFiles(name: unknown, rawArgs: unknown): FileEditDiff[] {
  const args = record(rawArgs);
  const normalized = toolKey(name);
  if (!WRITE_TOOL_NAMES.has(normalized) && !EDIT_TOOL_NAMES.has(normalized)) {
    const envelope = patchEnvelope(name, args);
    return envelope ? patchFiles(envelope) : [];
  }
  const path = [args.file_path, args.path, args.filePath, args.file, args.filename].find((value): value is string => typeof value === "string" && value.length > 0);
  if (!path) return [];
  const hunks = textHunks(normalized, args);
  return hunks.length > 0 ? [{ path, hunks }] : [];
}

/**
 * The hunks one tool call made, whatever file they are in, as the transcript shows them under the call;
 * an apply_patch file whose hunk changes nothing is left out. Null when the call is not an edit.
 */
export function editHunks(name: unknown, rawArgs: unknown): DiffLine[][] | null {
  const args = record(rawArgs);
  const normalized = toolKey(name);
  const hunks = WRITE_TOOL_NAMES.has(normalized) || EDIT_TOOL_NAMES.has(normalized)
    ? textHunks(normalized, args)
    : editFiles(name, args).flatMap((file) => file.hunks).filter((hunk) => hunk.some((line) => line.kind !== "ctx"));
  return hunks.length > 0 ? hunks : null;
}

/** Whether a call looks like a file edit, without diffing anything: cheap enough for every row on every render. */
export function looksLikeEdit(name: unknown, rawArgs: unknown): boolean {
  const args = record(rawArgs);
  const normalized = toolKey(name);
  if (EDIT_TOOL_NAMES.has(normalized)) {
    return Array.isArray(args.edits) || ["old_string", "new_string", "old_str", "new_str"].some((key) => typeof args[key] === "string");
  }
  if (WRITE_TOOL_NAMES.has(normalized)) return ["content", "text", "contents"].some((key) => typeof args[key] === "string");
  return Object.values(args).some((value) => envelopeStart(value) >= 0) || envelopeStart(name) >= 0;
}

/**
 * Every file the given completed, successful calls changed, in the order first touched, with the hunks of
 * all its calls and its lines added and removed. Which calls count (finished, not failed) is the caller's.
 */
export function changedFiles(calls: readonly CodeChangeCall[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const call of calls) {
    const wholeWrite = isWholeFileWrite(call.name);
    for (const { path, hunks } of editFiles(call.name, call.args)) {
      const entry = files.get(path) ?? { path, hunks: [], sources: [], added: 0, removed: 0 };
      for (const hunk of hunks) {
        entry.hunks.push(hunk);
        entry.sources.push({ callId: call.callId, wholeWrite });
        for (const line of hunk) {
          if (line.kind === "add") entry.added += 1;
          else if (line.kind === "del") entry.removed += 1;
        }
      }
      files.set(path, entry);
    }
  }
  return [...files.values()];
}

/**
 * The lines of a hunk a reader is shown, each with its number in the new file when `numbered`: the
 * changes with three lines of context, long unchanged runs folded into a count, and a very long hunk
 * cut to its head and tail so both deletions and additions stay visible. Notes are always kept.
 */
export function shownLines(lines: readonly DiffLine[], numbered: boolean): ShownLine[] {
  let counter = 0;
  const rows: ShownLine[] = lines.map((line, index) => ({ line, index, num: numbered && line.kind !== "del" && line.kind !== "note" ? ++counter : null }));
  const changed = (line: DiffLine) => line.kind === "add" || line.kind === "del";
  const note = (text: string): ShownLine => ({ line: { kind: "note", text }, index: -1, num: null });
  const cap = (list: ShownLine[]): ShownLine[] => {
    if (list.length <= MAX_RENDERED_LINES) return list;
    const head = Math.floor(MAX_RENDERED_LINES / 2);
    return [...list.slice(0, head), note(`… ${list.length - MAX_RENDERED_LINES} more lines`), ...list.slice(list.length - (MAX_RENDERED_LINES - head))];
  };
  if (!rows.some((row) => changed(row.line))) return cap(rows);
  const keep = new Set<number>();
  rows.forEach((row, index) => {
    if (row.line.kind === "note") keep.add(index);
    if (!changed(row.line)) return;
    for (let at = Math.max(0, index - CONTEXT_LINES); at <= Math.min(rows.length - 1, index + CONTEXT_LINES); at += 1) keep.add(at);
  });
  const out: ShownLine[] = [];
  let skipped = 0;
  const flush = () => {
    if (skipped) out.push(note(`… ${skipped} unchanged lines`));
    skipped = 0;
  };
  rows.forEach((row, index) => {
    if (!keep.has(index)) { skipped += 1; return; }
    flush();
    out.push(row);
  });
  flush();
  return cap(out);
}

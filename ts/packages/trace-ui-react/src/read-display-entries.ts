export const READ_MAX_LINES = 400;

export const READ_PREVIEW_CHARS = 20_000;

export const READ_HEAD_CHARS = Math.round(READ_PREVIEW_CHARS * 0.6);

export const READ_TAIL_CHARS = READ_PREVIEW_CHARS - READ_HEAD_CHARS;

export type ReadDisplayEntry =
  | { kind: "line"; lineNum: number; content: string }
  | { kind: "elision"; note: string };

export function buildReadDisplayEntries(allLines: string[]): ReadDisplayEntry[] {
  const maxHeadLines = Math.round(READ_MAX_LINES * 0.6);
  const maxTailLines = READ_MAX_LINES - maxHeadLines;

  let headLineCount = 0;
  let headAccum = 0;
  while (
    headLineCount < allLines.length &&
    headLineCount < maxHeadLines &&
    headAccum + allLines[headLineCount].length + 1 <= READ_HEAD_CHARS
  ) {
    headAccum += allLines[headLineCount].length + 1;
    headLineCount++;
  }

  if (headLineCount === 0 && allLines.length > 0) {
    headLineCount = 1;
    headAccum = allLines[0].length + 1;
  }

  let tailLineCount = 0;
  let tailAccum = 0;
  while (
    tailLineCount < allLines.length - headLineCount &&
    tailLineCount < maxTailLines &&
    tailAccum + allLines[allLines.length - 1 - tailLineCount].length + 1 <= READ_TAIL_CHARS
  ) {
    tailAccum += allLines[allLines.length - 1 - tailLineCount].length + 1;
    tailLineCount++;
  }

  if (tailLineCount === 0 && allLines.length > headLineCount) {
    tailLineCount = 1;
    tailAccum = allLines[allLines.length - 1].length + 1;
  }

  const tailStartIdx = allLines.length - tailLineCount;
  const truncated = headLineCount + tailLineCount < allLines.length;

  const entries: ReadDisplayEntry[] = [];

  for (let i = 0; i < headLineCount; i++) {
    const raw = allLines[i];
    const content = raw.length > READ_HEAD_CHARS ? raw.slice(0, READ_HEAD_CHARS) + "…" : raw;
    entries.push({ kind: "line", lineNum: i + 1, content });
  }
  if (truncated) {
    const elidedLines = allLines.length - headLineCount - tailLineCount;
    const elidedChars =
      elidedLines > 0
        ? allLines.slice(headLineCount, tailStartIdx).reduce((s, l) => s + l.length + 1, 0)
        : 0;
    const note =
      elidedChars > 0 && elidedLines !== elidedChars
        ? `… [${elidedLines} lines / ${elidedChars} chars elided] …`
        : `… [${elidedLines} lines elided] …`;
    entries.push({ kind: "elision", note });
  }

  for (let i = tailStartIdx; i < allLines.length; i++) {
    const raw = allLines[i];
    const content =
      raw.length > READ_TAIL_CHARS ? "…" + raw.slice(raw.length - READ_TAIL_CHARS) : raw;
    entries.push({ kind: "line", lineNum: i + 1, content });
  }

  if (
    allLines.length === 1 &&
    allLines[0].length > READ_HEAD_CHARS &&
    entries.length === 1 &&
    entries[0].kind === "line"
  ) {
    const raw = allLines[0];
    entries.pop();
    if (raw.length > READ_HEAD_CHARS + READ_TAIL_CHARS) {
      entries.push({ kind: "line", lineNum: 1, content: raw.slice(0, READ_HEAD_CHARS) + "…" });
      const elidedChars = raw.length - READ_HEAD_CHARS - READ_TAIL_CHARS;
      entries.push({ kind: "elision", note: `… [${elidedChars} chars elided] …` });
      entries.push({
        kind: "line",
        lineNum: 1,
        content: "…" + raw.slice(raw.length - READ_TAIL_CHARS),
      });
    } else {
      entries.push({ kind: "line", lineNum: 1, content: raw.slice(0, READ_HEAD_CHARS) + "…" });
      entries.push({ kind: "line", lineNum: 1, content: "…" + raw.slice(READ_HEAD_CHARS) });
    }
  }
  return entries;
}

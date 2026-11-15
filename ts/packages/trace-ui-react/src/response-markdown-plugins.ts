// Markdown preprocessing and plugin configuration for ResponseMarkdown.
//
// Ported from the asteroids chat renderer (ts/apps/asteroids/src/lib/chat/
// markdown-plugins.ts). Asteroids-specific utilities (asset URI resolution,
// ChatMedia) are intentionally omitted; the rest of the stack is identical so
// transcript responses render with the same fidelity as chat messages.

import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";

/** Sentence punctuation that GFM's literal-URL autolinking swallows because
 *  it is not ASCII and therefore not a word boundary to the algorithm. */
const CJK_SENTENCE_PUNCTUATION = /[，。；：！？、）】》"']/u;

type MarkdownNode = {
  type?: string;
  url?: string;
  value?: string;
  children?: MarkdownNode[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
};

/**
 * Keeps full-width sentence punctuation out of literal URL autolinks.
 *
 * GFM turns a bare `https://…` into a link and stops at a word boundary. A
 * full-width comma (U+FF0C) is not one, so a bare URL followed by that
 * character keeps consuming — the punctuation and the rest of the sentence end
 * up inside the href.
 */
export function remarkTrimCjkAutolinks() {
  return (tree: MarkdownNode, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : "";
    const visit = (parent: MarkdownNode) => {
      if (!parent.children) return;
      for (let index = 0; index < parent.children.length; index += 1) {
        const node = parent.children[index];
        if (!node) continue;
        if (node.type === "link" && typeof node.url === "string") {
          const punctuation = node.url.search(CJK_SENTENCE_PUNCTUATION);
          const start = node.position?.start?.offset;
          const end = node.position?.end?.offset;
          const authored =
            typeof start === "number" && typeof end === "number"
              ? source.slice(start, end)
              : "";
          const isLiteral = authored === node.url || authored === `<${node.url}>`;
          if (punctuation > 0 && isLiteral) {
            const suffix = node.url.slice(punctuation);
            node.url = node.url.slice(0, punctuation);
            node.children = [{ type: "text", value: node.url }];
            parent.children.splice(index + 1, 0, { type: "text", value: suffix });
            index += 1;
          }
        }
        visit(node);
      }
    };
    visit(tree);
  };
}

/** A unified-diff hunk header, capturing line counts. */
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function hunkLineBudget(header: string): { old: number; new: number } | null {
  const match = HUNK_HEADER.exec(header);
  if (!match) return null;
  const oldCount = match[2] === undefined ? 1 : Number(match[2]);
  const newCount = match[4] === undefined ? 1 : Number(match[4]);
  if (!Number.isFinite(oldCount) || !Number.isFinite(newCount)) return null;
  return { old: oldCount, new: newCount };
}

function isNoNewlineMarker(line: string): boolean {
  const normalised = line.endsWith("\r") ? line.slice(0, -1) : line;
  return normalised === "\\ No newline at end of file";
}

function takeHunk(
  lines: string[],
  from: number,
): { body: string[]; next: number } | null {
  const budget = hunkLineBudget(lines[from] ?? "");
  if (!budget) return null;
  const body: string[] = [lines[from] ?? ""];
  let index = from + 1;
  let oldLeft = budget.old;
  let newLeft = budget.new;

  while (index < lines.length && (oldLeft > 0 || newLeft > 0)) {
    const line = lines[index] ?? "";
    if (line === "" || line.startsWith(" ")) {
      if (oldLeft === 0 || newLeft === 0) break;
      oldLeft -= 1;
      newLeft -= 1;
    } else if (line.startsWith("+")) {
      if (newLeft === 0) break;
      newLeft -= 1;
    } else if (line.startsWith("-")) {
      if (oldLeft === 0) break;
      oldLeft -= 1;
    } else if (isNoNewlineMarker(line)) {
      // meta record, no budget consumed
    } else {
      break;
    }
    body.push(line);
    index += 1;
  }

  if (oldLeft > 0 || newLeft > 0) return null;

  while (index < lines.length && isNoNewlineMarker(lines[index] ?? "")) {
    body.push(lines[index] ?? "");
    index += 1;
  }

  return { body, next: index };
}

function safeFenceOpen(lines: string[]): string {
  let maxLen = 2;
  for (const line of lines) {
    const m = line.match(/^ {0,3}(`{3,})[ \t]*\r?$/);
    if (m) maxLen = Math.max(maxLen, m[1]!.length);
  }
  return "`".repeat(maxLen + 1);
}

/**
 * Wraps bare unified-diff hunks in fenced ```diff blocks so the syntax
 * highlighter can colour them. Leaves properly fenced content alone.
 *
 * This is the mechanism that lets agents emit raw `@@` hunks in prose and
 * have them rendered as diffs without the author needing to fence them.
 */
export function fenceUnfencedDiffHunks(text: string): string {
  if (!HUNK_HEADER.test(text) && !text.includes("\n@@ ")) return text;

  const lines = text.split("\n");
  const out: string[] = [];
  let insideFence = false;
  let fenceChar = "";
  let fenceMinLen = 0;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const analysisLine = line.endsWith("\r") ? line.slice(0, -1) : line;
    const fenceMatch = analysisLine.match(/^( {0,3})(`{3,}|~{3,})([ \t]*)(.*)$/);
    if (fenceMatch) {
      const delim = fenceMatch[2] ?? "";
      const trailingText = fenceMatch[4] ?? "";
      if (!insideFence) {
        if (delim[0] === "`" && trailingText.includes("`")) {
          out.push(line);
          index += 1;
          continue;
        }
        insideFence = true;
        fenceChar = delim[0] ?? "";
        fenceMinLen = delim.length;
      } else if (
        delim[0] === fenceChar &&
        delim.length >= fenceMinLen &&
        trailingText === ""
      ) {
        insideFence = false;
        fenceChar = "";
        fenceMinLen = 0;
      }
      out.push(line);
      index += 1;
      continue;
    }
    if (insideFence) {
      out.push(line);
      index += 1;
      continue;
    }

    const first = takeHunk(lines, index);
    if (!first) {
      out.push(line);
      index += 1;
      continue;
    }

    const hunk = [...first.body];
    index = first.next;
    for (;;) {
      const next = takeHunk(lines, index);
      if (!next) break;
      hunk.push(...next.body);
      index = next.next;
    }

    const openFence = safeFenceOpen(hunk);
    out.push(openFence + "diff", ...hunk, openFence);
  }

  return out.join("\n");
}

/** A fence line: 0–3 leading spaces, a delimiter run, then an info string. */
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;

function closingBacktickRun(text: string, from: number, length: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    let run = 0;
    while (text[index + run] === "`") run += 1;
    if (run === length) return index;
    index += run;
  }
  return -1;
}

function isOwnLine(segment: string, open: number, close: number): boolean {
  const lineStart = segment.lastIndexOf("\n", open) + 1;
  const before = segment.slice(lineStart, open);
  const lineEnd = segment.indexOf("\n", close);
  const after = segment.slice(close, lineEnd === -1 ? segment.length : lineEnd);
  return before.trim() === "" && after.trim() === "";
}

function rewriteDelimiters(segment: string): string {
  let out = "";
  let index = 0;
  while (index < segment.length) {
    const char = segment[index];
    if (char === "`") {
      let run = 0;
      while (segment[index + run] === "`") run += 1;
      const close = closingBacktickRun(segment, index + run, run);
      if (close === -1) {
        out += segment.slice(index, index + run);
        index += run;
        continue;
      }
      out += segment.slice(index, close + run);
      index = close + run;
      continue;
    }
    if (char !== "\\") {
      out += char;
      index += 1;
      continue;
    }
    const opener = segment[index + 1];
    const terminator = opener === "(" ? "\\)" : opener === "[" ? "\\]" : "";
    if (!terminator) {
      out += segment.slice(index, index + 2);
      index += 2;
      continue;
    }
    const close = segment.indexOf(terminator, index + 2);
    const body = close === -1 ? "" : segment.slice(index + 2, close);
    if (close === -1 || body.includes("$") || body.includes("`") || body.includes("\n\n")) {
      out += segment.slice(index, index + 2);
      index += 2;
      continue;
    }
    const content = body.trim();
    if (opener === "(") {
      out += `$${content}$`;
    } else if (isOwnLine(segment, index, close + 2)) {
      out += `$$\n${content}\n$$`;
    } else {
      out += `$$${content}$$`;
    }
    index = close + 2;
  }
  return out;
}

/**
 * Rewrites `\( … \)` and `\[ … \]` LaTeX delimiters into the `$`/`$$`
 * forms remark-math understands.
 */
export function normalizeLatexDelimiters(text: string): string {
  if (!text.includes("\\(") && !text.includes("\\[")) return text;

  const lines = text.split("\n");
  const out: string[] = [];
  let buffer: string[] = [];
  let fenceChar = "";
  let fenceMinLen = 0;

  const flush = () => {
    if (buffer.length === 0) return;
    out.push(rewriteDelimiters(buffer.join("\n")));
    buffer = [];
  };

  for (const line of lines) {
    const analysis = line.endsWith("\r") ? line.slice(0, -1) : line;
    const fence = FENCE_LINE.exec(analysis);
    if (fence) {
      const delimiter = fence[1] ?? "";
      const info = fence[2] ?? "";
      if (fenceChar === "") {
        if (!(delimiter[0] === "`" && info.includes("`"))) {
          flush();
          fenceChar = delimiter[0] ?? "";
          fenceMinLen = delimiter.length;
          out.push(line);
          continue;
        }
      } else if (delimiter[0] === fenceChar && delimiter.length >= fenceMinLen && info === "") {
        fenceChar = "";
        fenceMinLen = 0;
        out.push(line);
        continue;
      }
    }
    if (fenceChar === "") buffer.push(line);
    else out.push(line);
  }
  flush();
  return out.join("\n");
}

type MathNode = MarkdownNode & { value?: string };

/**
 * Undoes single-`$` inline math that is really prose about money.
 *
 * The rule is pandoc's: math may not begin or end with whitespace, and its
 * closing `$` may not be glued to a digit.
 */
export function remarkGuardInlineMath() {
  return (tree: MarkdownNode, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : "";
    const visit = (parent: MarkdownNode) => {
      if (!parent.children) return;
      for (let index = 0; index < parent.children.length; index += 1) {
        const node = parent.children[index] as MathNode;
        if (!node) continue;
        if (node.type === "inlineMath" && typeof node.value === "string") {
          const start = node.position?.start?.offset;
          const end = node.position?.end?.offset;
          const authored =
            typeof start === "number" && typeof end === "number" ? source.slice(start, end) : "";
          if (authored.startsWith("$$")) continue;
          const next = typeof end === "number" ? source[end] : undefined;
          const padded = node.value !== node.value.trim();
          const gluedToDigit = next !== undefined && /\d/.test(next);
          if (padded || gluedToDigit) {
            parent.children[index] = { type: "text", value: authored || `$${node.value}$` };
          }
          continue;
        }
        visit(node);
      }
    };
    visit(tree);
  };
}

/**
 * Source-level rewrites applied before react-markdown parses: closes
 * unfenced diff hunks into ```diff blocks and normalizes LaTeX delimiters.
 */
export function preprocessResponseMarkdown(text: string): string {
  return fixCjkEmphasis(normalizeLatexDelimiters(fenceUnfencedDiffHunks(text)));
}

const CJK_CLOSING = /\*\*([^*\n]*?[^\s*])([：:，,。；;！!？?、）)」』”’》〉】])\*\*(?=[^\s*\p{P}])/gu;
const CJK_OPENING = /(?<=[^\s*\p{P}])\*\*([（(「『“‘《〈【])([^*\n]*?[^\s*])\*\*/gu;

/**
 * Emphasis that ends or starts on full-width punctuation next to a CJK letter ("**推荐人：**是一个人") is not emphasis
 * under CommonMark's flanking rules, so its asterisks would show. The punctuation moves outside the markers; code
 * spans and fences are left alone.
 */
export function fixCjkEmphasis(text: string): string {
  if (!text.includes("**")) return text;
  return text.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, index) => (index % 2 ? part : part.replace(CJK_CLOSING, "**$1**$2").replace(CJK_OPENING, "$1**$2**"))).join("");
}

/**
 * The remark plugins for response rendering. `singleTilde: false` keeps GFM
 * strict about strikethrough to avoid swallowing approximation markers.
 */
export const RESPONSE_REMARK_PLUGINS = [
  [remarkGfm, { singleTilde: false }],
  remarkMath,
  remarkTrimCjkAutolinks,
  remarkGuardInlineMath,
] as const;

/**
 * The rehype plugins for response rendering: KaTeX math and syntax highlight.
 */
export const RESPONSE_REHYPE_PLUGINS = [
  [rehypeKatex, { throwOnError: false, output: "mathml" }],
  rehypeHighlight,
] as const;

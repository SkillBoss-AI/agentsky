import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { advanceDocFence, splitFrontmatter, TRAILING_TODO_ID, type DocFence } from "./doc-todo-text";

/** One checklist item as a document has it, in Markdown or on a page. */

export type MarkdownTodo = {
  /** `id:<hidden id>`, or `h:<text hash>:<n>` for the n-th item with that text and no id. */
  key: string;
  line: number;
  position: number;
  text: string;
  done: boolean;
  assignee: string | null;
  /** YYYY-MM-DD. */
  due: string | null;
};

type Located = MarkdownTodo & { index: number; box: number };

const ITEM = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\](?:[ \t]+(.*))?$/;
const ASSIGNEE = /(?:^|[\s(（，,])@([\p{L}\p{N}][\p{L}\p{N}_.-]*)/u;
const DUE = /(?:^|\s)(?:📅\s*|due:\s*)?(\d{4}-\d{2}-\d{2})(?![\d-])/;
export const MAX_TODO_TEXT = 2000;

/** Handles that mean "whoever owns this document": a to-do the owner wrote for themself
 *  (`@me`, or `@我` as meeting notes write it) is theirs, not someone named "me". */
export const SELF_ASSIGNEES: ReadonlySet<string> = new Set(["me", "我", "自己", "myself"]);

/** Whether a to-do belongs to the caller: assigned to one of their handles, to the document's
 *  owner by a self handle when they own it, or unassigned in a document they own. */
export function todoIsMine(assignee: string | null, handles: readonly string[], ownsDocument: boolean): boolean {
  if (!assignee) return ownsDocument;
  if (SELF_ASSIGNEES.has(assignee)) return ownsDocument;
  return handles.includes(assignee);
}

function validDate(value: string): string | null {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day ? value : null;
}

/** Who and when an item's words name: `@who` and a date, the same in every format. */
export function todoFacts(text: string): { assignee: string | null; due: string | null } {
  const due = DUE.exec(text)?.[1];
  return { assignee: ASSIGNEE.exec(text)?.[1]?.replace(/[.-]+$/, "").toLowerCase() ?? null, due: due ? validDate(due) : null };
}

function located(markdown: string): Located[] {
  const { frontmatter } = splitFrontmatter(markdown);
  const skip = frontmatter ? frontmatter.split("\n").length - (frontmatter.endsWith("\n") ? 1 : 0) : 0;
  const lines = markdown.split("\n");
  const seen = new Map<string, number>();
  const items: Located[] = [];
  let fence: DocFence | null = null;
  lines.forEach((raw, index) => {
    if (index < skip) return;
    const line = raw.replace(/\r$/, "");
    const inFence = fence !== null;
    fence = advanceDocFence(line, fence);
    if (inFence || fence) return;
    const match = ITEM.exec(line);
    if (!match) return;
    const body = match[3] ?? "";
    const id = TRAILING_TODO_ID.exec(body)?.[1] ?? null;
    const text = body.replace(TRAILING_TODO_ID, "").trim().slice(0, MAX_TODO_TEXT);
    if (!text) return;
    let key: string;
    if (id) key = `id:${id}`;
    else {
      const hash = createHash("sha256").update(text.toLowerCase().replace(/\s+/g, " ")).digest("hex").slice(0, 16);
      const n = seen.get(hash) ?? 0;
      seen.set(hash, n + 1);
      key = `h:${hash}:${n}`;
    }
    items.push({
      key, line: index + 1, position: items.length, text, done: match[2] !== " ",
      ...todoFacts(text),
      index, box: match[1]!.length + 1,
    });
  });
  return items;
}

/** Every checklist item of a Markdown document, outside code fences and frontmatter, in order. */
export function parseMarkdownTodos(markdown: string): MarkdownTodo[] {
  return located(markdown).map(({ index: _index, box: _box, ...item }) => item);
}

/**
 * The document with the item `key` names ticked or unticked, changing only
 * that item's checkbox; null when no item has that key.
 */
export function setMarkdownTodoDone(markdown: string, key: string, done: boolean): string | null {
  const item = located(markdown).find(candidate => candidate.key === key);
  if (!item) return null;
  const lines = markdown.split("\n");
  const line = lines[item.index]!;
  lines[item.index] = `${line.slice(0, item.box)}${done ? "x" : " "}${line.slice(item.box + 1)}`;
  return lines.join("\n");
}

type HtmlNode = DefaultTreeAdapterMap["node"];
type HtmlElement = DefaultTreeAdapterMap["element"];
type HtmlParent = DefaultTreeAdapterMap["parentNode"];

const TODO_ID = /^[A-Za-z0-9_-]{4,40}$/;
const NOT_WORDS = new Set(["script", "style", "template", "ul", "ol", "input", "select", "textarea"]);
const isElement = (node: HtmlNode): node is HtmlElement => "tagName" in node;
const attribute = (element: HtmlElement, name: string) => element.attrs.find(attr => attr.name === name)?.value;

function wordsIn(node: HtmlNode): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterMap["textNode"]).value;
  if (isElement(node) && NOT_WORDS.has(node.tagName)) return "";
  return "childNodes" in node ? node.childNodes.map(wordsIn).join("") : "";
}

function htmlCheckboxes(html: string): Array<{ box: HtmlElement; holder: HtmlParent | null }> {
  const found: Array<{ box: HtmlElement; holder: HtmlParent | null }> = [];
  const walk = (node: HtmlNode, ancestors: HtmlElement[]) => {
    if (isElement(node) && node.tagName === "input" && attribute(node, "type")?.toLowerCase() === "checkbox" && TODO_ID.test(attribute(node, "data-todo-id") ?? "")) {
      const holder = [...ancestors].reverse().find(element => element.tagName === "label" || element.tagName === "li") ?? ancestors[ancestors.length - 1] ?? null;
      found.push({ box: node, holder });
    }
    if (isElement(node) && (node.tagName === "script" || node.tagName === "style" || node.tagName === "template")) return;
    if ("childNodes" in node) for (const child of node.childNodes) walk(child, isElement(node) ? [...ancestors, node] : ancestors);
  };
  walk(parse(html, { sourceCodeLocationInfo: true }), []);
  return found;
}

/**
 * Every to-do on a page: an `<input type="checkbox" data-todo-id>`, with the
 * words of its `<label>` or `<li>` as its text. Any other checkbox belongs to a
 * form and is not a to-do. Same facts as a Markdown item, keyed by its id.
 */
export function parseHtmlTodos(html: string): MarkdownTodo[] {
  const seen = new Set<string>();
  const items: MarkdownTodo[] = [];
  for (const { box, holder } of htmlCheckboxes(html)) {
    const key = `id:${attribute(box, "data-todo-id")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const text = (holder ? wordsIn(holder) : "").replace(/\s+/g, " ").trim().slice(0, MAX_TODO_TEXT);
    if (!text) continue;
    items.push({ key, line: box.sourceCodeLocation?.startLine ?? 1, position: items.length, text, done: attribute(box, "checked") !== undefined, ...todoFacts(text) });
  }
  return items;
}

/** The page with the to-do `key` names ticked or unticked, changing only that checkbox; null when it has no such to-do. */
export function setHtmlTodoDone(html: string, key: string, done: boolean): string | null {
  const found = htmlCheckboxes(html).find(({ box }) => `id:${attribute(box, "data-todo-id")}` === key);
  const location = found?.box.sourceCodeLocation;
  if (!found || !location) return null;
  const checked = location.attrs?.checked;
  if (done === !!checked && (done || attribute(found.box, "checked") === undefined)) return html;
  if (!done && checked) {
    let start = checked.startOffset;
    while (start > 0 && /\s/.test(html[start - 1]!)) start -= 1;
    return html.slice(0, start) + html.slice(checked.endOffset);
  }
  const close = html.slice(location.startOffset, location.endOffset).search(/\s*\/?>$/);
  const at = location.startOffset + close;
  return `${html.slice(0, at)} checked${html.slice(at)}`;
}

const MARKDOWN_NAME = /\.(?:md|markdown)$/i;
const MARKDOWN_TYPE = /^text\/(?:x-)?markdown\b/i;
const HTML_NAME = /\.html?$/i;
const HTML_TYPE = /^text\/html\b/i;

/** Which parser reads a document, from its name or type; null when it holds no to-dos. */
export function todoFormatOf(name: string, mediaType = ""): "markdown" | "html" | null {
  if (MARKDOWN_NAME.test(name) || MARKDOWN_TYPE.test(mediaType)) return "markdown";
  return HTML_NAME.test(name) || HTML_TYPE.test(mediaType) ? "html" : null;
}

/** The to-dos of one document, whichever format it is in. */
export function parseDocTodos(text: string, format: "markdown" | "html"): MarkdownTodo[] {
  return format === "html" ? parseHtmlTodos(text) : parseMarkdownTodos(text);
}

/** The document with one to-do changed, whichever format it is in; null when it has no such to-do. */
export function setDocTodoDoneIn(text: string, format: "markdown" | "html", key: string, done: boolean): string | null {
  return format === "html" ? setHtmlTodoDone(text, key, done) : setMarkdownTodoDone(text, key, done);
}

/** A checklist item's stable id at the end of a Markdown line, with the whitespace before it. */
export const TRAILING_TODO_ID = /[ \t]*<!--\s*todo:([A-Za-z0-9_-]{4,40})\s*-->[ \t]*$/;

/** The frontmatter block at the start of a document, and what follows it. */
export function splitFrontmatter(body: string): { frontmatter: string; content: string } {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/.exec(body);
  if (!m) return { frontmatter: "", content: body };
  return { frontmatter: m[0], content: body.slice(m[0].length) };
}

export type DocFence = { marker: string; length: number };
/** CommonMark closing fences match the opening kind and are at least as long. */
export function advanceDocFence(line: string, current: DocFence | null): DocFence | null {
  const match = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return current;
  const run = match[1]!;
  if (current) return run[0] === current.marker && run.length >= current.length && !match[2]!.trim() ? null : current;
  if (run[0] === "`" && match[2]!.includes("`")) return null;
  return { marker: run[0]!, length: run.length };
}

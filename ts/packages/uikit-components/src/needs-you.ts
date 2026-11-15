/** A reply that hands something to the person opens with `Needs you:` or `需要你：`. */
const OPENING = /^\s*[*_]*(needs you|需要你)[*_]*\s*[:：][*_]*[ \t]*/i;

/** What a reply's opening line asks of the person, shown as a card. */
export type NeedsYouMessage = { label: string; body: string };

/**
 * Reads the opening line agents already use to flag a reply, so the conversation can draw it
 * as a card instead of a sentence. `label` keeps the agent's own words and language; `body`
 * is the ask and everything after it, still Markdown. Any other reply returns null, including
 * `Nothing needs you` and `不需要你`.
 */
export function needsYouMessage(text: string | null | undefined): NeedsYouMessage | null {
  const opening = OPENING.exec(text ?? "");
  if (!opening) return null;
  const rest = (text ?? "").slice(opening[0].length);
  const end = rest.indexOf("\n");
  const ask = (end < 0 ? rest : rest.slice(0, end)).replace(/[*_]+$/, "").trim();
  const details = end < 0 ? "" : rest.slice(end + 1).trim();
  return { label: opening[1], body: [ask, details].filter(Boolean).join("\n\n") };
}

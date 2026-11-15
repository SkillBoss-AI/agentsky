const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Whether a query is long enough to search message history: three characters, or two when it holds Chinese, Japanese
 * or Korean text, where two characters are often a whole word (the Chinese words for "deploy" or "pricing"). The same rule as the web's
 * `historyQueryLongEnough` (ts/apps/agent-use/src/lib/thread-search.ts), which the server enforces.
 */
export function historyQueryLongEnough(query) {
  const needle = String(query ?? "").trim();
  return needle.length >= 3 || (needle.length === 2 && CJK.test(needle));
}

/** The text a chat's title is matched by: an "exact phrase" names it by the words between its quotes. */
export function titleNeedle(query) {
  const needle = String(query ?? "").trim();
  return /^".+"$/.test(needle) ? needle.slice(1, -1) : needle;
}

/**
 * Reads every page of a history search, newest thread first, as the web's palette does: until the server says every
 * conversation was read, with no page or hit cap that would leave the rest of the person's chats unsearched. Each page
 * that adds hits is reported through `onHits`; a page that answers its own cursor again is refused instead of looping.
 *
 * @param read `({ cursor }) => Promise<{ results, nextCursor }>`, one server page.
 * @param isCurrent false once the search was replaced, which stops reading.
 * @returns Every hit, or null when the search was replaced.
 */
export async function readHistory(read, { onHits = () => {}, isCurrent = () => true } = {}) {
  const hits = [];
  let cursor = null;
  for (;;) {
    const page = await read({ cursor });
    if (!isCurrent()) return null;
    if (page.results?.length) {
      hits.push(...page.results);
      onHits([...hits]);
    }
    if (!page.nextCursor) return hits;
    if (page.nextCursor === cursor) throw new Error("search_stalled");
    cursor = page.nextCursor;
  }
}

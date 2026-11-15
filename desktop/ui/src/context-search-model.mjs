/** Reads past empty scan pages until a result or the end, stopping when the search is replaced. */
export async function readContextBatch(read, { cursor = null, isCurrent = () => true, onPage = () => {} } = {}) {
  const pages = [];
  const seen = new Set();
  while (isCurrent()) {
    if (seen.has(cursor)) throw new Error("search_stalled");
    seen.add(cursor);
    const page = await read({ cursor });
    if (!isCurrent()) return null;
    pages.push(page);
    onPage(page);
    if (page.hits?.length || !page.hasMore || !page.nextCursor) return pages;
    cursor = page.nextCursor;
  }
  return null;
}

// rowId is the event's byte offset plus one. Older pages are needed when
// a single turn produces more output than the app's latest history page.
export async function readNewEvents(open, after) {
  const pages = [];
  let before = null;
  do {
    const { events, earlier } = await open(before);
    pages.unshift(events.filter((event) => event.rowId > after));
    if (events.some((event) => event.rowId <= after)) break;
    before = earlier;
  } while (before !== null);
  return pages.flat();
}

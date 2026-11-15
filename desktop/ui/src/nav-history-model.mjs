const LIMIT = 100;

/** Where the person is: a page with its payload, or else the selected chat (null for New chat). */
export function locationOf(page, selected) {
  return { page: page ? { id: page.id, payload: page.payload ?? null } : null, selected: selected ?? null };
}

function payloadKey(payload) {
  try { return JSON.stringify(payload ?? null); } catch { return String(payload); }
}

function same(a, b) {
  if (a.page || b.page) return a.page?.id === b.page?.id && payloadKey(a.page?.payload) === payloadKey(b.page?.payload);
  return a.selected === b.selected;
}

/** A history holding one location. */
export function startHistory(location) {
  return { entries: [location], at: 0 };
}

/** The history after arriving at `location`: unchanged if already there, otherwise it replaces anything ahead, as a browser does. */
export function visit(history, location) {
  if (same(history.entries[history.at], location)) return history;
  const entries = [...history.entries.slice(0, history.at + 1), location].slice(-LIMIT);
  return { entries, at: entries.length - 1 };
}

/** One step back (`by` -1) or forward (1): the new history and where it lands, or null at either end. */
export function step(history, by) {
  const at = history.at + by;
  if (at < 0 || at >= history.entries.length) return null;
  return { history: { ...history, at }, location: history.entries[at] };
}

/** The newest earlier location outside a page, for a hub's Back row, which leaves the hub rather than stepping through its sections; null when there is none. */
export function leave(history, pageId) {
  for (let at = history.at - 1; at >= 0; at -= 1) {
    if (history.entries[at].page?.id !== pageId) return { history: { ...history, at }, location: history.entries[at] };
  }
  return null;
}

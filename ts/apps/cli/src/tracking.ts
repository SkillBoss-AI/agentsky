import { api } from "./api.js";

type Board = { id: string; scope: string; status: string; visibility?: string; counts: { open: number; needs_you: number; stuck: number; closed: number } };
type Item = { id: string; title: string; stage: string; evidence: string; needs_you: boolean; stuck: boolean };

/** What `sky tracking set` takes. */
export type ItemOptions = { title?: string; stage?: string; lane?: string; now?: string; gap?: string; owner?: string; ask?: string; needsYou?: boolean; stuck?: boolean; link?: string[] };

const seg = encodeURIComponent;

/** Starts a board, or answers the one this scope already has. */
export function startTracking(scope: string | undefined, visibility?: "personal" | "team"): Promise<{ board: Board }> {
  return api("POST", "/sky/tracking", { ...(scope ? { scope } : {}), ...(visibility ? { visibility } : {}) });
}

/** Opens the person's own board, or the workspace's team board, making it on first use. */
export function openDefaultBoard(visibility: "personal" | "team"): Promise<{ board: Board }> {
  return api("POST", "/sky/tracking/default", { visibility });
}

/** Puts a session on this computer on the person's own board. */
export function reportTracking(sourceId: string, title: string, opts: { now?: string; link?: string[] }): Promise<{ reported: boolean; item_id: string }> {
  return api("POST", "/sky/tracking/report", { source_id: sourceId, title, ...(opts.now ? { now: opts.now } : {}), ...(opts.link ? { links: links(opts.link) } : {}) });
}

/** Every board, and the method writers follow. */
export function listTracking(): Promise<{ boards: Board[]; method: string }> {
  return api("GET", "/sky/tracking");
}

/** One board with its items. */
export function readTracking(board: string): Promise<{ board: Board; items: Item[] }> {
  return api("GET", `/sky/tracking/${seg(board)}`);
}

function links(pairs: string[]): { label: string; url: string }[] {
  return pairs.map((pair) => {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`--link takes label=url, not ${pair}`);
    return { label: pair.slice(0, at), url: pair.slice(at + 1) };
  });
}

/** States one item. Options left out stay as they are on the board. */
export function setTrackingItem(board: string, item: string, opts: ItemOptions): Promise<{ item: Item }> {
  const { needsYou, link, ...fields } = opts;
  return api("PUT", `/sky/tracking/${seg(board)}/items/${seg(item)}`, { ...fields, ...(needsYou === undefined ? {} : { needs_you: needsYou }), ...(link ? { links: links(link) } : {}) });
}

/** Takes an item off the board. */
export function removeTrackingItem(board: string, item: string): Promise<void> {
  return api("DELETE", `/sky/tracking/${seg(board)}/items/${seg(item)}`);
}

/** Stops checking a board. */
export function stopTracking(board: string): Promise<{ board: Board }> {
  return api("DELETE", `/sky/tracking/${seg(board)}`);
}

/** One line per board. */
export function renderBoard(board: Board): string {
  const { open, needs_you: needsYou, stuck, closed } = board.counts;
  return `${board.id}  ${board.status}  ${board.visibility ?? "personal"}  ${board.scope}  (${open} open, ${needsYou} need you, ${stuck} stuck, ${closed} closed)`;
}

/** One line per item. */
export function renderItem(item: Item): string {
  return [item.id, item.stage, item.evidence, item.title, item.needs_you ? "needs you" : "", item.stuck ? "stuck" : ""].filter(Boolean).join("  ");
}

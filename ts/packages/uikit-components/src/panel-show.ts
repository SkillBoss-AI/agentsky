/** Below this window width the panel would cover the chat, so a request to show something is left alone. */
export const SHOW_MIN_WIDTH = 1280;

/** A request to show something, as the stream carries it. Which view each kind opens is the display map's `SHOW_VIEWS`. */
export type ShowEvent = { id?: string; resource?: { kind?: string; id?: string; version?: number; url?: string; automatic?: boolean } };

export function showFits(width: number): boolean {
  return width >= SHOW_MIN_WIDTH;
}

/** True the first time an event id is seen, so a stream that reconnects cannot open a panel twice. */
export function firstShow(): (id: string | undefined) => boolean {
  const seen = new Set<string>();
  return (id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  };
}

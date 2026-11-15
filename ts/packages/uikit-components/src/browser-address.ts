/**
 * What the browser's address bar does with what was typed, and the pages it remembers. The web and the Mac both use
 * it. No imports: desktop/ui/scripts/sync-web-browser-address.js copies this file to the Mac.
 *
 * A loopback address with a port (`localhost:5173`, `:5173`, `5173`) is a page the session serves, never a site: on
 * either client it opens in the session's browser. A loopback address without a usable port is nothing (the bar says
 * how to name a session page). An http(s) URL or a bare domain is a site; anything else is a search.
 */

const PORT_MIN = 1024;
const PORT_MAX = 65535;
const PATH_MAX = 2048;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const RECENT_KEY = "panel-new-tab-recent";
const RECENT_LIMIT = 8;

/** A page served from the session's sandbox: the port it listens on and the path within it. */
export type PortTarget = { port: number; path: string };

/** What a typed or clicked address names. */
export type BrowserAddress =
  | ({ kind: "port" } & PortTarget)
  /** A path on whichever port the tab is already showing. */
  | { kind: "path"; path: string }
  /** A site outside the sandbox. */
  | { kind: "external"; url: string }
  | { kind: "invalid" };

/** Where an address-bar entry goes: a page the session serves, a site, or a search. */
export type AddressTarget =
  | ({ kind: "session"; url: string; title: string } & PortTarget)
  | { kind: "page"; url: string; title: string }
  | { kind: "search"; url: string; title: string };

/** A remembered page: where it was, what to call it, and when it was last opened (epoch ms). */
export type RecentPage = { url: string; title: string; openedAt?: number };

type ReadStore = { getItem(key: string): string | null };
type WriteStore = ReadStore & { setItem(key: string, value: string): void };

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= PORT_MIN && port <= PORT_MAX;
}

function validPath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && path.length <= PATH_MAX;
}

/** Reads an address as a person types it: `localhost:5173/docs`, `:5173`, `5173`, `/docs`, or a site. */
export function parseBrowserAddress(input: string): BrowserAddress {
  const text = String(input ?? "").trim();
  if (!text || /\s/.test(text)) return { kind: "invalid" };
  if (text.startsWith("/")) return validPath(text) ? { kind: "path", path: text } : { kind: "invalid" };
  const bare = /^:?(\d{1,5})$/.exec(text);
  if (bare) {
    const port = Number(bare[1]);
    return validPort(port) ? { kind: "port", port, path: "/" } : { kind: "invalid" };
  }
  const explicit = SCHEME.test(text);
  if (!URL.canParse(explicit ? text : `http://${text}`)) return { kind: "invalid" };
  const url = new URL(explicit ? text : `http://${text}`);
  if (url.protocol !== "http:" && url.protocol !== "https:") return { kind: "invalid" };
  if (LOOPBACK_HOSTS.has(url.hostname)) {
    const port = Number(url.port);
    const path = `${url.pathname}${url.search}${url.hash}`;
    return url.port && validPort(port) && validPath(path) ? { kind: "port", port, path } : { kind: "invalid" };
  }
  if (!url.hostname.includes(".")) return { kind: "invalid" };
  return { kind: "external", url: explicit ? url.href : `https://${text}` };
}

/** The address as the bar shows it: the loopback form the agent and its logs use. */
export function formatBrowserAddress(target: PortTarget): string {
  return `localhost:${target.port}${target.path === "/" ? "" : target.path}`;
}

/** The tab label for a page: its host, without a leading www. */
export function pageTitle(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** Where what was typed goes, or null for nothing typed or a loopback address with no usable port. */
export function resolveAddress(input: string): AddressTarget | null {
  const text = String(input ?? "").trim();
  if (!text) return null;
  const local = parseBrowserAddress(text);
  if (local.kind === "port") {
    return { kind: "session", port: local.port, path: local.path, url: `http://${formatBrowserAddress(local)}`, title: `localhost:${local.port}` };
  }
  const explicit = SCHEME.test(text);
  const asUrl = explicit ? text : `http://${text}`;
  if (!/\s/.test(text) && URL.canParse(asUrl) && LOOPBACK_HOSTS.has(new URL(asUrl).hostname)) return null;
  const candidate = explicit ? text : /^[^\s/]+\.[^\s/]{2,}(?:[/?#]\S*)?$/.test(text) ? `https://${text}` : null;
  if (candidate && URL.canParse(candidate)) {
    const url = new URL(candidate);
    if (url.protocol === "http:" || url.protocol === "https:") return { kind: "page", url: url.href, title: pageTitle(url.href) };
  }
  return { kind: "search", url: `https://www.google.com/search?q=${encodeURIComponent(text)}`, title: text };
}

function defaultStore(): WriteStore | null {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}

/** Pages opened from the address bar, newest first, from `store` (the window's localStorage when omitted). */
export function readRecentPages(store?: ReadStore | null): RecentPage[] {
  try {
    const parsed: unknown = JSON.parse((store === undefined ? defaultStore() : store)?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((page): page is RecentPage => typeof page?.url === "string" && typeof page?.title === "string").slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

/** Remembers a page at the front of the list, once; returns the new list. */
export function rememberPage(page: RecentPage, store?: WriteStore | null): RecentPage[] {
  const target = store === undefined ? defaultStore() : store;
  const next = [page, ...readRecentPages(target).filter((existing) => existing.url !== page.url)].slice(0, RECENT_LIMIT);
  try { target?.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* best effort */ }
  return next;
}

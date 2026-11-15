/**
 * The browser view of the right panel: its one toolbar row and what an empty browser lists. The web and the Mac both
 * draw from it. No imports: desktop/ui/scripts/sync-web-browser-start.js copies this file to the Mac.
 *
 * An empty browser (opened by a person, nothing loaded) puts the caret in the address field and lists one kind of
 * row: sites with a saved sign-in first, then sites used in this session, then recent ones, at most six. A test
 * domain (httpbin.org, example.com, localhost) is never listed unless the person is typing it into the field now. With
 * nothing to list there is no list, only one line of hint.
 */

/** The most rows an empty browser lists. */
export const BROWSER_START_LIMIT = 6;

export const BROWSER_COPY = {
  address: "Search or enter a site",
  hint: "Type a site, or ask the agent to open one",
  sites: "Sites",
  signedIn: "Signed in",
  thisSession: "This session",
  back: "Back to overview",
  backPage: "Back",
  forward: "Forward",
  reload: "Reload",
  takeOver: "Take over",
  handBack: "Hand back",
  more: "More browser actions",
  tabs: "Tabs",
  activity: "Agent activity",
  agentBrowser: "Agent's browser",
  newTab: "New tab",
} as const;

/** Who holds the agent's browser: the agent drives it, the person took it over, or the agent's access ended. */
export type BrowserController = "agent" | "person" | "ended";

/** The words of the line under a browser the agent can drive, by who holds it. English; the caller translates. */
export const BROWSER_CONTROL_COPY = {
  agentOn: "Agent is using {site}",
  agent: "An agent is using this browser",
  person: "You have control. The agent is waiting.",
  ended: "The agent's access ended. This browser is yours now.",
  stop: "Stop",
  close: "Close",
} as const;

/**
 * What a browser the agent can drive shows for who holds it, the same on the web and the Mac: the line under it
 * (`values` fills `{site}`), the toolbar's Take over or Hand back with the action it sends (none once the agent's
 * access ended), and the line's one button, Stop while the agent may still act, Close after.
 */
export function browserControl(controller: BrowserController, site: string | null): {
  line: string; values: Record<string, string>; takeOver: { held: boolean; label: string; action: "take-over" | "hand-back" } | null; end: { label: string; action: "stop" | "close-all" };
} {
  const line = controller === "person" ? BROWSER_CONTROL_COPY.person : controller === "ended" ? BROWSER_CONTROL_COPY.ended : site ? BROWSER_CONTROL_COPY.agentOn : BROWSER_CONTROL_COPY.agent;
  return {
    line,
    values: site && controller === "agent" ? { site } : {},
    takeOver: controller === "ended" ? null : controller === "person"
      ? { held: true, label: BROWSER_COPY.handBack, action: "hand-back" }
      : { held: false, label: BROWSER_COPY.takeOver, action: "take-over" },
    end: controller === "ended" ? { label: BROWSER_CONTROL_COPY.close, action: "close-all" } : { label: BROWSER_CONTROL_COPY.stop, action: "stop" },
  };
}

/** A site some list remembers: a page address and its title when known. */
export type BrowserStartSite = { url: string; title?: string | null };

export type BrowserStartInput = {
  /** Sites the person's browser holds a working sign-in for, as hosts (`github.com`) or addresses. */
  signedIn?: readonly string[];
  /** Sites this session opened: the person's tabs and the pages the agent visited. */
  session?: readonly BrowserStartSite[];
  /** Sites the person opened before, newest first. */
  recent?: readonly BrowserStartSite[];
  /** What is in the address field now; rows narrow to it, and a test domain it names may show. */
  query?: string;
};

export type BrowserStartRow = {
  id: string;
  kind: "signed_in" | "session" | "recent";
  /** The address a press opens. */
  url: string;
  /** The site's name: the host without `www.`, with its port when it has one. */
  title: string;
  /** A glyph of the lucide set both apps draw. */
  icon: string;
  /** The one mark at the row's end, already in English for the caller's translator; null for a recent site. */
  mark: string | null;
};

// Domains kept for tests and examples, and addresses that only mean something on one machine.
const TEST_HOST = /^(?:localhost|0\.0\.0\.0|127(?:\.\d{1,3}){3}|\[::1\]|::1|httpbin\.org|(?:[\w-]+\.)*example(?:\.(?:com|org|net))?|(?:[\w-]+\.)+(?:test|invalid|localhost))$/i;

/** The address a person means by `text`: `github.com` is `https://github.com/`; null when it is not a web address. */
export function siteAddress(text: string): URL | null {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : /^[^\s/]+(?:\.[^\s/]+|:\d+)(?:[/?#]\S*)?$/.test(value) ? `${/^(?:localhost|127\.|\[::1\])/i.test(value) ? "http" : "https"}://${value}` : null;
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Whether a site is a test or example domain, or a loopback address: never offered unless the person is typing it. */
export function isTestSite(url: string): boolean {
  const address = siteAddress(url);
  return address ? TEST_HOST.test(address.hostname) : false;
}

/** A site's name as a row shows it: `github.com`, `localhost:5173`. */
export function siteName(url: string): string {
  const address = siteAddress(url);
  return address ? address.host.replace(/^www\./i, "") : String(url ?? "").trim();
}

const MARKS: Record<BrowserStartRow["kind"], { mark: string | null; icon: string }> = {
  signed_in: { mark: BROWSER_COPY.signedIn, icon: "lucide-key-round" },
  session: { mark: BROWSER_COPY.thisSession, icon: "lucide-globe" },
  recent: { mark: null, icon: "lucide-history" },
};

/**
 * The rows an empty browser lists, in their one order: signed-in sites, then this session's, then recent, each site
 * once (the first list that names it wins), at most `BROWSER_START_LIMIT`. With a query, only sites whose name holds
 * it are kept; a test domain is left out unless the query names it.
 */
export function browserStartRows(input: BrowserStartInput): BrowserStartRow[] {
  const query = (input.query ?? "").trim().toLowerCase();
  const entries: Array<BrowserStartSite & { kind: BrowserStartRow["kind"] }> = [
    ...(input.signedIn ?? []).map((site) => ({ url: site, kind: "signed_in" as const })),
    ...(input.session ?? []).map((site) => ({ ...site, kind: "session" as const })),
    ...(input.recent ?? []).map((site) => ({ ...site, kind: "recent" as const })),
  ];
  const seen = new Set<string>();
  const rows: BrowserStartRow[] = [];
  for (const entry of entries) {
    if (rows.length >= BROWSER_START_LIMIT) break;
    const address = siteAddress(entry.url);
    if (!address) continue;
    const name = address.host.replace(/^www\./i, "");
    if (seen.has(name)) continue;
    const named = query.length > 0 && name.toLowerCase().includes(query);
    if (query && !named) continue;
    if (TEST_HOST.test(address.hostname) && !named) continue;
    seen.add(name);
    const words = MARKS[entry.kind];
    rows.push({ id: `${entry.kind}:${name}`, kind: entry.kind, url: entry.kind === "signed_in" ? address.origin + "/" : address.href, title: name, icon: words.icon, mark: words.mark });
  }
  return rows;
}

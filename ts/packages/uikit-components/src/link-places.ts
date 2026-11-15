// The places a shared link lands, the same on the web and the Mac: each kind of link, the address it has on the
// web, the place of the interface it opens, and what a reader who cannot see the thing behind it is told.
// Keep this module free of imports, so the Mac's main process and its interface can embed it.

/** The words a reader sees when a link names something they cannot see. `{account}` is the signed-in email. */
export type LinkUnavailable = { title: string; body: string };

/** One kind of link: its path on the web (`:name` marks an id), the display place it opens, and the not-available words. */
export type LinkPlaceEntry = { kind: string; path: string; place: string; unavailable: LinkUnavailable };

const CHAT_UNAVAILABLE = {
  title: "You don't have access to this chat",
  body: "If it was shared with a different email, sign in with that one. Otherwise, ask the person who shared it to add {account}.",
} as const;

/** Every kind of link a person shares, in the order the share entries offer them. */
export const LINK_PLACES = [
  { kind: "chat", path: "/playground/session/:id", place: "conversation", unavailable: CHAT_UNAVAILABLE },
  { kind: "shared-chat", path: "/shared/:id", place: "conversation", unavailable: CHAT_UNAVAILABLE },
  {
    kind: "file",
    path: "/library/shared/:token",
    place: "library",
    unavailable: {
      title: "You don't have access to this file",
      body: "This link was revoked, or you do not have access to this file. Ask the person who shared it to add {account}.",
    },
  },
  {
    kind: "invite",
    path: "/join/:token",
    place: "settings",
    unavailable: {
      title: "This invitation is no longer open",
      body: "It was used, withdrawn, replaced by a newer link, or has expired. Ask the person who invited you for a new link.",
    },
  },
] as const satisfies readonly LinkPlaceEntry[];

/** A kind of link. */
export type LinkKind = (typeof LINK_PLACES)[number]["kind"];

/** The ids a link carries, by the names in its path, plus the workspace a chat link names. */
export type LinkIds = Record<string, string>;

/** A link read back: its kind, the place it opens, and its ids. */
export type LinkPlace = { kind: LinkKind; place: string; ids: LinkIds };

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const WORKSPACE = /^[a-z0-9][a-z0-9-]{0,80}$/i;

function entryOf(kind: LinkKind) {
  const entry = LINK_PLACES.find((candidate) => candidate.kind === kind);
  if (!entry) throw new Error(`no such link kind: ${kind}`);
  return entry;
}

/** The not-available words of a kind of link, with `{account}` left for the caller's translation to fill. */
export function linkUnavailable(kind: LinkKind): LinkUnavailable {
  return entryOf(kind).unavailable;
}

/** The path of a link, or the full URL when `origin` is given. A chat link takes the workspace as `universe`. */
export function linkFor(kind: LinkKind, ids: LinkIds, origin = ""): string {
  const path = entryOf(kind).path.replace(/:(\w+)/g, (_, name: string) => {
    const value = ids[name];
    if (!value) throw new Error(`a ${kind} link needs its ${name}`);
    return encodeURIComponent(value);
  });
  const query = kind === "chat" && ids.universe ? `?${new URLSearchParams({ universe: ids.universe })}` : "";
  return `${origin.replace(/\/+$/, "")}${path}${query}`;
}

/** The kind, place and ids of a link on the web, or null for any other address. `origin` limits it to one host. */
export function linkPlace(url: string, origin?: string): LinkPlace | null {
  let parsed: URL;
  try { parsed = new URL(url, origin ?? "https://agentsky.dev"); } catch { return null; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  if (origin && parsed.origin !== new URL(origin).origin) return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  for (const entry of LINK_PLACES) {
    const pattern = entry.path.split("/").filter(Boolean);
    if (pattern.length !== parts.length) continue;
    const ids: LinkIds = {};
    const matched = pattern.every((segment, index) => {
      if (!segment.startsWith(":")) return segment === parts[index];
      let value: string;
      try { value = decodeURIComponent(parts[index]!); } catch { return false; }
      if (!ID.test(value)) return false;
      ids[segment.slice(1)] = value;
      return true;
    });
    if (!matched) continue;
    const universe = entry.kind === "chat" ? parsed.searchParams.get("universe") : null;
    if (universe && WORKSPACE.test(universe)) ids.universe = universe;
    return { kind: entry.kind, place: entry.place, ids };
  }
  return null;
}

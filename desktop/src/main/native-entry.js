"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const BRAND = require("../../brand");
const { linkPlace } = require("../shared/link-places.cjs");

/** The places a link names, each opening the page the rail or Plugins opens. */
const LINKED_PLACES = {
  agents: { view: "page", id: "market" },
  plugins: { view: "page", id: "plugins" },
  skills: { view: "page", id: "plugins", payload: { tab: "skills" } },
  files: { view: "page", id: "library" },
  channels: { view: "page", id: "channels" },
};

/** The view this Mac opens for each place a shared link lands (the web's table, `link-places.cjs`). A link to any
 * other place opens on the web, where the app has the reader for it. */
const LINK_VIEWS = {
  conversation: ({ id }) => ({ view: "session", id }),
};

/** The view a link to the web app opens on this Mac, or null when it opens in the browser. Only links on `appBase`. */
function linkedView(url, appBase) {
  const link = linkPlace(String(url), appBase);
  return link && Object.hasOwn(LINK_VIEWS, link.place) ? LINK_VIEWS[link.place](link.ids) : null;
}

/** The view for a named page: a linked place, a new chat, or Settings at one of its sections. */
function pageView({ page, section }) {
  if (page === "new") return { view: "new" };
  if (page === "settings") return section ? { view: "settings", section } : { view: "settings" };
  return Object.hasOwn(LINKED_PLACES, page) ? LINKED_PLACES[page] : null;
}

/** Parses the public URL actions without accepting credentials, other schemes or ambiguous identifiers. */
function deepLinkAction(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== `${BRAND.urlScheme}:` || url.username || url.password || url.port) return null;
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    if (["sessions", "chats"].includes(url.hostname) && /^[a-zA-Z0-9_-]{1,200}$/.test(id)) return { view: { view: url.hostname === "sessions" ? "session" : "chat", id } };
    if (url.hostname === "sign-in" && !id) return { staleSignIn: true };
    if (Object.hasOwn(LINKED_PLACES, url.hostname) && !id) return { view: LINKED_PLACES[url.hostname] };
    if (url.hostname === "settings" && !id) return { view: { view: "settings" } };
    if (url.hostname === "settings" && /^[a-z-]{1,40}$/.test(id)) return { view: { view: "settings", section: id } };
    if (url.hostname === "new" && !id) return { view: { view: "new" }, prefill: (url.searchParams.get("prompt") ?? "").slice(0, 100000) };
  } catch {}
  return null;
}

/** What an `agentsky://connected` link says about a sign-in. Any page can open one, so it only prompts the app to read its accounts again; it proves nothing. */
function connectResultLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== `${BRAND.urlScheme}:` || url.hostname !== "connected" || url.username || url.password || url.port) return null;
    const app = url.searchParams.get("app") ?? "";
    const status = url.searchParams.get("status");
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(app) || !["connected", "cancelled", "failed"].includes(status)) return null;
    return { app, status };
  } catch {
    return null;
  }
}

/** The whole Dock menu: `stop` (a label and click) leads it while an agent is using this Mac, and the chat rows are derived from the same list as the sidebar. */
function dockMenu(rows, { newChat, quickAsk, openChat, stop }) {
  const chats = rows.filter((row) => !row.archived).slice().sort((a, b) => Number(Boolean(b.working)) - Number(Boolean(a.working)) || new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 8);
  return [
    ...(stop ? [stop, { type: "separator" }] : []),
    { label: "New Chat", click: newChat },
    { label: "Quick Ask", click: quickAsk },
    ...(chats.length ? [{ type: "separator" }, ...chats.map((row) => ({ label: `${row.working ? "Working · " : ""}${String(row.title || "New chat").slice(0, 100)}`, click: () => openChat(row) }))] : []),
  ];
}

/** Reads only paths delivered by the OS open-file event, within the composer's size and count limits. */
async function droppedFiles(paths, maxBytes) {
  const chosen = [...new Set(paths)];
  if (chosen.length > 20) throw new Error("A message carries at most 20 files.");
  const files = [];
  for (const file of chosen) {
    const handle = await fs.open(file, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) throw new Error(`${path.basename(file)} cannot be attached. Choose a nonempty file up to ${Math.floor(maxBytes / 1024 / 1024)} MB.`);
      const buffer = Buffer.alloc(stat.size + 1);
      let read = 0;
      while (read < buffer.length) {
        const { bytesRead } = await handle.read(buffer, read, buffer.length - read, read);
        if (!bytesRead) break;
        read += bytesRead;
      }
      if (read !== stat.size) throw new Error("The dropped file changed while being read. Drop it again when it is saved.");
      files.push({ name: path.basename(file), bytes: Uint8Array.from(buffer.subarray(0, read)).buffer });
    } finally {
      await handle.close();
    }
  }
  return files;
}

module.exports = { LINKED_PLACES, LINK_VIEWS, connectResultLink, deepLinkAction, dockMenu, droppedFiles, linkedView, pageView };

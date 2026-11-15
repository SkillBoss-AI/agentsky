"use strict";

// The open side of browser use: the refusal type every reach answers with, the browser partition and root, the
// address classifier, and the partition guard that also protects the app's own web panel (session-browser.js).
// The agent browser itself (BrowserReach, the Chrome tab bridge, the extension) is the closed browser-use device
// plugin, loaded through ./device-plugins; it registers each page it drives here (registerPageReach).

const net = require("node:net");
const dns = require("node:dns/promises");
const { randomUUID } = require("node:crypto");

const BROWSER_ROOT = "browser:";
const PARTITION = "persist:agentsky-mac-browser";
const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen"]);
const pageReaches = new WeakMap();

/** Records that `reach` drives `page`, so a download the page starts without a reach id still reaches it. */
function registerPageReach(page, reach) {
  pageReaches.set(page, reach);
}

/** A refusal the agent reads as the tool's answer, not a failure of the app. */
class ReachError extends Error {}

/** An action this browser cannot do at all: the same refusal, carrying the contract's structured answer. */
class UnsupportedBrowserAction extends ReachError {
  constructor(answer) {
    super(answer.message);
    this.answer = answer;
  }
}

function unbracket(hostname) {
  return hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
}

/** Whether a host name or address is this Mac itself or a private network it can reach. */
function isPrivateHost(hostname) {
  const host = unbracket(String(hostname ?? ""));
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (net.isIPv4(host)) {
    const [a, b] = host.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(host)) {
    return host === "::" || host === "::1" || host.startsWith("::ffff:") || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  }
  return false;
}

/**
 * What an address the agent asks for is: an ordinary web page, a page on this
 * Mac or its private network, or a local file — or a refusal with the reason.
 */
function classifyTarget(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, reason: "Give the address to open." };
  if (text === "about:blank") return { ok: true, url: text, key: text, kind: "blank" };
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, reason: `${text} is not an address this window can open.` };
  }
  if (url.username || url.password) return { ok: false, reason: "Addresses with a user name or password in them are not opened. Open the site and sign in on the page instead." };
  if (url.protocol === "file:") return { ok: true, url: url.href, key: `file://${url.pathname}`, kind: "file" };
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: `Only http and https addresses open in this window, not ${url.protocol}` };
  return { ok: true, url: url.href, key: url.origin, kind: isPrivateHost(url.hostname) ? "private" : "web" };
}

const guarded = new WeakSet();

/**
 * Applies the browser window partition's rules once: no camera, microphone,
 * location, notifications or other device permission; no request to this Mac,
 * its private network or a local file unless that page's reach was allowed it;
 * and human downloads keep their Save dialog. Explicitly bound agent downloads
 * use the same reach owner and its authorized secure writer.
 */
function guardSession(ses, reachFor) {
  if (guarded.has(ses)) return;
  guarded.add(ses);
  ses.setPermissionRequestHandler((_contents, permission, answer) => answer(ALLOWED_PERMISSIONS.has(permission)));
  ses.setPermissionCheckHandler((_contents, permission) => ALLOWED_PERMISSIONS.has(permission));
  ses.setDevicePermissionHandler?.(() => false);
  ses.webRequest.onBeforeRequest(async (details, answer) => {
    const reach = reachFor(details.webContentsId);
    if (reach && !reach.downloads.requestAllowed(details)) return answer({ cancel: true });
    if (!(reach ? reach.permitsRequest(details.url) : permittedWithoutReach(details.url))) return answer({ cancel: true });
    try {
      const url = new URL(details.url.replace(/^ws/, "http"));
      if (!["http:", "https:"].includes(url.protocol) || isPrivateHost(url.hostname)) return answer({ cancel: false });
      const resolved = ses.resolveHost
        ? (await ses.resolveHost(url.hostname)).endpoints
        : await dns.lookup(url.hostname, { all: true });
      const privateAddress = resolved.some((entry) => isPrivateHost(entry.address));
      answer({ cancel: !resolved.length || (privateAddress && !reach?.privateApproved.has(url.origin)) || Boolean(reach && !reach.downloads.requestAllowed(details)) });
    } catch {
      answer({ cancel: true });
    }
  });
  ses.webRequest.onCompleted?.((details) => reachFor(details.webContentsId)?.downloads.requests.delete(details.id));
  ses.webRequest.onErrorOccurred?.((details) => reachFor(details.webContentsId)?.downloads.requests.delete(details.id));
  ses.on("will-download", (_event, item, contents) => {
    const reach = reachFor(contents?.id) ?? (contents && pageReaches.get(contents));
    if (reach?.downloads.accept(item, contents)) return;
    item.setSaveDialogOptions({
      title: "Save a download",
      message: "A page in the agent's browser wants to save this file. Choose where, or cancel.",
    });
  });
}

function permittedWithoutReach(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === "file:") return false;
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "ws:" || url.protocol === "wss:") return !isPrivateHost(url.hostname);
    return true;
  } catch {
    return true;
  }
}

/**
 * The partition a local Claude Code or Codex turn's browser uses. `session` is
 * the chat's synced copy as the platform reports it to this Mac's person
 * (`GET /v1/sessions/{id}?include=browser_logins`), `undefined` when the chat
 * has none (never synced, "Only on this Mac"), `null` when that read failed.
 *
 * The signed-in partition holds this person's own sign-ins on this Mac, so a
 * run gets it only when the chat opens with their own browser (`mine`) and the
 * platform reports nothing that starts it signed out (a chat shared by link or
 * with viewers, for one). Signed out, someone else's shared browser (whose
 * logins never leave the platform, so they are not on this Mac), or a failed
 * read get a fresh in-memory partition for that turn: it starts signed out and
 * nothing it does is kept.
 */
function localRunPartition(session) {
  if (session === undefined) return PARTITION;
  if (session && session.browserProfile === "mine" && !session.browserLoginsBlocked) return PARTITION;
  return `agentsky-signed-out-${randomUUID()}`;
}


/** Writes each partition's sign-ins to disk: cookies live in the network service and page storage in its own writer, and quitting flushes neither by itself. */
function flushPartitions(fromPartition, partitions) {
  for (const partition of partitions) {
    const stored = fromPartition(partition);
    stored.flushStorageData();
    void stored.cookies.flushStore().catch(() => {});
  }
}

module.exports = {
  BROWSER_ROOT,
  PARTITION,
  ReachError,
  UnsupportedBrowserAction,
  isPrivateHost,
  classifyTarget,
  guardSession,
  registerPageReach,
  localRunPartition,
  flushPartitions,
};

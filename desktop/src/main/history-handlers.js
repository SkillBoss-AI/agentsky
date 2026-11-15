"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const BRAND = require("../../brand");

// Safari lives in the Cryptexes folder; its /Applications entry is a hidden link.
const APP_FOLDERS = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", "/System/Cryptexes/App/System/Applications", path.join(os.homedir(), "Applications")];

/** Installed apps by name and bundle identifier, so people choose apps the way they know them. */
function listInstalledApps({ run = execFile } = {}) {
  const bundles = APP_FOLDERS.flatMap((folder) => {
    try { return fs.readdirSync(folder).filter((name) => name.endsWith(".app")).map((name) => path.join(folder, name)); } catch { return []; }
  }).slice(0, 600);
  if (!bundles.length) return Promise.resolve([]);
  return new Promise((resolve) => {
    run("/usr/bin/mdls", ["-raw", "-nullMarker", "", "-name", "kMDItemCFBundleIdentifier", "-name", "kMDItemDisplayName", ...bundles], { maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) { resolve([]); return; }
      const values = String(stdout).split("\0");
      const apps = new Map();
      bundles.forEach((bundle, index) => {
        const id = values[index * 2];
        const name = (values[index * 2 + 1] || path.basename(bundle, ".app")).replace(/\.app$/, "");
        if (id && !apps.has(id) && id !== BRAND.bundleId) apps.set(id, { bundleID: id, name, path: bundle });
      });
      resolve([...apps.values()].sort((a, b) => a.name.localeCompare(b.name)));
    });
  });
}

const RANGE_LABELS = { 600_000: "the last 10 minutes", 3_600_000: "the last hour", 86_400_000: "the last day" };

/** Plain words for what a clear request covers, for the confirmation the person reads. */
function describeClear(options, preview, appName) {
  if (options.id) return "this activity item and the raw events in its time window";
  if (options.lastSession) return `${appName ?? options.app}'s most recent session`;
  const span = Date.now() - options.since;
  const named = Object.entries(RANGE_LABELS).find(([ms]) => Math.abs(span - Number(ms)) < 60_000)?.[1];
  const range = !options.since ? "all Computer History for this account on this Mac" : named ?? `activity since ${new Date(options.since).toLocaleString()}`;
  return options.app ? `${appName ?? options.app} in ${range}` : range;
}

function scopeLines(observation) {
  const label = (rule) => rule.scope === "app" ? rule.name ?? rule.bundleID : rule.urlDomain;
  const list = (name, scope) => observation[name].filter((rule) => rule.scope === scope).map(label).join(", ") || "none";
  return [
    observation.defaultApplicationBehavior === "observe" ? `Apps: every app${observation.blocklist.some((rule) => rule.scope === "app") ? ` except ${list("blocklist", "app")}` : ""}` : `Apps: only ${list("allowlist", "app")}`,
    observation.defaultURLBehavior === "observe" ? `Websites: every website${observation.blocklist.some((rule) => rule.scope === "url") ? ` except ${list("blocklist", "url")}` : ""}` : `Websites: only ${list("allowlist", "url")}`,
  ].join("\n");
}

const CAPTURE_EVENT_KINDS = new Set(["capture.gap_recorded", "document.version_captured"]);
const CAPTURE_BODY_PARTS = new Set(["metadata", "payload"]);
const CAPTURE_EVENT_ID = /^evt_[0-9a-zA-Z_-]{1,64}$/;
const CAPTURE_PAGE_SIZE = 200;
const LOG_REFUSALS = new Set([401, 403, 404]);

/** The UI and agent callers share one device-local activity-history owner. */
function registerHistory({ handle, history, dialog, confirm: ask, window, shell, askAccessibility = () => {}, openSettings, appIcon = null, listApps = listInstalledApps, api = null, cloudAllowed = () => false }) {
  const consent = async ({ disclosure, change }) => ask({
    message: change === "widen" ? "Record more on this Mac?" : "Turn on Computer history?",
    detail: disclosure,
    action: change === "widen" ? "Record more" : "Turn on",
  });
  const appName = (bundle) => history.account().summaries({ app: bundle, limit: 1 })[0]?.apps?.find((entry) => entry.bundleIdentifier === bundle)?.name ?? null;
  const clearConfirmation = async (preview, options) => {
    const what = describeClear(options, preview, options.app ? appName(options.app) : null);
    const counts = `${preview.events} raw event${preview.events === 1 ? "" : "s"} and ${preview.summaries} summar${preview.summaries === 1 ? "y" : "ies"}`;
    return ask({
      message: `Delete ${what}?`,
      detail: `This permanently deletes ${counts} on this Mac and in your private cloud copy, with the links and workflow suggestions that came from them, and stops any summary of them still being written. It cannot be undone.\n\nExports you saved and text already sent in a chat are not affected. The record that you turned history on and off is kept.`,
      action: "Delete",
    });
  };
  const ownLog = async (read) => {
    if (!api || !cloudAllowed()) return null;
    try { return await read(); } catch (error) {
      if (LOG_REFUSALS.has(error?.status)) return null;
      throw error;
    }
  };
  handle("computer-history:capture-events", ({ kind, cursor } = {}) => {
    if (!CAPTURE_EVENT_KINDS.has(kind)) throw new Error("Choose a capture record to read.");
    const query = new URLSearchParams({ kind, limit: String(CAPTURE_PAGE_SIZE), ...(cursor ? { cursor: String(cursor) } : {}) });
    return ownLog(() => api.request("GET", `/events?${query}`, undefined, { workspace: null }));
  });
  handle("computer-history:capture-event-body", ({ eventId, part } = {}) => {
    if (!CAPTURE_EVENT_ID.test(String(eventId)) || !CAPTURE_BODY_PARTS.has(part)) throw new Error("Choose a capture record to read.");
    return ownLog(() => api.request("GET", `/events/${encodeURIComponent(eventId)}/body?part=${part}`, undefined, { workspace: null }));
  });
  handle("computer-history:status", () => history.status());
  handle("computer-history:enable", (options) => history.enable(options, consent));
  handle("computer-history:configure", (options) => history.configure(options, consent));
  handle("computer-history:pause", () => history.pause({ everywhere: true }));
  handle("computer-history:resume", () => history.resume());
  handle("computer-history:disable", () => history.disable());
  handle("computer-history:list", (options) => history.list(options));
  handle("computer-history:read", (options) => history.read(options));
  handle("computer-history:segments", () => history.account().segments());
  handle("computer-history:summarize", () => history.summarizeReady().then(() => ({ updated: true })));
  handle("computer-history:retry", (options) => history.retry(options));
  handle("computer-history:preview-clear", (options) => history.preview(options));
  handle("computer-history:clear", (options) => history.clear(options, clearConfirmation));
  handle("computer-history:link", (options) => history.link(options));
  handle("computer-history:revoke-chat", ({ chatId } = {}) => history.revokeChat(String(chatId)));
  handle("computer-history:apps", async () => {
    history.account();
    const apps = await listApps();
    return Promise.all(apps.map(async (entry) => ({ bundleID: entry.bundleID, name: entry.name, icon: appIcon ? await appIcon(entry.path).catch(() => null) : null })));
  });
  handle("computer-history:allow", () => askAccessibility());
  handle("computer-history:reveal", ({ id, raw = false } = {}) => {
    const store = history.account();
    if (id) {
      history.read({ id, raw, limit: 1 });
      const file = raw ? path.join(store.directory, "segments", id, "events.jsonl") : path.join(store.directory, "memories", `${id}.md`);
      if (!fs.existsSync(file)) throw new Error(raw ? "The raw events for this time have expired or were deleted." : "This summary's file no longer exists.");
      shell.showItemInFolder(file);
    } else if (fs.existsSync(store.directory)) shell.showItemInFolder(store.directory);
    else throw new Error("Nothing has been recorded for this account on this Mac.");
    return { opened: true };
  });
  handle("computer-history:export", async () => {
    const store = history.account();
    const owner = history.owner;
    const chosen = await dialog.showOpenDialog(window(), { title: "Export Computer History", buttonLabel: "Export here", properties: ["openDirectory", "createDirectory"] });
    if (chosen.canceled || !chosen.filePaths[0]) return { saved: false };
    if (history.identity() !== owner || history.store !== store) throw new Error("The account changed before export.");
    const destination = fs.realpathSync(chosen.filePaths[0]);
    const root = path.resolve(store.directory);
    if (destination === root || destination.startsWith(root + path.sep)) throw new Error("Choose a folder outside Computer History storage.");
    const target = path.join(destination, `${BRAND.productName}-Computer-History-${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`);
    fs.mkdirSync(target, { mode: 0o700 });
    const manifest = store.exportTo(target, { account: history.witness("settings").account });
    fs.writeFileSync(path.join(target, "README.txt"), `${BRAND.productName} Computer History export, ${manifest.exportedAt}.\n\nmanifest.json lists what this snapshot covers: ${manifest.rawEvents.count} raw events (${manifest.rawEvents.earliest ?? "none"} to ${manifest.rawEvents.latest ?? "none"}), ${manifest.summaries.count} summaries and ${manifest.consentReceipts} consent records, and what it cannot contain.\n\nsegments/ holds raw events as JSON Lines, memories/ the summaries as JSON and Markdown, consent.jsonl every time history was turned on, changed, paused, cleared or turned off.\n\nThis copy may contain sensitive text you typed. It is not updated and Clear History does not remove it.\n`, { mode: 0o600 });
    store.receipt("exported", { manifest: { exportedAt: manifest.exportedAt, rawEvents: manifest.rawEvents.count, summaries: manifest.summaries.count } });
    shell.showItemInFolder(target);
    return { saved: true, path: target, manifest };
  });
  /** The Computer history plugin's switch: the same enable (with its consent) and disable Settings › Computer history uses. */
  const setEnabled = async (on) => {
    if (!on) return history.disable();
    const saved = history.status();
    // Turned back on, it records what the person last chose; the first time, the defaults Settings offers.
    const chosen = saved.consent ? { observation: saved.observation, cloudSummaries: saved.cloudSummaries, dailyAiLimit: saved.dailyAiLimit } : {};
    return history.enable({ ...chosen, expectedRevision: saved.revision, entryPoint: "settings" }, consent);
  };
  return { consent, clearConfirmation, open: openSettings, firstRun: () => history.firstRun(), setEnabled };
}

module.exports = { registerHistory, listInstalledApps, describeClear, scopeLines };

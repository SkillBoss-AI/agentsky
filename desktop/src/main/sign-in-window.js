"use strict";

const SITE = /^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/;

/**
 * "Sign in again" from Settings › Browser logins (F33): opens the site in a window of this Mac's own browser — the
 * browser partition whose sign-ins BrowserLoginSync saves to the person's browser — so a lapsed login is repaired the
 * same way the chat panel repairs it, by signing in where it is saved for next time. One window per site; asking
 * again brings it forward. The window is sandboxed, guarded like every other page of that partition, and has no
 * preload or Node access.
 */
function createSignInWindows({ BrowserWindow, session, partition, guard = () => {}, parent = () => null }) {
  const open = new Map();
  return {
    open(site) {
      if (typeof site !== "string" || !SITE.test(site) || site.length > 253) throw Object.assign(new Error("Unknown site."), { code: "invalid_site" });
      const existing = open.get(site);
      if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return { opened: true, url: `https://${site}/` }; }
      guard(session.fromPartition(partition));
      const window = new BrowserWindow({ width: 980, height: 760, title: site, parent: parent() ?? undefined, show: true,
        webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
      open.set(site, window);
      window.on("closed", () => { if (open.get(site) === window) open.delete(site); });
      const url = `https://${site}/`;
      void window.loadURL(url).catch(() => {});
      return { opened: true, url };
    },
    count() { return [...open.values()].filter((window) => !window.isDestroyed()).length; },
  };
}

module.exports = { createSignInWindows };

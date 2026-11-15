"use strict";

const { EventEmitter } = require("node:events");
const { guardSession, PARTITION } = require("./browser-shell");
const { scaledBounds } = require("./session-browser");
const BRAND = require("../../brand");

/**
 * Where a page waits while no panel shows it. One corner pixel stays inside the window, under its rounded corner: a
 * page wholly outside the window never paints, and an agent's screenshot of it would never come back. Anchoring to the
 * top left keeps it out of the way however the window is resized.
 */
const PARKED = Object.freeze({ x: -1199, y: -799, width: 1200, height: 800 });

/**
 * The agent's browsers on this Mac, hosted in the app's own window so the right panel's Browser tab shows them. Each
 * `open` answers the shell a `BrowserReach` drives. A shell belongs to the chat that opened it, or to no chat when an
 * agent elsewhere borrowed the browser. A page's pop-ups open as its tabs and return to it when they close.
 *
 * `hostWindow()` answers the app's window or null, `send(channel, payload)` tells every page, `reveal()` brings the app
 * forward and `quitting()` says the app is going away. While no app window exists the pages wait in a hidden window, so
 * an agent's work goes on. `WebContentsView`, `session` and `createParkingWindow` default to Electron's.
 */
function createAgentBrowsers({ hostWindow, send, reveal, quitting = () => false, WebContentsView, session, createParkingWindow, guard = guardSession }) {
  const electron = WebContentsView && session && createParkingWindow ? null : require("electron");
  const View = WebContentsView ?? electron.WebContentsView;
  const sessions = session ?? electron.session;
  const makeParking = createParkingWindow ?? (() => new electron.BrowserWindow({ show: false, width: 1200, height: 800, title: BRAND.productName }));
  const browsers = new Map();
  let sequence = 0;
  let parking = null;

  const parkingWindow = () => {
    if (!parking || parking.isDestroyed()) parking = makeParking();
    return parking;
  };
  const dropParking = () => {
    if (browsers.size === 0 && parking && !parking.isDestroyed()) parking.destroy();
    if (browsers.size === 0) parking = null;
  };

  const publicView = (record) => ({
    id: record.id,
    chatId: record.chatId,
    label: record.bar.label,
    state: record.bar.state,
    action: record.action,
    tabs: [...record.tabs.values()].map(({ contents, contentsId }) => ({
      id: contentsId,
      title: (contents.isDestroyed() ? "" : contents.getTitle()) || "New tab",
      url: contents.isDestroyed() ? "" : contents.getURL(),
      active: record.active?.contentsId === contentsId,
    })),
  });
  const list = () => [...browsers.values()].map(publicView);
  const push = () => send("agentBrowser:state", { browsers: list() });

  const layout = (record) => {
    for (const tab of record.tabs.values()) tab.page.setBounds(tab === record.active && record.bounds ? record.bounds : PARKED);
  };

  const detach = (record) => {
    const window = record.window;
    record.window = null;
    record.bounds = null;
    if (!window) return null;
    window.removeListener("closed", record.onWindowClosed);
    record.onWindowClosed = null;
    if (window.isDestroyed()) return null;
    window.webContents.removeListener("did-start-navigation", record.onHostNavigation);
    window.webContents.removeListener("render-process-gone", record.onHostGone);
    record.onHostNavigation = null;
    record.onHostGone = null;
    return window;
  };

  const park = (record) => {
    record.bounds = null;
    layout(record);
  };

  const attach = (record, window) => {
    if (!window || window.isDestroyed()) return;
    if (record.window !== window) {
      const previous = detach(record);
      for (const tab of record.tabs.values()) {
        previous?.contentView.removeChildView(tab.page);
        window.contentView.addChildView(tab.page);
      }
      record.window = window;
      record.onHostNavigation = (details) => { if (details.isMainFrame && !details.isSameDocument) park(record); };
      record.onHostGone = () => park(record);
      window.webContents.on("did-start-navigation", record.onHostNavigation);
      window.webContents.on("render-process-gone", record.onHostGone);
      record.onWindowClosed = () => {
        record.window = null;
        record.bounds = null;
        record.onWindowClosed = null;
        if (quitting()) return;
        const next = hostWindow();
        attach(record, next && next !== window && !next.isDestroyed() ? next : parkingWindow());
      };
      window.once("closed", record.onWindowClosed);
    }
    if (record.active && record.bounds) window.contentView.addChildView(record.active.page);
    layout(record);
  };

  const forget = (record) => {
    if (!browsers.delete(record.id)) return;
    detach(record);
    dropParking();
    push();
  };

  /** Opens a browser for one reach and answers its shell. A chat's earlier browser that has ended gives way to it. */
  function open({ label, chatId = null, partition = PARTITION, reachFor }) {
    if (chatId !== null) for (const earlier of [...browsers.values()]) if (earlier.chatId === chatId && earlier.bar.state === "ended") earlier.shell.close();
    const pagesSession = sessions.fromPartition(partition);
    guard(pagesSession, reachFor);
    const shell = new EventEmitter();
    const record = { id: `browser_${++sequence}`, chatId, shell, tabs: new Map(), active: null, bar: { state: "live", label }, action: null, bounds: null, window: null, onWindowClosed: null, onHostNavigation: null, onHostGone: null };
    browsers.set(record.id, record);

    const select = (entry) => {
      if (!entry) return false;
      record.active = entry;
      attach(record, record.window ?? hostWindow() ?? parkingWindow());
      push();
      shell.emit("tab");
      return true;
    };
    const closed = (contentsId, entry) => {
      record.tabs.delete(contentsId);
      if (record.window && !record.window.isDestroyed()) record.window.contentView.removeChildView(entry.page);
      if (record.active === entry) record.active = null;
      if (record.tabs.size === 0) {
        forget(record);
        shell.emit("closed");
        return;
      }
      if (!record.active) select(record.tabs.get(entry.openerId) ?? record.tabs.values().next().value);
      else push();
    };

    Object.assign(shell, {
      resolveHost: async (host) => (await pagesSession.resolveHost(host)).endpoints,
      pages: () => [...record.tabs.values()].map(({ contents }) => contents),
      openPopup(options) { return this.openTab(null, false, options); },
      openTab(url = "about:blank", _newWindow = false, popupOptions = null) {
        const page = new View({ ...popupOptions, webPreferences: { ...popupOptions?.webPreferences, partition, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, disableBlinkFeatures: "WebAuth", preload: undefined } });
        const contents = page.webContents;
        const contentsId = String(contents.id);
        const entry = { page, contents, contentsId, openerId: popupOptions ? record.active?.contentsId ?? null : null };
        record.tabs.set(contentsId, entry);
        if (record.window && !record.window.isDestroyed()) record.window.contentView.addChildView(page);
        contents.on("page-title-updated", push);
        contents.on("did-navigate", push);
        contents.on("did-navigate-in-page", push);
        contents.on("destroyed", () => { if (record.tabs.get(contentsId) === entry) closed(contentsId, entry); });
        shell.emit("page", contents);
        select(entry);
        if (url !== null) void contents.loadURL(url).catch(() => {});
        return contents;
      },
      switchTab(id) { return select(record.tabs.get(String(id))); },
      closeTab(id) {
        const entry = record.tabs.get(String(id));
        if (!entry) return false;
        entry.contents.close();
        return true;
      },
      setBar(state) { record.bar = state; push(); },
      setAction(action) { record.action = action; push(); },
      show() { reveal(); send("agentBrowser:opened", { id: record.id, chatId: record.chatId }); },
      close() { for (const { contents } of [...record.tabs.values()]) if (!contents.isDestroyed()) contents.close(); },
    });
    Object.defineProperty(shell, "page", { get: () => record.active?.contents });
    shell.openTab();
    // A browser the agent starts is on offer in its chat's Browser tab; the panel opens only when someone asks to
    // see it (`show`), never because a browser now exists (RFC-0182 decision 1).
    return shell;
  }

  return {
    open,
    list,
    /** Shows browser `id` over `bounds` (CSS pixels of `window`'s page) or parks it for null. A window that no longer holds it cannot park it. */
    place({ id, bounds, window }) {
      const record = browsers.get(id);
      if (!record || !window) return false;
      const rect = scaledBounds(bounds, window.webContents.getZoomFactor());
      if (!rect && record.window !== window) return false;
      attach(record, window);
      record.bounds = rect;
      if (rect && record.active) window.contentView.addChildView(record.active.page);
      layout(record);
      return true;
    },
    async snapshot({ id }) {
      const page = browsers.get(id)?.active?.contents;
      if (!page || page.isDestroyed()) return null;
      const image = await page.capturePage();
      return image.isEmpty?.() ? null : image.toDataURL();
    },
    act({ id, action }) {
      const record = browsers.get(id);
      if (!record) return false;
      const name = String(action);
      if (name.startsWith("tab:")) return record.shell.switchTab(name.slice(4));
      if (name.startsWith("close:")) return record.shell.closeTab(name.slice(6));
      if (name === "close-all") { record.shell.close(); return true; }
      if (["take-over", "hand-back", "stop"].includes(name)) { record.shell.emit("bar", name); return true; }
      return false;
    },
    closeAll() { for (const record of [...browsers.values()]) record.shell.close(); },
  };
}

module.exports = { createAgentBrowsers, PARKED };

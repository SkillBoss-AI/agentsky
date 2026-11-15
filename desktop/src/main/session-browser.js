"use strict";

const { guardSession, isPrivateHost, PARTITION: PERSONAL_PARTITION } = require("./browser-shell");
const { requireExternalOpen } = require("./external-browser");

const crypto = require("node:crypto");
const { WebContentsView, session } = require("electron");
const { pickerSource, cancelSource, readSelection } = require("./page-picker");

const PARTITION = "persist:agentsky-session-browser";
const PORT_MIN = 1024;
const PORT_MAX = 65535;
const PATH_MAX = 2048;
const TAB_LIMIT = 12;
const REMINT_WINDOW_MS = 60_000;
const REMINT_LIMIT = 3;
const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PORT_ADDRESS = /^https:\/\/app-[a-z0-9]{16,}\.[a-z0-9.-]+\/$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);
const REMOTE_BROWSER_CAPABILITY = "tinyfish.fetch";
const COMMENT_LIMIT = 20;

const PROBLEMS = {
  closed: "This session is archived; its pages are gone with it.",
  paused: "The sandbox is asleep and could not be woken. Send the agent a message, then try again.",
  waking: "The sandbox is waking up. The page loads by itself in a few seconds.",
  "rate-limited": "This page is receiving too many requests. Try again in a minute.",
  forbidden: "The page refused this request.",
};

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

/** Public web navigation in the person's browser never admits local files or private network hosts. */
function publicWebUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !isPrivateHost(url.hostname) ? url.href : null;
  } catch { return null; }
}

/** The origin of an exposed port as the platform names it, or null when the address is not a port address. */
function portOrigin(address) {
  return typeof address === "string" && PORT_ADDRESS.test(address) ? address.slice(0, -1) : null;
}

/** Whether a port and path name a page a session's sandbox could serve. */
function validTarget(port, path) {
  return Number.isInteger(port) && port >= PORT_MIN && port <= PORT_MAX
    && typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && path.length <= PATH_MAX;
}

/** The path of `url` when it is a page of `origin`, else null. */
function pathWithin(origin, url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === origin ? `${parsed.pathname}${parsed.search}${parsed.hash}` : null;
  } catch {
    return null;
  }
}

/** The sandbox page a loopback address names (`http://localhost:5173/docs`), or null for any other address. */
function loopbackTarget(url) {
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !LOOPBACK_HOSTS.has(parsed.hostname)) return null;
    const port = Number(parsed.port);
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return parsed.port && validTarget(port, path) ? { port, path } : null;
  } catch {
    return null;
  }
}

/** Whether an address points at this Mac itself, which a page from a sandbox has no business reaching. */
function namesThisMac(url) {
  try {
    const { hostname } = new URL(url);
    return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith(".localhost") || /^127\./.test(hostname);
  } catch {
    return false;
  }
}

/** Whether a tab may ask for a fresh entry link now, given when it last did. */
function remintAllowed(attempts, now) {
  return attempts.filter((at) => now - at < REMINT_WINDOW_MS).length < REMINT_LIMIT;
}

/** Whether a page's window.open is a pop-up that belongs in the panel: an http(s) window, not a link opened in a new tab. */
function opensAsPopup({ url, disposition }) {
  if (disposition !== "new-window") return false;
  try {
    const { protocol } = new URL(url);
    return (protocol === "http:" || protocol === "https:") && !namesThisMac(url);
  } catch {
    return false;
  }
}

/** A rectangle reported by a page in CSS pixels, as whole window points at the page's zoom; null when it has no area. */
function scaledBounds(rect, zoom = 1) {
  if (!rect) return null;
  const [x, y, width, height] = [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(Number(value) * zoom));
  return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * A native web view pinned to a rectangle of a window's page. The page reports
 * where the view belongs with `place`; the view is hidden until then, whenever
 * `place(null)` is called, and whenever the page that placed it reloads or
 * goes away. It is a child of the window, so it hides and shows with it.
 * `window` returns the host window, or null while there is none.
 */
class PinnedView {
  constructor({ window, webPreferences, webContents = undefined, create = (options) => new WebContentsView(options) }) {
    this.window = window;
    this.webPreferences = webPreferences;
    this.create = create;
    this.popup = null;
    this.popupChanged = null;
    this.rect = null;
    this.view = create({ webPreferences, ...(webContents ? { webContents } : {}) });
    this.host = null;
    this.onHostGone = () => this.place(null);
    this.onHostNavigation = (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.place(null);
    };
    this.view.setVisible(false);
  }

  get webContents() {
    return this.view.webContents;
  }

  attach(host) {
    if (this.host === host) return;
    this.detach();
    this.host = host;
    host.contentView.addChildView(this.view);
    host.webContents.on("did-start-navigation", this.onHostNavigation);
    host.webContents.on("render-process-gone", this.onHostGone);
    host.once("closed", () => { if (this.host === host) this.host = null; });
  }

  detach() {
    const host = this.host;
    this.host = null;
    if (!host || host.isDestroyed()) return;
    host.webContents.removeListener("did-start-navigation", this.onHostNavigation);
    host.webContents.removeListener("render-process-gone", this.onHostGone);
    host.contentView.removeChildView(this.view);
  }

  /** Shows the view over `rect` (CSS pixels of the host page), or hides it when `rect` is null or empty. */
  place(rect) {
    this.rect = rect;
    if (this.popup) {
      this.popup.place(rect);
      this.view.setVisible(false);
      return;
    }
    const host = this.window();
    const bounds = host && !host.isDestroyed() ? scaledBounds(rect, host.webContents.getZoomFactor()) : null;
    if (!bounds) {
      this.view.setVisible(false);
      return;
    }
    this.attach(host);
    this.view.setBounds(bounds);
    this.view.setVisible(true);
  }

  /** A PNG data URL of what the view shows on screen now; null while it is hidden or blank. */
  async snapshot() {
    if (this.popup) return this.popup.snapshot();
    if (!this.view.getVisible() || this.view.webContents.isDestroyed()) return null;
    const image = await this.view.webContents.capturePage();
    return image.isEmpty() ? null : image.toDataURL();
  }

  /**
   * Shows a pop-up this page opened over the page, keeping its opener so a sign-in can report back, and answers the
   * pop-up's contents for Electron. A pop-up opens no others. `changed` runs as the pop-up opens, navigates and closes.
   */
  openPopup(options, changed = () => {}) {
    this.closePopup();
    const popup = new PinnedView({
      window: this.window,
      create: this.create,
      webContents: options.webContents,
      webPreferences: { ...options.webPreferences, partition: this.webPreferences.partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, preload: undefined },
    });
    const contents = popup.webContents;
    this.popup = popup;
    this.popupChanged = changed;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    for (const event of ["page-title-updated", "did-navigate", "did-navigate-in-page"]) contents.on(event, changed);
    contents.once("destroyed", () => {
      if (this.popup !== popup) return;
      this.popup = null;
      popup.detach();
      this.place(this.rect);
      changed();
    });
    this.place(this.rect);
    changed();
    return contents;
  }

  /** The pop-up over this page as the panel names it, or null. */
  get popupState() {
    const contents = this.popup?.webContents;
    return contents && !contents.isDestroyed() ? { title: contents.getTitle(), url: contents.getURL() } : null;
  }

  closePopup() {
    const popup = this.popup;
    if (!popup) return;
    this.popup = null;
    popup.destroy();
    this.place(this.rect);
    this.popupChanged?.();
  }

  destroy() {
    const popup = this.popup;
    this.popup = null;
    popup?.destroy();
    this.detach();
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
  }
}

/**
 * The session's browser: one native web view per tab, on pages a session's
 * sandbox serves. A page is entered through a single-use link the platform
 * mints for this person; the view may then move only within that port's
 * origin. Anything else opens in the default browser.
 */
class SessionBrowser {
  constructor({ api, window, notify, openOutside, createView, now = () => Date.now(), partition = PARTITION, reachFor = () => null }) {
    this.partition = partition;
    this.reachFor = reachFor;
    this.api = api;
    this.window = window;
    this.notify = notify;
    this.openOutside = openOutside;
    this.createView = createView ?? ((options) => new PinnedView(options));
    this.now = now;
    this.tabs = new Map();
    this.shown = null;
    this.prepared = false;
  }

  prepare() {
    if (this.prepared) return;
    this.prepared = true;
    const partition = session.fromPartition(this.partition);
    partition.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    partition.setPermissionCheckHandler(() => false);
    partition.webRequest.onBeforeRequest((details, answer) => answer({ cancel: namesThisMac(details.url) }));
    partition.webRequest.onHeadersReceived((details, answer) => {
      if (details.resourceType === "mainFrame") {
        const tab = [...this.tabs.values()].find((entry) => entry.view.webContents.id === details.webContentsId);
        const header = Object.entries(details.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === "x-port-state");
        if (tab) tab.portState = header?.[1]?.[0] ?? null;
      }
      answer({});
    });
  }

  portPath(sessionId, port) {
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That session has no browser.");
    if (!Number.isInteger(port) || port < PORT_MIN || port > PORT_MAX) throw refuse("invalid_port", `Port ${port} cannot be opened.`);
    return `/sessions/${encodeURIComponent(sessionId)}/ports/${port}`;
  }

  /** The ports the session already exposes, and whether its agent can load a public page in a browser of its own. */
  async ports(sessionId) {
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That session has no browser.");
    const base = `/sessions/${encodeURIComponent(sessionId)}`;
    const [{ ports }, agentBrowses] = await Promise.all([
      this.api.request("GET", `${base}/ports`),
      this.api.request("GET", base)
        .then(({ session: summary }) => this.api.request("GET", `/agents/${encodeURIComponent(summary.agentId)}`))
        .then(({ agent }) => Array.isArray(agent?.capabilities) && agent.capabilities.includes(REMOTE_BROWSER_CAPABILITY))
        .catch(() => false),
    ]);
    return {
      agentBrowses,
      ports: (ports ?? []).flatMap((entry) => (portOrigin(entry.url) ? [{ port: entry.port, shared: entry.visibility === "public" }] : [])),
    };
  }

  /** Exposes a port to this person and mints the link that admits a browser to it. */
  async admit(sessionId, port, path) {
    const portPath = this.portPath(sessionId, port);
    if (!validTarget(port, path)) throw refuse("invalid_path", "That address is too long to open.");
    const exposed = await this.api.request("PUT", portPath, {});
    const origin = portOrigin(exposed.url);
    if (!origin) throw refuse("bad_address", "The port's address looks wrong.");
    const grant = await this.api.request("POST", `${portPath}/grants`, { path });
    if (typeof grant.url !== "string" || !grant.url.startsWith(`${origin}/`)) throw refuse("bad_address", "The port's address looks wrong.");
    return { origin, url: grant.url };
  }

  report(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const contents = tab.view.webContents;
    const path = pathWithin(tab.origin, contents.getURL());
    const title = (tab.external || path) && !tab.problem ? contents.getTitle() : "";
    this.notify("browser:state", {
      tabId: id,
      sessionId: tab.sessionId,
      port: tab.port,
      ...(tab.external ? { url: contents.getURL() } : {}),
      path: path && !path.startsWith("/__ast/") ? path : tab.path,
      title: title.startsWith(tab.origin.replace(/^https:\/\//, "")) ? "" : title,
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      loading: contents.isLoading(),
      ready: tab.ready,
      problem: tab.problem,
      popup: tab.view.popupState ?? null,
    });
  }

  settle(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    if (tab.external) { tab.ready = true; tab.problem = null; this.report(id); return; }
    const state = tab.portState;
    tab.ready = true;
    if (state === "none" || state === "expired") {
      const now = this.now();
      if (remintAllowed(tab.remints, now)) {
        tab.remints.push(now);
        void this.load(id, tab.path).catch((error) => this.fail(id, error));
        return;
      }
      tab.problem = { kind: "signed-out", message: "The browser stopped asking for a new link. Reconnect to try once more." };
    } else if (state === "not-answering") {
      tab.problem = { kind: "not-answering", message: `Nothing is listening on port ${tab.port} yet. Ask the agent to start it, then try again.` };
    } else if (state && Object.hasOwn(PROBLEMS, state)) {
      tab.problem = { kind: state, message: PROBLEMS[state] };
    } else {
      tab.problem = null;
    }
    this.report(id);
  }

  fail(id, error) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.retirePick(tab);
    tab.ready = true;
    tab.problem = { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    this.report(id);
  }

  wire(id, tab) {
    const contents = tab.view.webContents;
    const leave = (event, url) => {
      if (tab.external ? publicWebUrl(url) : pathWithin(tab.origin, url) !== null) return;
      event.preventDefault();
      if (!tab.external) this.elsewhere(id, url, false);
    };
    contents.on("will-navigate", leave);
    contents.on("will-redirect", leave);
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (opensAsPopup({ url, disposition }) && (!tab.external || publicWebUrl(url))) return { action: "allow", createWindow: (options) => tab.view.openPopup(options, () => this.report(id)) };
      if (tab.external && publicWebUrl(url)) void contents.loadURL(url).catch((error) => this.fail(id, error));
      else if (!tab.external) this.elsewhere(id, url, true);
      return { action: "deny" };
    });
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame) this.retirePick(tab);
    });
    contents.on("did-start-loading", () => this.report(id));
    contents.on("did-stop-loading", () => this.report(id));
    contents.on("page-title-updated", () => this.report(id));
    contents.on("did-navigate", (_event, url) => {
      this.retirePick(tab);
      const path = pathWithin(tab.origin, url);
      if (path && !path.startsWith("/__ast/")) tab.path = path;
      this.settle(id);
    });
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame) this.retirePick(tab);
      const path = isMainFrame ? pathWithin(tab.origin, url) : null;
      if (path) tab.path = path;
      this.report(id);
    });
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.fail(id, new Error("This page didn't load. Check the address, then reload."));
    });
    contents.on("render-process-gone", () => this.fail(id, new Error("The page stopped unexpectedly.")));
  }

  elsewhere(id, url, newTab) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const within = pathWithin(tab.origin, url);
    const target = within !== null ? { port: tab.port, path: within } : loopbackTarget(url);
    if (target) this.notify("browser:request", { tabId: id, sessionId: tab.sessionId, ...target, newTab });
    else if (!namesThisMac(url)) this.openOutside(url);
  }

  async load(id, path) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.retirePick(tab);
    const entry = await this.admit(tab.sessionId, tab.port, path);
    if (this.tabs.get(id) !== tab) return;
    tab.origin = entry.origin;
    tab.path = path;
    tab.portState = null;
    await tab.view.webContents.loadURL(entry.url).catch((error) => {
      if (error?.code !== "ERR_ABORTED") throw error;
    });
  }

  prepareWebsite() { guardSession(session.fromPartition(PERSONAL_PARTITION), this.reachFor); }

  /** Opens an explicitly requested public website with the person's imported browser logins. */
  async openWebsite({ tabId, sessionId, url }) {
    const target = publicWebUrl(url);
    if (!TAB_ID.test(String(tabId)) || !SESSION_ID.test(String(sessionId)) || !target) throw refuse("invalid_address", "Enter a public website address.");
    this.prepareWebsite();
    let tab = this.tabs.get(tabId);
    if (tab && !tab.external) { this.close({ tabId }); tab = null; }
    if (!tab) {
      if (this.tabs.size >= TAB_LIMIT) this.close({ tabId: this.tabs.keys().next().value });
      tab = { view: this.createView({ window: this.window, webPreferences: { partition: PERSONAL_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } }),
        sessionId: String(sessionId), external: true, port: null, path: "/", origin: new URL(target).origin, problem: null, ready: false, remints: [], pickEpoch: 0, pendingPick: null };
      this.tabs.set(tabId, tab);
      this.wire(tabId, tab);
    }
    tab.sessionId = String(sessionId);
    tab.origin = new URL(target).origin;
    tab.ready = false; tab.problem = null;
    try { await tab.view.webContents.loadURL(target); this.settle(tabId); }
    catch (error) { this.fail(tabId, error); throw error; }
  }

  /** The person's public pages, for the existing login synchronizer's localStorage capture. */
  pages() { return [...this.tabs.values()].filter(tab => tab.external).flatMap(tab => [tab.view.webContents, tab.view.popup?.webContents].filter(Boolean)); }

  /** Opens a page of the session's sandbox in a tab, making the tab's view when it has none. */
  async open({ tabId, sessionId, port, path = "/", url }) {
    if (url !== undefined) return this.openWebsite({ tabId, sessionId, url });
    if (!TAB_ID.test(String(tabId))) throw refuse("invalid_tab", "That tab cannot be opened.");
    this.portPath(sessionId, port);
    if (!validTarget(port, path)) throw refuse("invalid_path", "That address is too long to open.");
    this.prepare();
    let tab = this.tabs.get(tabId);
    if (tab?.external) { this.close({ tabId }); tab = null; }
    if (!tab) {
      if (this.tabs.size >= TAB_LIMIT) this.close({ tabId: this.tabs.keys().next().value });
      tab = {
        view: this.createView({ window: this.window, webPreferences: { partition: this.partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } }),
        sessionId: String(sessionId), port, path, origin: "", portState: null, problem: null, ready: false, remints: [], pickEpoch: 0, pendingPick: null,
      };
      this.tabs.set(tabId, tab);
      this.wire(tabId, tab);
    }
    Object.assign(tab, { sessionId: String(sessionId), port, path, problem: null, ready: false, remints: [] });
    try {
      await this.load(tabId, path);
    } catch (error) {
      this.fail(tabId, error);
      throw error;
    }
  }

  /** Shows one tab's view over a rectangle of the page and hides every other; a null tab or rectangle hides them all. */
  place({ tabId = null, bounds = null }) {
    for (const [id, tab] of this.tabs) tab.view.place(id === tabId ? bounds : null);
    this.shown = bounds ? tabId : null;
  }

  command({ tabId, command }) {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const contents = tab.view.webContents;
    this.retirePick(tab);
    if (command === "back") contents.navigationHistory.goBack();
    else if (command === "forward") contents.navigationHistory.goForward();
    else if (command === "reload") contents.reload();
    else if (command === "stop") contents.stop();
  }

  closePopup({ tabId }) {
    this.tabs.get(tabId)?.view.closePopup();
  }

  close({ tabId }) {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    this.retirePick(tab);
    this.tabs.delete(tabId);
    tab.view.destroy();
  }

  closeAll() {
    for (const tabId of [...this.tabs.keys()]) this.close({ tabId });
  }

  /** Closes every tab and forgets the admissions this person's pages were given. */
  signedOut() {
    this.closeAll();
    if (this.prepared) void session.fromPartition(this.partition).clearStorageData().catch(() => {});
  }

  /** Opens a sandbox page in the person's own browser, through a link minted for that visit. */
  async openInBrowser({ sessionId, port, path = "/" }) {
    const entry = await this.admit(String(sessionId), port, path);
    await requireExternalOpen(this.openOutside, entry.url);
  }

  /** Opens a port to anyone holding its address, or closes it to its owner again; answers the address while it is open. */
  async share({ sessionId, port, shared }) {
    const exposed = await this.api.request("PUT", this.portPath(sessionId, port), { visibility: shared ? "public" : "private" });
    const origin = portOrigin(exposed.url);
    if (!origin || (exposed.visibility === "public") !== Boolean(shared)) throw refuse("bad_address", "The port's address looks wrong.");
    return { address: shared ? origin : null };
  }

  /**
   * Lets the person point at part of a tab's page; resolves to the selection
   * (an element or a dragged area) named by the page's loopback address, or
   * null when they press Escape or the pick is cancelled. Navigation and tab
   * closure settle a pending request without waiting for the departing page.
   */
  async pick({ tabId }) {
    const tab = this.tabs.get(tabId);
    if (!tab || !tab.ready || tab.problem) throw refuse("no_page", "There is no page to comment on.");
    this.retirePick(tab);
    const epoch = tab.pickEpoch;
    const pageUrl = `http://localhost:${tab.port}${tab.path}`;
    return new Promise((resolve) => {
      const pending = { resolve };
      tab.pendingPick = pending;
      const finish = (picked) => {
        if (tab.pendingPick !== pending) return;
        const selection = this.tabs.get(tabId) === tab && tab.pickEpoch === epoch ? readSelection(picked, pageUrl) : null;
        const complete = pending.resolve;
        tab.pendingPick = null;
        pending.resolve = null;
        complete(selection);
      };
      try {
        Promise.resolve(tab.view.webContents.executeJavaScript(pickerSource(), true)).then(finish).catch(() => finish(null));
      } catch {
        finish(null);
      }
    });
  }

  retirePick(tab) {
    tab.pickEpoch++;
    const pending = tab.pendingPick;
    tab.pendingPick = null;
    if (!pending) return;
    const complete = pending.resolve;
    pending.resolve = null;
    complete(null);
  }

  cancelPick({ tabId }) {
    const tab = this.tabs.get(tabId);
    if (tab) this.retirePick(tab);
    const contents = tab?.view.webContents;
    if (contents && !contents.isDestroyed()) void contents.executeJavaScript(cancelSource(), true).catch(() => {});
  }

  /** Sends the comments a person left on pages of a session to its agent, as the web preview does. */
  async annotate({ sessionId, annotations, request, timezone }) {
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That session has no browser.");
    if (Array.isArray(annotations) && annotations.length > COMMENT_LIMIT) throw refuse("too_many_comments", `Send up to ${COMMENT_LIMIT} comments at a time. Your comments have not been sent.`);
    const batch = (Array.isArray(annotations) ? annotations : []).map((entry) => ({
      text: String(entry?.text ?? "").slice(0, 4000),
      selections: (Array.isArray(entry?.selections) ? entry.selections : []).map((selection) => readSelection(selection, typeof selection?.pageUrl === "string" ? selection.pageUrl.slice(0, 2048) : "")).filter(Boolean),
    })).filter((entry) => entry.selections.length > 0);
    if (batch.length === 0) throw refuse("no_comments", "Add a comment first.");
    return this.api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/annotations`, {
      annotations: batch, request: String(request ?? "").slice(0, 8000), requestId: crypto.randomUUID(), ...(timezone ? { timezone } : {}),
    });
  }

  /** What a tab shows on screen now, as a PNG data URL; null while it is hidden. */
  snapshot({ tabId }) {
    return this.tabs.get(tabId)?.view.snapshot() ?? null;
  }
}

/** Registers the session browser's handlers; returns the browser so the app can close its views on sign-out. */
function register({ handle, api, authorized, sendToPage, window, openOutside, partition = PARTITION, reachFor }) {
  const browser = new SessionBrowser({ api, window, notify: sendToPage, openOutside, partition, reachFor });
  handle("browser:pick", ({ tabId }) => browser.pick({ tabId }));
  handle("browser:cancel-pick", ({ tabId }) => browser.cancelPick({ tabId }));
  handle("browser:annotate", ({ sessionId, annotations, request }) => authorized(() => browser.annotate({ sessionId, annotations, request, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })));
  handle("browser:ports", ({ sessionId }) => authorized(() => browser.ports(sessionId)));
  handle("browser:open", ({ tabId, sessionId, port, path, url }) => authorized(() => browser.open({ tabId, sessionId, port: Number(port), path, url })));
  handle("browser:place", ({ tabId, bounds }) => browser.place({ tabId: tabId ?? null, bounds: bounds ?? null }));
  handle("browser:command", ({ tabId, command }) => browser.command({ tabId, command }));
  handle("browser:close", ({ tabId }) => browser.close({ tabId }));
  handle("browser:close-popup", ({ tabId }) => browser.closePopup({ tabId }));
  handle("browser:open-outside", ({ sessionId, port, path }) => authorized(() => browser.openInBrowser({ sessionId, port: Number(port), path })));
  handle("browser:share", ({ sessionId, port, shared }) => authorized(() => browser.share({ sessionId, port: Number(port), shared: shared === true })));
  handle("browser:snapshot", ({ tabId }) => browser.snapshot({ tabId }));
  return browser;
}

module.exports = { publicWebUrl, PARTITION, PinnedView, SessionBrowser, opensAsPopup, register, portOrigin, validTarget, pathWithin, loopbackTarget, namesThisMac, remintAllowed, scaledBounds };

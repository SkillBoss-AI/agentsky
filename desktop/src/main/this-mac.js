"use strict";

const { dialog, net } = require("electron");
const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const { macName } = require("./mac-name");
const path = require("node:path");
const { MachineLink } = require("./machine-link");
const { handleMcpRequest } = require("./local-tools/mcp-server");
const browserTools = require("./local-tools/browser-tools");
const { BROWSER_ROOT, classifyTarget } = require("./browser-shell");
const screenTools = require("./local-tools/screen-tools");
const { SCREEN_LABEL, SCREEN_ROOT } = require("./screen-shell");
const hostTools = require("./local-tools/host-tools");
const chatTools = require("./local-tools/chat-tools");
const folderTools = require("./local-tools/tools");

const { HOST_ROOT, HOST_LABEL } = hostTools;
const { requiredAction } = require("./mac-automation-policy");

const { isProtectedRoot, protectedPathsWithin } = require("./local-tools/protected-paths");
const { AGENT_NAMES } = require("./local-tools/agent-runs");

const CONFIRM_TIMEOUT_MS = 120_000;
const EXECUTION_RESERVE_MS = 40_000;
const RESULT_WAIT_RESERVE_MS = 20_000;
const BROWSER_LABEL = "Browser";
const CHROME_ROOT = "chrome:";
const CHROME_LABEL = "Chrome tab";
const SOLE_MEMBER_TTL_MS = 60_000;

let stateFile = null;

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return {};
  }
}

function replaceState(next) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(next), { mode: 0o600 });
  fs.chmodSync(stateFile, 0o600);
  return next;
}

/** Forgets this Mac's registration (machine id and connect token); mounts recorded for it go with it.
 * The id stays as `replaces`, so the next registration can retire one this Mac could not revoke itself. */
function clearRegistration() {
  const { machineId, name: _name, ownerId: _ownerId, token: _token, sealed: _sealed, plain: _plain, mounts: _mounts, ...rest } = readState();
  replaceState(machineId ? { ...rest, replaces: machineId } : rest);
}

/** The path itself, or the closest parent that exists: a file about to be created is judged by the folder it lands in. */
function nearestExisting(file) {
  for (let current = file; ; current = path.dirname(current)) {
    try {
      fs.lstatSync(current);
      return current;
    } catch (error) {
      if (error?.code !== "ENOENT" || current === path.dirname(current)) return current;
    }
  }
}

function savedToken(state) {
  return typeof state.token === "string" && state.token ? state.token : null;
}

/**
 * This Mac as an MCP server for the person's own cloud sessions: a folder the
 * person hands over becomes a mount the pod reaches through the platform's
 * relay. The app registers the Mac once per signed-in account through the
 * public API with the app's own token, keeps the connect token it gets back
 * in `this-mac.json` under the app's data directory, and long-polls the relay
 * with it while signed in. Changes in a lent folder go ahead; the screen and
 * another site in the agent's browser are confirmed on this Mac first.
 *
 * `api` is the app's public-API client (the person's token), `apiBase` the
 * `/v1` base it uses, `owner` names the signed-in account (null when signed
 * out), `confirmWith` shows one change and answers true to allow it, and
 * `stateFile` is where the registration is kept. `agentRuns`, when given, is
 * the `LocalAgentRuns` that lets a session start the person's own Claude Code
 * or Codex in a mounted folder; its runs end with their mount.
 * `openBrowserWindow` with `browserReaches` (the browser-use device plugin's
 * `browser-use.reach@1`; without it there is no browser to lend), when
 * given, opens the visible window a browser reach drives
 * (`{ label, reachFor }` → the window shell `BrowserReach` takes).
 * `openScreenIndicator` (`{ label }` → the indicator `ScreenReach` takes)
 * with `screenDriver` and `createScreenReach` (both from the computer-use device plugin, absent
 * when it is not installed) make a screen reach possible, and `screenAllowed`
 * answers whether the person turned it on in Settings; it is off unless they
 * did. `confirmWith` may answer "always" for an app on the screen (Always
 * allow). `screenApps` holds the apps the person always allows, which do not
 * ask again. `screenLog(entry)`, when given, records every screen call,
 * answer and end with the chat it belongs to (`chatId`).
 * A caller can also ask this Mac for a folder, the browser or the screen
 * (`answerReach`): the person answers in the folder picker or in a question
 * `confirmWith` shows (`{ reach, reason }`), and `presentWindow`, when given,
 * brings the app's window forward and returns it for the picker.
 * `host`, when given, is the app's own functions behind its local chats, call
 * notes, uploads, saves, local git, WeChat reader, local sync and setup scan
 * (see `local-tools/host-tools.js`): a caller may then ask for "host", and a
 * grant lends them to that task; every change is confirmed per call, and the
 * reach ends with the app, like the browser and the screen.
 * `chrome`, when given, is the `ChromeBridge` to the person's own Chrome: a
 * tab they pick is lent as a browser reach (`openChromeTab`), relayed as a
 * browser mount, whose every site asks first (`confirmWith` with root
 * "chrome:", answering "always" for Always allow on this site) unless
 * `chromeSites` already holds it.
 * `teammateAccess`, when given, is the `MacTeammateAccess` that says what a
 * workspace teammate's agents may do here, and `teammateActivity` the
 * `MacTeammateActivity` that records every such action; a teammate's call
 * runs only with both, and `confirmWith` is then also asked `{ teammate, tool,
 * target, action }`, answering true only for Allow once.
 */
class ThisMac extends EventEmitter {
  constructor({ api, apiBase, appVersion, owner, confirmWith, stateFile: file, agentRuns = null, macOnly = () => false, fetch: fetchImpl = (url, init) => net.fetch(url, init), openBrowserWindow = null, browserReaches = null, openScreenIndicator = null, screenDriver = null, createScreenReach = null, screenAllowed = () => false, screenApps = null, screenLog = null, presentWindow = null, host = null, chats = null, remoteControl = null, chrome = null, offerChromeSetup = null, chromeSites = null, automationPolicy = null, automationAdmin = null, deviceAdministration = null, afterAcknowledgedAction = null, computerUseRecords = null, onBrowser = () => {}, teammateAccess = null, teammateActivity = null }) {
    super();
    this.computerUseRecords = computerUseRecords;
    stateFile = file;
    this.api = api;
    this.apiBase = apiBase;
    this.appVersion = appVersion;
    this.owner = owner;
    this.confirmWith = confirmWith;
    this.grants = new Map();
    this.fetch = fetchImpl;
    this.macOnly = macOnly;
    this.agentRuns = agentRuns;
    this.pending = new Map();
    this.rootDescriptors = new Map();
    this.browsers = new Map();
    this.asking = new Map();
    this.creatingBrowsers = 0;
    this.openBrowserWindow = browserReaches ? openBrowserWindow : null;
    this.browserReaches = browserReaches;
    this.onBrowser = onBrowser;
    this.chrome = browserReaches ? chrome : null;
    this.offerChromeSetup = offerChromeSetup;
    this.chromeSites = chromeSites;
    this.chromeSites?.on?.("revoked", origin => {
      for (const grant of this.grants.values()) grant.origins.delete(origin);
      for (const item of [...this.pending.values()]) if (item.root === CHROME_ROOT && item.origin === origin) item.settle(false);
    });
    this.screens = new Map();
    this.creatingScreens = 0;
    this.soleMember = new Map();
    this.openScreenIndicator = openScreenIndicator;
    this.screenLog = screenLog;
    this.screenDriver = screenDriver;
    this.createScreenReach = createScreenReach;
    this.screenAllowed = screenAllowed;
    this.screenApps = screenApps;
    this.presentWindow = presentWindow;
    this.host = host;
    this.automationPolicy = automationPolicy;
    this.automationAdmin = automationAdmin;
    this.deviceAdministration = deviceAdministration;
    this.automationMounts = new Map();
    this.cancelledAutomationMounts = new Set();
    this.automationPolicy?.on?.("changed", () => this.cancelAutomationMounts());
    this.teammateAccess = teammateAccess;
    this.teammateActivity = teammateActivity;
    this.teammateAccess?.on?.("changed", () => { this.cancelAutomationMounts(); void this.publishTeammates(); });
    this.teammateAccess?.on?.("published", () => { void this.publishTeammates(); });
    this.chats = chats;
    this.remoteControl = remoteControl;
    this.hosts = new Set();
    this.creatingHosts = 0;
    this.operations = Promise.resolve();
    this.generation = 0;
    this.link = new MachineLink({
      handle: (request, mount, meta) => this.answer(request, mount, meta),
      afterAcknowledgedAction,
      reach: () => this.reachReport(),
      handleReach: (request, authorization) => this.answerReach(request, authorization),
    });
    this.link.on("teammate-access", () => { void this.publishTeammates(); });
    this.link.on("teammates-ended", (ended) => this.endTeammates(ended));
    this.link.on("mounts", (mounts) => {
      this.reconcileMounts(mounts);
      this.reconcileBrowsers(mounts);
      this.reconcileScreens(mounts);
      this.reconcileHosts(mounts);
    });
    for (const event of ["open", "close", "error"]) this.link.on(event, (payload) => {
      if (event === "open") {
        this.restoreMountDescriptors();
        void this.ensureChatsMount().catch(() => undefined);
      }
      if (event === "error" && payload?.code === "unauthorized") {
        this.invalidateConnection(true);
      }
      this.emit("link", event, payload);
      this.emit("changed", this.status());
    });
  }

  /** Whether an agent is acting in one of the browser windows right now (or just was). */
  browserActing() {
    return [...this.browsers.values()].some(({ reach }) => reach.isActing());
  }

  /** The pages of the browser windows the person has open, for reading a site's localStorage; lent Chrome tabs use a separate private capture bound to their authorized session. */
  browserPages() {
    return [...this.browsers.values()].filter(({ kind }) => kind !== "chrome").flatMap(({ reach }) => reach.pages()).filter((page) => page && !page.isDestroyed?.());
  }

  /** The addresses open in the person's browser windows that are free or lent to this chat; a window lent to another chat and a lent Chrome tab stay out. */
  browserTabUrls(chatId) {
    return [...this.browsers.values()]
      .filter((entry) => entry.kind !== "chrome" && (entry.chatId === null || entry.chatId === String(chatId)))
      .flatMap(({ reach }) => reach.pages()).filter((page) => page && !page.isDestroyed?.()).map((page) => page.getURL());
  }

  /** What the app shows: whether the link is up, this Mac's id, the live folders, the browser and screen reaches, whether a screen reach is turned on, and the changes waiting on the person. */
  status() {
    const state = readState();
    return {
      status: this.link.status,
      machineId: state.machineId ?? null,
      mounts: [...this.link.mounts.values()].filter((mount) => mount.root !== BROWSER_ROOT && mount.root !== SCREEN_ROOT && mount.root !== chatTools.CHATS_ROOT).map((mount) => ({ id: mount.id, root: mount.root, label: mount.label, ...(mount.root.startsWith("/") ? { chatId: state.mounts?.[mount.id]?.chatId ?? null } : {}) })),
      browsers: [...this.browsers.entries()].map(([id, entry]) => ({ id, kind: entry.kind ?? "window", label: entry.reach.label, chatId: entry.chatId, ...(entry.sessionId && !entry.loginInvalidated ? { sessionId: entry.sessionId } : {}), state: entry.reach.state, url: entry.reach.currentUrl(), title: entry.reach.page?.getTitle() ?? "" })),
      screens: [...this.screens.entries()].map(([id, entry]) => ({ id, label: entry.reach.label, chatId: entry.chatId, state: entry.reach.state, ...entry.reach.counts() })),
      screenAllowed: this.screenAllowed() === true,
      pending: this.list(),
      asking: [...this.asking.values()],
    };
  }

  async currentOwner() {
    const owner = this.owner();
    if (!owner) throw new Error("sign_in");
    return owner;
  }

  async ensureRegistered() {
    let generation = this.generation;
    const ownerId = await this.currentOwner();
    const checkContext = () => {
      if (generation !== this.generation || this.owner() !== ownerId) {
        throw Object.assign(new Error("The signed-in account changed. Try again."), { code: "account_changed" });
      }
    };
    checkContext();
    const state = readState();
    const token = savedToken(state);
    if (token && state.machineId && state.ownerId === ownerId) return { machineId: state.machineId, token, ownerId };
    if (token && state.machineId && typeof state.ownerId === "string" && state.ownerId.includes("@") && /^[A-Za-z0-9_-]+$/.test(ownerId)) {
      const response = await this.machineFetch(token, "/me");
      checkContext();
      const trusted = response.ok ? await response.json() : null;
      checkContext();
      if (trusted?.machine_id !== state.machineId || trusted?.authorization?.machineId !== state.machineId || trusted?.authorization?.ownerId !== ownerId) throw requiredAction("Reconnect this Mac with its original account before migrating its authorization.");
      replaceState({ ...readState(), ownerId });
      return { machineId: state.machineId, token, ownerId };
    }
    if (token || state.machineId || state.ownerId) {
      this.invalidateConnection(true);
      generation = this.generation;
    }
    const { replaces } = readState();
    let body;
    try {
      body = await this.api.request("POST", "/desktop/machines", { name: macName(), ...(replaces ? { replaces } : {}) });
    } catch (error) {
      checkContext();
      throw error;
    }
    checkContext();
    const machineId = body?.machine?.id;
    const connectToken = body?.connect_token;
    if (typeof machineId !== "string" || typeof connectToken !== "string") throw new Error("register failed: the platform answered without a machine");
    const { replaces: _replaced, ...kept } = readState();
    replaceState({ ...kept, machineId, name: body.machine.name, ownerId, token: connectToken });
    return { machineId, token: connectToken, ownerId };
  }

  get desktopBase() {
    return `${this.apiBase}/desktop`;
  }

  async machineFetch(token, pathname, init = {}) {
    return this.fetch(`${this.desktopBase}${pathname}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    });
  }

  /**
   * The Macs registered on the account, as Settings lists them: name, whether
   * it is polling the platform now, when it was last seen and registered, whether it is this
   * Mac, and the folders it has lent (browser, screen and app reaches are not
   * folders and are not listed).
   */
  async machines() {
    const body = await this.api.request("GET", "/desktop/machines");
    const own = readState().machineId ?? null;
    return (Array.isArray(body?.machines) ? body.machines : []).filter((machine) => typeof machine?.id === "string").map((machine) => ({
      id: machine.id,
      // A Mac registered under its network name lost the apostrophe in "Ana's MacBook"; a name set on purpose stays.
      name: machine.id === own && machine.name === os.hostname().replace(/\.local$/, "") ? macName() : typeof machine.name === "string" && machine.name ? machine.name : "Mac",
      online: machine.online === true,
      lastSeenAt: typeof machine.last_seen_at === "string" ? machine.last_seen_at : null,
      createdAt: typeof machine.created_at === "string" ? machine.created_at : null,
      thisMac: machine.id === own,
      mounts: (Array.isArray(machine.mounts) ? machine.mounts : [])
        .filter((mount) => typeof mount?.id === "string" && (mount.kind === undefined || mount.kind === "folder"))
        .map((mount) => ({ id: mount.id, label: typeof mount.label === "string" ? mount.label : "", root: typeof mount.root === "string" ? mount.root : null })),
    }));
  }

  /** Revokes a folder lent by any of the person's Macs; one of this Mac's own is also let go of here. */
  async removeMachineMount(id) {
    if (!/^dmt_[A-Za-z0-9]+$/.test(String(id))) throw new Error("invalid mount");
    if (this.link.mounts.has(id)) return this.revokeMount(id);
    await this.api.request("DELETE", `/desktop/mounts/${encodeURIComponent(id)}`);
    this.emit("changed", this.status());
    return true;
  }

  /** Revokes a Mac on the account; this Mac forgets its own registration when it is the one revoked. */
  async revokeMachine(id, { context, forget = true } = {}) {
    if (!/^mac_[A-Za-z0-9]+$/.test(String(id))) throw new Error("invalid machine");
    await this.api.request("DELETE", `/desktop/machines/${encodeURIComponent(id)}`, undefined, context);
    if (forget) {
      if (readState().machineId === id) this.invalidateConnection(true);
      this.emit("changed", this.status());
    }
    return true;
  }

  /** Immediately forgets local reach and revokes only this captured account's
   * current registration. The bounded remote result never touches later sign-in. */
  async revokeOwnRegistration({ ownerId, bearerToken } = {}, waitMs = 5000) {
    const saved = readState();
    const registered = this.link.authorization;
    const ownsRegistration = typeof ownerId === "string" && ownerId === this.owner()
      && (saved.ownerId === ownerId || registered?.ownerId === ownerId && registered.machineId === saved.machineId);
    this.invalidateConnection(true);
    if (!saved.machineId) return { status: "not_registered" };
    if (!ownsRegistration || !/^mac_[A-Za-z0-9]+$/.test(saved.machineId)) return { status: "unconfirmed", reason: "owner_mismatch" };
    if (typeof bearerToken !== "string" || !bearerToken) return { status: "unconfirmed", reason: "no_token" };
    if (waitMs <= 0) return { status: "unconfirmed", reason: "timeout" };
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve({ status: "unconfirmed", reason: "timeout" }); }, waitMs);
    });
    const work = this.revokeMachine(saved.machineId, { forget: false, context: { bearerToken, workspace: null, signal: controller.signal } })
      .then(() => controller.signal.aborted ? { status: "unconfirmed", reason: "timeout" } : { status: "confirmed" })
      .catch((error) => ({ status: "unconfirmed", reason: controller.signal.aborted ? "timeout" : error?.code === "unreachable" ? "unreachable" : "request_failed" }));
    try { return await Promise.race([work, timeout]); }
    finally { clearTimeout(timer); }
  }

  serialize(operation) {
    const running = this.operations.catch(() => undefined).then(operation);
    this.operations = running.catch(() => undefined);
    return running;
  }

  connectParams(token) {
    return { baseUrl: this.desktopBase, token, app: { version: this.appVersion, os: `macOS ${os.release()}` } };
  }

  connect() {
    return this.serialize(async () => {
      if (this.macOnly()) return false;
      try {
        const registration = await this.ensureRegistered();
        if (this.link.isConnectedTo(this.desktopBase, registration.token)) return true;
        this.invalidateConnection(false);
        this.link.connect(this.connectParams(registration.token));
        return true;
      } catch (error) {
        if (error?.code === "account_changed") return false;
        this.invalidateConnection(false);
        if (error instanceof Error && error.message === "sign_in") return false;
        throw error;
      }
    });
  }

  disconnect() {
    this.invalidateConnection(false);
  }

  invalidateConnection(clear) {
    this.generation += 1;
    this.automationPolicy?.invalidate();
    this.teammateAccess?.invalidate();
    this.grants.clear();
    for (const item of [...this.pending.values()]) item.settle(false);
    this.agentRuns?.cancelAll();
    this.link.disconnect();
    this.closeMountDescriptors();
    if (clear) {
      for (const id of [...this.browsers.keys()]) this.dropBrowser(id);
      for (const id of [...this.screens.keys()]) this.dropScreen(id);
      this.hosts.clear();
      clearRegistration();
    }
    this.emit("changed", this.status());
  }

  cancelAutomationMounts() {
    const saved = readState();
    const mounts = { ...(saved.mounts ?? {}) };
    const token = savedToken(saved);
    for (const [id, permit] of this.automationMounts) {
      if (permit.current()) continue;
      if (this.cancelledAutomationMounts.has(id)) continue;
      this.cancelledAutomationMounts.add(id);
      for (const item of [...this.pending.values()]) if (item.mountId === id) item.settle(false);
      this.agentRuns?.cancelMount(id);
      this.hosts.delete(id);
      this.dropBrowser(id);
      this.dropScreen(id);
      const opened = this.rootDescriptors.get(id);
      if (opened) { try { fs.closeSync(opened.fd); } catch {} }
      this.rootDescriptors.delete(id);
      this.link.mounts.delete(id);
      delete mounts[id];
      if (token) void this.machineFetch(token, `/mounts/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => undefined);
    }
    replaceState({ ...saved, mounts });
  }

  openRoot(root, expected) {
    if (isProtectedRoot(root)) throw new Error("That protected folder is never available through This Mac.");
    const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (expected && (String(stat.dev) !== expected.dev || String(stat.ino) !== expected.ino)) {
      fs.closeSync(fd);
      throw new Error("The mounted folder changed on disk. Remove it and choose it again.");
    }
    return { fd, root: path.resolve(root), dev: String(stat.dev), ino: String(stat.ino) };
  }

  closeMountDescriptors() {
    for (const { fd } of this.rootDescriptors.values()) {
      try { fs.closeSync(fd); } catch {}
    }
    this.rootDescriptors.clear();
  }

  reconcileMounts(mounts) {
    for (const id of [...this.grants.keys()]) if (!mounts.has(id)) this.grants.delete(id);
    const gone = [...this.rootDescriptors.keys()].filter((id) => !mounts.has(id));
    for (const id of gone) {
      for (const item of [...this.pending.values()]) if (item.mountId === id) item.settle(false);
      this.agentRuns?.cancelMount(id);
      const opened = this.rootDescriptors.get(id);
      if (opened) {
        try { fs.closeSync(opened.fd); } catch {}
      }
      this.rootDescriptors.delete(id);
    }
    if (gone.length === 0) return;
    const state = readState();
    const saved = { ...(state.mounts ?? {}) };
    for (const id of gone) delete saved[id];
    replaceState({ ...state, mounts: saved });
    this.emit("mounts", [...this.rootDescriptors.keys()]);
    this.emit("changed", this.status());
  }

  async mountStillLive(id) {
    const token = savedToken(readState());
    if (!token) return false;
    try {
      const res = await this.machineFetch(token, "/me");
      if (res.status === 401) {
        this.invalidateConnection(true);
        return false;
      }
      if (!res.ok) return false;
      const mounts = (await res.json()).mounts ?? [];
      const live = mounts.some((mount) => mount.id === id);
      if (!live) this.reconcileMounts(new Map(mounts.map((mount) => [mount.id, mount])));
      return live;
    } catch {
      return false;
    }
  }

  restoreMountDescriptors() {
    this.closeMountDescriptors();
    const saved = readState().mounts ?? {};
    for (const mount of this.link.mounts.values()) {
      const expected = saved[mount.id];
      if (!expected || expected.root !== mount.root || expected.automationRevision !== undefined) continue;
      try {
        this.rootDescriptors.set(mount.id, this.openRoot(mount.root, expected));
      } catch (error) {
        this.emit("link", "error", error);
      }
    }
  }

  pickFolder(parent, options = {}) {
    return this.serialize(() => this.pickFolderSerialized(parent, options));
  }

  async pickFolderSerialized(parent, { reachRequestId = null, preauthorizedRoot = null, permit = null, message = "Which folder may this chat's agent work in, live on this Mac?" } = {}) {
    if (preauthorizedRoot && (!permit?.current() || !permit.folderRoots.includes(preauthorizedRoot))) throw requiredAction();
    const picked = preauthorizedRoot ? { canceled: false, filePaths: [preauthorizedRoot] } : await dialog.showOpenDialog(parent ?? undefined, {
      properties: ["openDirectory", "createDirectory"],
      message,
      buttonLabel: "Hand over",
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    if (permit && !permit.current()) throw requiredAction();
    const root = picked.filePaths[0];
    if (permit?.teammate && !permit.pathAllowed(root)) throw requiredAction("That folder is outside what you have approved for yourself.");
    const label = path.basename(root) || root;
    const openedRoot = this.openRoot(root);
    let created = null;
    let committed = false;
    try {
      let registration = await this.ensureRegistered();
      let generation = this.generation;
      if (permit && !permit.current()) throw requiredAction();
      const body = JSON.stringify({ root, label, ...(reachRequestId ? { reach_request_id: reachRequestId } : {}) });
      let res = await this.machineFetch(registration.token, `/machines/${encodeURIComponent(registration.machineId)}/mounts`, {
        method: "POST",
        body,
      });
      if (res.status === 401) {
        this.invalidateConnection(true);
        registration = await this.ensureRegistered();
        generation = this.generation;
        if (permit && !permit.current()) throw requiredAction();
        res = await this.machineFetch(registration.token, `/machines/${encodeURIComponent(registration.machineId)}/mounts`, {
          method: "POST",
          body,
        });
      }
      if (!res.ok) throw Object.assign(new Error(`mount failed: ${res.status}`), { status: res.status });
      const { mount } = await res.json();
      created = { id: mount.id, token: registration.token };
      const currentOwner = await this.currentOwner();
      if (currentOwner !== registration.ownerId || generation !== this.generation || permit && !permit.current()) {
        this.invalidateConnection(true);
        throw new Error("The signed-in account changed while the folder was being added. Choose the folder again.");
      }
      const publicMount = { id: mount.id, root: mount.root, label: mount.label, mcpUrl: mount.mcp_url };
      const state = readState();
      replaceState({ ...state, mounts: { ...(state.mounts ?? {}), [mount.id]: { root, label, dev: openedRoot.dev, ino: openedRoot.ino, ...(permit ? { automationRevision: permit.revision } : {}) } } });
      this.link.mounts.set(mount.id, { id: mount.id, root, label });
      this.rootDescriptors.set(mount.id, openedRoot);
      if (permit) this.automationMounts.set(mount.id, permit);
      committed = true;
      if (this.link.status === "offline") this.link.connect(this.connectParams(registration.token));
      this.emit("changed", this.status());
      return publicMount;
    } catch (error) {
      if (created && !committed) {
        await this.machineFetch(created.token, `/mounts/${encodeURIComponent(created.id)}`, { method: "DELETE" }).catch(() => undefined);
        this.link.mounts.delete(created.id);
        this.rootDescriptors.delete(created.id);
        const state = readState();
        if (state.mounts && created.id in state.mounts) {
          const mounts = { ...state.mounts };
          delete mounts[created.id];
          replaceState({ ...state, mounts });
        }
      }
      if (![...this.rootDescriptors.values()].some((item) => item.fd === openedRoot.fd)) fs.closeSync(openedRoot.fd);
      throw error;
    }
  }

  /** Names a live folder in the chat that borrowed it. */
  assignFolder(id, chatId) {
    const state = readState();
    if (!state.mounts?.[id]) return false;
    replaceState({ ...state, mounts: { ...state.mounts, [id]: { ...state.mounts[id], chatId: String(chatId) } } });
    this.emit("changed", this.status());
    return true;
  }

  revokeMount(id) {
    return this.serialize(() => this.revokeMountSerialized(id));
  }

  async revokeMountSerialized(id) {
    if (!/^dmt_[A-Za-z0-9]+$/.test(id)) throw new Error("invalid mount");
    const registration = await this.ensureRegistered();
    const res = await this.machineFetch(registration.token, `/mounts/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.status === 401) {
      this.invalidateConnection(true);
      throw new Error("sign_in");
    }
    if (!res.ok && res.status !== 404) throw new Error(`revoke failed: ${res.status}`);
    this.agentRuns?.cancelMount(id);
    this.link.mounts.delete(id);
    this.hosts.delete(id);
    const opened = this.rootDescriptors.get(id);
    if (opened) fs.closeSync(opened.fd);
    this.rootDescriptors.delete(id);
    const state = readState();
    const mounts = { ...(state.mounts ?? {}) };
    delete mounts[id];
    replaceState({ ...state, mounts });
    this.emit("changed", this.status());
    return true;
  }

  /**
   * Opens a browser in the right panel for one task and makes it a mount the
   * task's agent drives through the relay. The panel's Stop, closing its last tab,
   * ending it here or the platform revoking the mount ends the reach.
   */
  openBrowser(options = {}) {
    return this.serialize(() => this.openBrowserSerialized(options));
  }

  async openBrowserSerialized({ reachRequestId = null, permit = null, label = BROWSER_LABEL, partition = null } = {}) {
    if (!this.openBrowserWindow) throw new Error("The browser window is not available in this build.");
    return this.lendBrowserMount({ label, reachRequestId, permit, kind: "window", makeReach: (id) => {
      const shell = this.openBrowserWindow({ label, reachFor: (contentsId) => this.reachFor(contentsId), ...(partition ? { partition } : {}) });
      return this.browserReaches.createReach({ id, label, shell });
    } });
  }

  /** Creates a browser mount on the platform and the reach behind it (`makeReach(id)`); the mount is removed again when that fails. */
  async lendBrowserMount({ label, reachRequestId = null, permit = null, kind, makeReach }) {
    this.creatingBrowsers += 1;
    let created = null;
    try {
      let registration = await this.ensureRegistered();
      const create = (current) => {
        if (permit && !permit.current()) throw requiredAction();
        return this.machineFetch(current.token, `/machines/${encodeURIComponent(current.machineId)}/mounts`, {
        method: "POST",
        body: JSON.stringify({ root: BROWSER_ROOT, label, ...(reachRequestId ? { reach_request_id: reachRequestId } : {}) }),
      });
      };
      let res = await create(registration);
      if (res.status === 401) {
        this.invalidateConnection(true);
        registration = await this.ensureRegistered();
        res = await create(registration);
      }
      if (!res.ok) throw Object.assign(new Error("This chat could not use this browser. Try again."), { status: res.status });
      const { mount } = await res.json();
      created = { id: mount.id, token: registration.token };
      if (await this.currentOwner() !== registration.ownerId || permit && !permit.current()) {
        throw new Error("The signed-in account changed while the browser was being opened. Try again.");
      }
      const reach = await makeReach(mount.id);
      if (permit && !permit.current()) { reach.end?.(); throw requiredAction(); }
      if (permit) reach.originAllowed = (origin) => permit.current() && permit.originAllowed?.(origin) === true;
      const entry = { reach, chatId: null, sessionId: null, kind };
      this.browsers.set(mount.id, entry);
      if (permit) this.automationMounts.set(mount.id, permit);
      reach.on("state", () => this.emit("changed", this.status()));
      reach.on("ended", () => { void this.endBrowser(mount.id); });
      this.link.mounts.set(mount.id, { id: mount.id, root: BROWSER_ROOT, label });
      if (this.link.status === "offline") this.link.connect(this.connectParams(registration.token));
      this.emit("changed", this.status());
      return { id: mount.id, root: BROWSER_ROOT, label, mcpUrl: mount.mcp_url };
    } catch (error) {
      if (created && !this.browsers.has(created.id)) {
        await this.machineFetch(created.token, `/mounts/${encodeURIComponent(created.id)}`, { method: "DELETE" }).catch(() => undefined);
      }
      throw error;
    } finally {
      this.creatingBrowsers -= 1;
    }
  }

  /**
   * Lends the tab in front in the person's own Chrome to one task. Refused
   * with code `chrome_setup` while the AgentSky extension is not connected.
   * Its site asks first unless the person always allows it; Cancel on
   * Chrome's own "debugging this browser" bar, closing the tab, Stop here or
   * the platform revoking the mount ends the reach.
   */
  openChromeTab(options) {
    return this.serialize(() => this.openChromeTabSerialized(options));
  }

  /** An agent's `reachRequestId` routes the initial loan through the Mac's permission mode even on a remembered site, with the agent's `reason`. */
  async openChromeTabSerialized({ reachRequestId = null, reason = "" } = {}) {
    if (!this.chrome?.connected()) throw Object.assign(new Error("Add the AgentSky extension to Chrome first."), { code: "chrome_setup" });
    const picked = await this.chrome.activeTab();
    const site = this.browserReaches.siteOf(picked.tab.url);
    const revision = this.chromeSites?.revision?.(site);
    const current = () => revision === this.chromeSites?.revision?.(site);
    if (!site || site === "about:blank") throw new Error("Open the web page you want the agent to use in Chrome first. Agents cannot act on Chrome's own pages.");
    if (reachRequestId || !this.chromeSites?.has(site)) {
      const use = `Use “${picked.tab.title || picked.tab.url}” on ${site}.`;
      const allowed = await Promise.resolve(this.confirmWith({ root: CHROME_ROOT, tool: "use_tab", args: { url: picked.tab.url }, origin: site, preview: reason ? `${use} The agent says: “${reason}”` : use })).catch(() => false);
      if (!allowed || !current()) throw new Error("The Chrome tab was not shared.");
      if (allowed === "always") this.chromeSites?.add(site);
    }
    return this.lendBrowserMount({ label: CHROME_LABEL, reachRequestId, kind: "chrome", makeReach: async (id) => {
      if (!current()) throw new Error("This Chrome site permission was removed. Ask for access again.");
      const shell = await this.chrome.shellFor(picked);
      if (!current()) { shell.close?.(); throw new Error("This Chrome site permission was removed. Ask for access again."); }
      const reach = this.browserReaches.createChromeTabReach({ id, label: CHROME_LABEL, shell, sites: this.chromeSites });
      reach.allowSite(site);
      return reach;
    } });
  }

  /** Refuses comparison while this chat still borrows a private Mac reach. */
  assertCanCompare(chatId, sessionIds = []) {
    const status = this.status();
    const lent = [...status.browsers, ...status.screens, ...status.mounts].some((reach) => reach.state !== "ended"
      && (reach.sessionId ? sessionIds.includes(reach.sessionId) : reach.chatId === String(chatId)));
    if (lent) throw new Error("This chat is using your Mac. Press Stop on its pill or in Settings › This Mac, then compare.");
  }

  /** Lends a browser, the person's Chrome tab or the screen to an existing chat using the session's additive MCP overlay. */
  async addReach({ chatId, sessionId, kind }) {
    if (!/^sess_[A-Za-z0-9]+$/.test(String(sessionId)) || !["browser", "chrome", "screen"].includes(kind)) throw new Error("Invalid chat reach.");
    const browser = kind === "browser" || kind === "chrome";
    const mount = kind === "browser" ? await this.openBrowser() : kind === "chrome" ? await this.openChromeTab() : await this.openScreen();
    try {
      await this.api.request("PATCH", `/sessions/${encodeURIComponent(sessionId)}`, {
        mcp_servers_mode: "append", mcp_servers: [{ name: { browser: "mac-browser", chrome: "mac-chrome", screen: "mac-screen" }[kind], url: mount.mcpUrl }],
      });
      if (browser) this.assignBrowser(mount.id, chatId, sessionId);
      else this.assignScreen(mount.id, chatId);
      return true;
    } catch (error) {
      if (browser) await this.endBrowser(mount.id);
      else await this.endScreen(mount.id);
      throw error;
    }
  }

  /** The reach whose page is that web contents, if any. */
  reachFor(contentsId) {
    for (const { reach } of this.browsers.values()) {
      if (reach.ownsPage(contentsId)) return reach;
    }
    return null;
  }

  /** Ties a browser reach to the chat it was opened for, so the chat shows it and deleting the chat ends it. */
  assignBrowser(id, chatId, sessionId = null) {
    const entry = this.browsers.get(id);
    if (!entry) return false;
    entry.chatId = String(chatId);
    if (sessionId) this.bindBrowserSession(entry, sessionId, this.api.universe?.(`/sessions/${sessionId}`));
    entry.reach.emit("settled");
    this.emit("changed", this.status());
    return true;
  }

  bindBrowserSession(entry, sessionId, workspace) {
    if (entry.sessionId === sessionId && entry.stopLoginSync?.current?.()) return;
    if (entry.sessionId && entry.sessionId !== sessionId) {
      entry.sessionId = null;
      entry.loginInvalidated = true;
      entry.stopLoginSync?.();
      this.emit("changed", this.status());
      return;
    }
    if (entry.loginInvalidated) return;
    const changed = entry.sessionId !== sessionId;
    entry.sessionId = sessionId;
    entry.stopLoginSync?.();
    const observer = this.onBrowser(entry.reach, () => entry.sessionId, { workspace });
    entry.stopLoginSync = typeof observer === "function" ? observer : null;
    if (changed) this.emit("changed", this.status());
  }

  /** Brings a live reach's window to the front. */
  showBrowser(id) {
    this.browsers.get(id)?.reach.show();
  }

  dropBrowser(id) {
    const entry = this.browsers.get(id);
    if (!entry) return false;
    this.browsers.delete(id);
    for (const item of [...this.pending.values()]) if (item.mountId === id) item.settle(false);
    entry.reach.end("revoked");
    return true;
  }

  /** Ends a browser reach on this Mac and revokes its mount on the platform, so the agent's next call is told it ended. */
  async endBrowser(id) {
    if (!this.dropBrowser(id)) return false;
    this.emit("changed", this.status());
    const token = savedToken(readState());
    if (token) await this.machineFetch(token, `/mounts/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => undefined);
    return true;
  }

  /** Ends the browser reaches opened for a chat. */
  async endBrowsersFor(chatId) {
    const ids = [...this.browsers.entries()].filter(([, entry]) => entry.chatId === String(chatId)).map(([id]) => id);
    await Promise.all(ids.map((id) => this.endBrowser(id)));
  }

  async dropBrowserIfRevoked(id) {
    const token = savedToken(readState());
    if (!token || !this.browsers.has(id)) return;
    try {
      const res = await this.machineFetch(token, "/me");
      if (!res.ok) return;
      const mounts = (await res.json()).mounts ?? [];
      if (!mounts.some((mount) => mount.id === id) && this.dropBrowser(id)) this.emit("changed", this.status());
    } catch {}
  }

  reconcileBrowsers(mounts) {
    for (const id of [...this.browsers.keys()]) {
      if (!mounts.has(id)) void this.dropBrowserIfRevoked(id);
    }
    if (this.creatingBrowsers === 0) {
      const token = savedToken(readState());
      for (const mount of mounts.values()) {
        if (mount.root !== BROWSER_ROOT || this.browsers.has(mount.id)) continue;
        if (token) void this.machineFetch(token, `/mounts/${encodeURIComponent(mount.id)}`, { method: "DELETE" }).catch(() => undefined);
      }
    }
  }

  async answerBrowser(request, mount, meta) {
    const entry = this.browsers.get(mount.id);
    const reach = entry?.reach ?? null;
    const asked = entry?.kind === "chrome" ? { ...mount, root: CHROME_ROOT } : mount;
    const generation = this.generation;
    const owner = this.owner();
    const linkGeneration = this.link._generation;
    const deadlineAt = typeof meta.deadlineAt === "number" ? meta.deadlineAt : null;
    let uploadCurrent = () => false;
    let uploadLifetimeCurrent = () => false;
    const permit = (meta.authorization?.actor ? this.teammatePermit({ kind: "browser", authorization: meta.authorization }, mount) : this.automationPolicy?.capture({ kind: "browser", authorization: meta.authorization })) ?? null;
    const automated = this.automationMounts.has(mount.id);
    const admitted = () => permit?.current() && generation === this.generation && owner === this.owner() && linkGeneration === this.link._generation
      && this.browsers.get(mount.id)?.reach === reach && reach?.state !== "ended"
      && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
    const requestCurrent = async () => !automated || Boolean(admitted() && typeof meta.requestActive === "function" && await meta.requestActive() && admitted());
    const authorized = await requestCurrent();
    if (authorized && entry && meta.authorization?.personalOwner === true && !meta.authorization.actor && meta.authorization.sessionId) {
      this.bindBrowserSession(entry, meta.authorization.sessionId, meta.authorization.workspace);
    }
    return handleMcpRequest(request, {
      tools: browserTools,
      requestCurrent,
      downloadOptions: async (file) => {
        const origin = new URL(reach.currentUrl()).origin;
        if (!permit?.current() || !this.alreadyAllowed({ origin }, asked, permit) || !permit.pathAllowed(fs.existsSync(file) ? file : path.dirname(file)) || !await requestCurrent()
          || typeof meta.requestActive !== "function" || !await meta.requestActive()) throw new Error("Authorize this workspace, browser site and output folder in Settings before downloading.");
        const bearerToken = this.api.token();
        const lifetime = () => generation === this.generation && owner === this.owner() && linkGeneration === this.link._generation
          && this.browsers.get(mount.id)?.reach === reach && reach.state === "live" && permit.current()
          && this.alreadyAllowed({ origin }, asked, permit) && this.api.token() === bearerToken;
        const admission = () => lifetime() && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
        return { isCurrent: lifetime, admissionCurrent: async () => admission() && await meta.requestActive() && admission(), authorization: permit.authorization, pathAllowed: permit.pathAllowed, destinationAllowed: permit.destinationAllowed,
          folderRoots: permit.folderRoots, context: { bearerToken, workspace: permit.authorization.workspace } };
      },
      uploadCurrent: () => uploadCurrent(),
      uploadLifetimeCurrent: () => uploadLifetimeCurrent(),
      beforeUpload: async () => typeof meta.requestActive === "function" && await meta.requestActive() && uploadCurrent(),
      reach: reach && reach.state !== "ended" && authorized ? reach : null,
      deadlineAt,
      confirm: async (details) => {
        const upload = details.tool === "upload_file" && Array.isArray(details.args?.paths);
        const automatic = upload && this.alreadyAllowed(details, asked, permit);
        const lifetime = () => generation === this.generation && owner === this.owner() && linkGeneration === this.link._generation
          && this.browsers.get(mount.id)?.reach === reach && reach.state !== "ended"
          && (!permit || permit.current()) && (!this.automationMounts.has(mount.id) || this.automationMounts.get(mount.id).current())
          && (!automatic || this.alreadyAllowed({ origin: details.origin }, asked, permit));
        const live = () => lifetime() && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
        const allowed = await this.confirm(details, asked, generation, deadlineAt, permit);
        if (!allowed || generation !== this.generation || this.browsers.get(mount.id)?.reach !== reach || reach.state === "ended") return false;
        const requestActive = typeof meta.requestActive === "function" && await meta.requestActive();
        if (upload && requestActive && live()) { uploadCurrent = live; uploadLifetimeCurrent = lifetime; }
        return requestActive && live();
      },
    });
  }

  /**
   * Lends this Mac's screen to one task: refused unless the person turned it
   * on in Settings and macOS allows AgentSky both Screen Recording and
   * Accessibility. While an agent uses it the chat and the menu bar say so;
   * Stop there, Esc, ending it here, turning the setting off, quitting or the
   * platform revoking the mount ends the reach.
   */
  openScreen(options = {}) {
    return this.serialize(() => this.openScreenSerialized(options));
  }

  async openScreenSerialized({ reachRequestId = null, permit = null } = {}) {
    if (!this.openScreenIndicator || !this.screenDriver || !this.createScreenReach) throw new Error("Screen control is not available in this build.");
    if (this.screenAllowed() !== true) {
      throw Object.assign(new Error("Turn on the Computer use plugin in Plugins first."), { code: "screen_off" });
    }
    const granted = await Promise.resolve(this.screenDriver.permissions()).catch(() => ({}));
    const missing = [granted?.screen === true ? null : "Screen Recording", granted?.accessibility === true ? null : "Accessibility"].filter(Boolean);
    if (missing.length > 0) {
      throw Object.assign(new Error(`macOS does not allow AgentSky ${missing.join(" or ")} yet. Turn AgentSky on in System Settings › Privacy & Security › ${missing.join(" and ")}, then start the chat again.`), { code: "screen_permissions", missing });
    }
    this.creatingScreens += 1;
    let created = null;
    try {
      let registration = await this.ensureRegistered();
      const create = (current) => {
        if (permit && !permit.current()) throw requiredAction();
        return this.machineFetch(current.token, `/machines/${encodeURIComponent(current.machineId)}/mounts`, {
        method: "POST",
        body: JSON.stringify({ root: SCREEN_ROOT, label: SCREEN_LABEL, ...(reachRequestId ? { reach_request_id: reachRequestId } : {}) }),
      });
      };
      let res = await create(registration);
      if (res.status === 401) {
        this.invalidateConnection(true);
        registration = await this.ensureRegistered();
        res = await create(registration);
      }
      if (!res.ok) throw Object.assign(new Error("This chat could not use this screen. Try again."), { status: res.status });
      const { mount } = await res.json();
      created = { id: mount.id, token: registration.token };
      if (await this.currentOwner() !== registration.ownerId || permit && !permit.current()) {
        throw new Error("The signed-in account changed while the screen was being handed over. Try again.");
      }
      const indicator = () => this.openScreenIndicator({ label: SCREEN_LABEL });
      const context = { reach: null, chatId: null };
      const log = (entry) => this.screenLog?.({ ...entry, chatId: context.chatId });
      const recorder = this.computerUseRecords?.open({ owner: `mount_${mount.id}`, run: mount.id }) ?? null;
      const reach = this.createScreenReach({ id: mount.id, label: SCREEN_LABEL, driver: this.screenDriver, indicator, apps: this.screenApps, log, recorder });
      context.reach = reach;
      this.screens.set(mount.id, context);
      if (permit) this.automationMounts.set(mount.id, permit);
      reach.on("state", () => this.emit("changed", this.status()));
      reach.on("activity", () => this.emit("changed", this.status()));
      reach.on("ended", () => { void this.endScreen(mount.id); });
      this.link.mounts.set(mount.id, { id: mount.id, root: SCREEN_ROOT, label: SCREEN_LABEL });
      if (this.link.status === "offline") this.link.connect(this.connectParams(registration.token));
      this.emit("changed", this.status());
      return { id: mount.id, root: SCREEN_ROOT, label: SCREEN_LABEL, mcpUrl: mount.mcp_url };
    } catch (error) {
      if (created && !this.screens.has(created.id)) {
        await this.machineFetch(created.token, `/mounts/${encodeURIComponent(created.id)}`, { method: "DELETE" }).catch(() => undefined);
      }
      throw error;
    } finally {
      this.creatingScreens -= 1;
    }
  }

  /** Checks the caller's authenticated workspace membership before lending this Mac to a chat. The platform still verifies the final attachment. */
  async canAccessWorkspace(workspace) {
    const ownerId = this.owner();
    if (!ownerId) return false;
    if (workspace === undefined || workspace === null || workspace === "") return true;
    if (typeof workspace !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(workspace)) return false;
    const generation = this.generation;
    const known = this.soleMember.get(workspace);
    if (known && known.ownerId === ownerId && known.generation === generation && Date.now() - known.at < SOLE_MEMBER_TTL_MS) return known.allowed;
    const allowed = await this.api.request("GET", `/universes/${encodeURIComponent(workspace)}/members`)
      .then((answer) => ["owner", "admin", "member"].includes(answer?.role), () => false);
    if (this.owner() !== ownerId || this.generation !== generation) return false;
    this.soleMember.set(workspace, { allowed, ownerId, generation, at: Date.now() });
    return allowed;
  }

  soleMemberOf(workspace) {
    return this.canAccessWorkspace(workspace);
  }

  /** Whether `workspace` holds only this person, with nobody invited: where a new chat may carry this Mac. */
  async aloneIn(workspace) {
    if (!this.owner()) return false;
    if (workspace === undefined || workspace === null || workspace === "") return true;
    const answer = await this.api.request("GET", `/universes/${encodeURIComponent(workspace)}/members`).catch(() => null);
    return answer?.members?.length === 1 && !answer.invites?.length;
  }

  /** Whether the screen can be lent now: "ready", "off" (the person turned it off), "needs_permission" (a macOS grant is missing) or "unavailable" (not in this build). */
  async screenReadiness() {
    if (!this.openScreenIndicator || !this.screenDriver || !this.createScreenReach) return "unavailable";
    if (this.screenAllowed() !== true) return "off";
    const granted = await Promise.resolve(this.screenDriver.permissions()).catch(() => ({}));
    return granted?.screen === true && granted?.accessibility === true ? "ready" : "needs_permission";
  }

  /** What a caller may ask this Mac to lend, sent with every poll. */
  async reachReport() {
    const screen = await this.screenReadiness();
    return { kinds: ["folder", ...(this.openBrowserWindow ? ["browser"] : []), ...(this.chrome ? ["chrome"] : []), ...(screen === "ready" ? ["screen"] : []), ...(this.host ? ["host"] : [])], screen, ...(this.teammateAccess ? { teammates: true } : {}) };
  }

  /**
   * A caller asked this Mac for a folder, the browser or the screen. A standing
   * authorization in Settings › This Mac answers without asking. Otherwise the
   * person answers: the folder picker (Cancel refuses) or the same kind of
   * question the screen and new sites use, and what they allow is a manual reach
   * for this one request, whose actions keep asking. A grant creates the mount
   * under the request, which hands it to the caller; anything else is answered
   * with the reason.
   */
  async answerReach({ id, kind, reason, authorization: asserted }, authorization = null) {
    if (!/^drr_[A-Za-z0-9]+$/.test(String(id))) return;
    const said = String(reason ?? "").slice(0, 280);
    this.asking.set(id, { id, kind, reason: said });
    try {
      await this.settleReach({ id, kind, said, asserted }, authorization);
    } finally {
      this.asking.delete(id);
    }
  }

  async settleReach({ id, kind, said, asserted }, authorization) {
    const respond = (outcome, detail) => this.respondReach(id, outcome, detail);
    if (authorization?.actor || asserted?.actor !== undefined) return this.answerTeammateReach({ id, kind, said }, authorization);
    if (kind === "chrome") return this.settleChromeReach({ id, said });
    try {
      const permit = this.automationPolicy?.capture({ kind, authorization });
      if (kind === "folder") {
        const parent = this.presentWindow?.() ?? undefined;
        const mount = await this.pickFolder(parent, {
          reachRequestId: id,
          ...(permit ? { preauthorizedRoot: permit.folderRoots[0], permit } : {}),
          message: `A cloud agent asks for a folder on this Mac. It says: “${said}” Choose the folder it may work in, or Cancel to refuse.`,
        });
        if (!mount) await respond("denied", "The person closed the folder picker without choosing a folder.");
        return;
      }
      if (kind === "screen") {
        const screen = await this.screenReadiness();
        if (screen === "off") return await respond("screen_reach_off", "Lending the screen is turned off in the Mac app's Plugins.");
        if (screen === "needs_permission") return await respond("screen_permissions_missing", "macOS does not allow AgentSky Screen Recording or Accessibility yet.");
        if (screen !== "ready") return await respond("reach_unavailable", "This Mac app cannot lend the screen.");
      } else if (kind === "browser") {
        if (!this.openBrowserWindow) return await respond("reach_unavailable", "This Mac app cannot open a browser window.");
      } else if (kind === "host") {
        if (!this.host) return await respond("reach_unavailable", "This Mac app cannot lend its apps and files.");
      } else {
        return await respond("reach_unavailable", "This Mac app does not know that kind of reach.");
      }
      const [root, label] = kind === "screen" ? [SCREEN_ROOT, SCREEN_LABEL] : kind === "host" ? [HOST_ROOT, HOST_LABEL] : [BROWSER_ROOT, BROWSER_LABEL];
      const allowed = permit ? permit.current() : await Promise.resolve(this.confirmWith({ id, reach: kind, reason: said, root, label })).catch(() => false);
      if (allowed !== true) return await respond("denied", "The person declined on their Mac.");
      if (kind === "screen") await this.openScreen({ reachRequestId: id, permit });
      else if (kind === "host") await this.openHost({ reachRequestId: id, permit });
      else await this.openBrowser({ reachRequestId: id, permit });
    } catch (error) {
      if (error?.status === 410) return;
      await respond(error?.code === "required_action" ? "required_action" : error?.code === "screen_off" ? "screen_reach_off" : error?.code === "screen_permissions" ? "screen_permissions_missing" : "reach_unavailable",
        String(error?.message ?? "The Mac could not lend it.").slice(0, 300)).catch(() => undefined);
    }
  }

  /** An agent asked for the tab in front in the person's Chrome. Bypass proceeds; Auto and Manual ask through the existing Chrome confirmation. */
  async settleChromeReach({ id, said }) {
    const respond = (outcome, detail) => this.respondReach(id, outcome, detail);
    if (!this.chrome) return respond("reach_unavailable", "This Mac app cannot lend a Chrome tab.");
    try {
      await this.openChromeTab({ reachRequestId: id, reason: said });
    } catch (error) {
      if (error?.status === 410) return;
      if (error?.code === "chrome_setup") {
        void this.offerChromeSetup?.();
        return respond("reach_unavailable", "The AgentSky extension is not in this Mac's Chrome yet. The person was asked to add it; ask again once they have.").catch(() => undefined);
      }
      const declined = error?.message === "The Chrome tab was not shared.";
      await respond(declined ? "denied" : "reach_unavailable", String(error?.message ?? "The Mac could not lend it.").slice(0, 300)).catch(() => undefined);
    }
  }

  async respondReach(id, outcome, detail) {
    const token = savedToken(readState());
    if (!token) return;
    await this.machineFetch(token, `/reach-requests/${encodeURIComponent(id)}/response`, {
      method: "POST",
      body: JSON.stringify({ outcome, ...(detail ? { detail: String(detail).slice(0, 300) } : {}) }),
    });
  }

  /** Ties a screen reach to the chat it was opened for, so the chat shows it and deleting the chat ends it. */
  assignScreen(id, chatId) {
    const entry = this.screens.get(id);
    if (!entry) return false;
    entry.chatId = String(chatId);
    this.emit("changed", this.status());
    return true;
  }

  dropScreen(id, reason = "revoked") {
    const entry = this.screens.get(id);
    if (!entry) return false;
    this.screens.delete(id);
    this.link.mounts.delete(id);
    for (const item of [...this.pending.values()]) if (item.mountId === id) item.settle(false);
    entry.reach.end(reason);
    return true;
  }

  /**
   * Ends a screen reach on this Mac and revokes its mount on the platform, so the agent's next call is told it ended.
   * `reason` is who ended it, as `ScreenReach.end` takes it.
   */
  async endScreen(id, reason = "stopped") {
    if (!this.dropScreen(id, reason)) return false;
    this.emit("changed", this.status());
    const token = savedToken(readState());
    if (token) await this.machineFetch(token, `/mounts/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => undefined);
    return true;
  }

  /** Ends the screen reaches opened for a chat. */
  async endScreensFor(chatId) {
    const ids = [...this.screens.entries()].filter(([, entry]) => entry.chatId === String(chatId)).map(([id]) => id);
    await Promise.all(ids.map((id) => this.endScreen(id, "revoked")));
  }

  /** Ends every screen reach: `reason` "off" when the setting was turned off, "closed" when the app is quitting. */
  async endAllScreens(reason = "closed") {
    await Promise.all([...this.screens.keys()].map((id) => this.endScreen(id, reason)));
  }

  async dropScreenIfRevoked(id) {
    const token = savedToken(readState());
    if (!token || !this.screens.has(id)) return;
    try {
      const res = await this.machineFetch(token, "/me");
      if (!res.ok) return;
      const mounts = (await res.json()).mounts ?? [];
      if (!mounts.some((mount) => mount.id === id) && this.dropScreen(id)) this.emit("changed", this.status());
    } catch {}
  }

  reconcileScreens(mounts) {
    for (const id of [...this.screens.keys()]) {
      if (!mounts.has(id)) void this.dropScreenIfRevoked(id);
    }
    if (this.creatingScreens === 0) {
      const token = savedToken(readState());
      for (const mount of mounts.values()) {
        if (mount.root !== SCREEN_ROOT || this.screens.has(mount.id)) continue;
        if (token) void this.machineFetch(token, `/mounts/${encodeURIComponent(mount.id)}`, { method: "DELETE" }).catch(() => undefined);
      }
    }
  }

  answerScreen(request, mount, meta) {
    const reach = this.screens.get(mount.id)?.reach ?? null;
    const permit = this.automationPolicy?.capture({ kind: "screen", authorization: meta.authorization }) ?? null;
    const generation = this.generation;
    const deadlineAt = typeof meta.deadlineAt === "number" ? meta.deadlineAt : null;
    return handleMcpRequest(request, {
      tools: screenTools,
      reach: reach && reach.state !== "ended" && this.screenAllowed() === true ? reach : null,
      deadlineAt,
      confirm: async (details) => {
        const allowed = permit?.current() ? true : await this.confirm(details, mount, generation, deadlineAt);
        if (!allowed || generation !== this.generation || this.screens.get(mount.id)?.reach !== reach || reach.state === "ended") return false;
        const requestActive = typeof meta.requestActive === "function" && await meta.requestActive();
        const inTime = requestActive && (!permit || permit.current()) && generation === this.generation && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
        return inTime ? allowed : false;
      },
    });
  }

  /**
   * Lends this Mac's apps and files (its local chats, call notes, uploads,
   * saves, local git, WeChat reader and local sync) to one task, after the
   * person allowed it. Changes use a scoped Settings authorization or ask
   * for manual confirmation; the reach ends when the
   * person removes it, the app quits or the platform revokes the mount.
   */
  openHost(options = {}) {
    return this.serialize(() => this.openHostSerialized(options));
  }

  async openHostSerialized({ reachRequestId = null, permit = null } = {}) {
    if (!this.host) throw new Error("This Mac app cannot lend its apps and files.");
    this.creatingHosts += 1;
    let created = null;
    try {
      let registration = await this.ensureRegistered();
      const create = (current) => {
        if (permit && !permit.current()) throw requiredAction();
        return this.machineFetch(current.token, `/machines/${encodeURIComponent(current.machineId)}/mounts`, {
        method: "POST",
        body: JSON.stringify({ root: HOST_ROOT, label: HOST_LABEL, ...(reachRequestId ? { reach_request_id: reachRequestId } : {}) }),
      });
      };
      let res = await create(registration);
      if (res.status === 401) {
        this.invalidateConnection(true);
        registration = await this.ensureRegistered();
        res = await create(registration);
      }
      if (!res.ok) throw Object.assign(new Error("This chat could not use this Mac's apps and files. Try again."), { status: res.status });
      const { mount } = await res.json();
      created = { id: mount.id, token: registration.token };
      if (await this.currentOwner() !== registration.ownerId || permit && !permit.current()) {
        throw new Error("The signed-in account changed while this Mac's apps and files were being handed over. Try again.");
      }
      this.hosts.add(mount.id);
      if (permit) this.automationMounts.set(mount.id, permit);
      this.link.mounts.set(mount.id, { id: mount.id, root: HOST_ROOT, label: HOST_LABEL });
      if (this.link.status === "offline") this.link.connect(this.connectParams(registration.token));
      this.emit("changed", this.status());
      return { id: mount.id, root: HOST_ROOT, label: HOST_LABEL, mcpUrl: mount.mcp_url };
    } catch (error) {
      if (created && !this.hosts.has(created.id)) {
        await this.machineFetch(created.token, `/mounts/${encodeURIComponent(created.id)}`, { method: "DELETE" }).catch(() => undefined);
      }
      throw error;
    } finally {
      this.creatingHosts -= 1;
    }
  }

  /** A host reach lives only as long as this app: one the platform still lists but this run never granted is revoked. */
  reconcileHosts(mounts) {
    for (const id of [...this.hosts]) if (!mounts.has(id)) this.hosts.delete(id);
    if (this.creatingHosts > 0) return;
    const token = savedToken(readState());
    for (const mount of mounts.values()) {
      if (mount.root !== HOST_ROOT || this.hosts.has(mount.id)) continue;
      if (token) void this.machineFetch(token, `/mounts/${encodeURIComponent(mount.id)}`, { method: "DELETE" }).catch(() => undefined);
    }
  }

  answerHost(request, mount, meta) {
    const generation = this.generation;
    const deadlineAt = typeof meta.deadlineAt === "number" ? meta.deadlineAt : null;
    const live = () => generation === this.generation && this.hosts.has(mount.id);
    return handleMcpRequest(request, {
      tools: hostTools,
      isActive: live,
      host: live() ? this.host : null,
      ...(this.automationPolicy ? { authorize: async (scope) => {
        if (!live() || deadlineAt !== null && deadlineAt - Date.now() < EXECUTION_RESERVE_MS) return null;
        if (typeof meta.requestActive !== "function") return this.automationMounts.has(mount.id) ? null : { manual: true, current: live };
        if (!(await meta.requestActive()) || !live()) return null;
        const permit = meta.authorization?.actor ? this.teammatePermit({ kind: "host", ...scope, authorization: meta.authorization }, mount) : this.automationPolicy.capture({ kind: "host", ...scope, authorization: meta.authorization });
        if (!permit) return this.automationMounts.has(mount.id) ? null : { manual: true, current: live };
        const lifetimeCurrent = () => live() && permit.current();
        return { ...permit, lifetimeCurrent, current: () => lifetimeCurrent() && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS) };
      } } : {}),
      deadlineAt,
      confirm: async (details) => {
        const allowed = await this.confirm(details, mount, generation, deadlineAt);
        if (!allowed || !live()) return false;
        const requestActive = typeof meta.requestActive === "function" && await meta.requestActive();
        return requestActive && live() && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
      },
    });
  }

  /**
   * The mount through which the person's own other devices (the web, their phone) send the next message of a chat
   * that ran on this Mac, so it runs here instead of in the cloud. It lives as long as this Mac stays registered; the
   * relay admits only its owner.
   */
  ensureChatsMount() {
    if (!this.chats || this.macOnly()) return Promise.resolve(null);
    if ([...this.link.mounts.values()].some((mount) => mount.root === chatTools.CHATS_ROOT)) return Promise.resolve(null);
    return this.serialize(async () => {
      if ([...this.link.mounts.values()].some((mount) => mount.root === chatTools.CHATS_ROOT)) return null;
      const registration = await this.ensureRegistered();
      const res = await this.machineFetch(registration.token, `/machines/${encodeURIComponent(registration.machineId)}/mounts`, {
        method: "POST",
        body: JSON.stringify({ root: chatTools.CHATS_ROOT, label: chatTools.CHATS_LABEL }),
      });
      if (!res.ok) return null;
      const { mount } = await res.json();
      this.link.mounts.set(mount.id, { id: mount.id, root: chatTools.CHATS_ROOT, label: chatTools.CHATS_LABEL });
      return mount.id;
    });
  }

  answer(request, mount, meta = {}) {
    if (request.path === "/session-browser/frame" || meta.authorization?.observationOnly) {
      const json = (status, body) => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const grant = meta.authorization;
      if (request.path !== "/session-browser/frame" || request.method !== "GET" || mount.root !== chatTools.CHATS_ROOT || !grant?.observationOnly || grant.personalOwner || grant.actor || !grant.sessionId || typeof this.chats?.observeBrowser !== "function") return Promise.resolve(json(403, { error: "forbidden" }));
      const generation = this.generation;
      const linkGeneration = this.link._generation;
      const owner = this.owner();
      const current = async () => !this.macOnly() && owner === grant.ownerId && owner === this.owner() && generation === this.generation && linkGeneration === this.link._generation
        && (typeof meta.deadlineAt !== "number" || Date.now() < meta.deadlineAt) && typeof meta.requestActive === "function" && await meta.requestActive();
      return Promise.resolve().then(async () => {
        if (!await current()) return json(403, { error: "revoked" });
        const frame = await this.chats.observeBrowser({ sessionId: grant.sessionId, workspace: grant.workspace, current });
        return await current() ? json(200, frame) : json(403, { error: "revoked" });
      }).catch(() => json(503, { error: "unavailable" }));
    }

    if (request.path?.startsWith("/device/administration/")) {
      const json = (status, body) => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const operation = request.path.slice("/device/administration/".length);
      const { ADMINISTRATION_TOOLS } = require("./local-tools/device-control-tools");
      if (!Object.hasOwn(ADMINISTRATION_TOOLS, operation) || request.method !== "POST" || mount.root !== chatTools.CHATS_ROOT || meta.authorization?.authority !== "owner-administration" || typeof this.deviceAdministration !== "function") return Promise.resolve(json(403, { jsonrpc: "2.0", id: null, error: { code: "forbidden", message: "Owner administration is required." } }));
      const generation = this.generation;
      const linkGeneration = this.link._generation;
      const owner = this.owner();
      const isCurrent = () => owner === this.owner() && generation === this.generation && linkGeneration === this.link._generation && (typeof meta.deadlineAt !== "number" || meta.deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
      return Promise.resolve().then(async () => {
        if (!isCurrent() || typeof meta.requestActive !== "function" || !(await meta.requestActive()) || !isCurrent()) throw requiredAction("This owner request expired.");
        const result = await this.deviceAdministration(request, meta.authorization, { isCurrent });
        if (result?.afterAcknowledgedAction !== undefined) {
          if (!isCurrent() || !["sign_out", "relaunch", "restart_to_update"].includes(result.afterAcknowledgedAction)) throw requiredAction("This owner request expired.");
          return { ...json(202, { jsonrpc: "2.0", id: null, result: result.value }), afterAcknowledgedAction: result.afterAcknowledgedAction };
        }
        return json(200, { jsonrpc: "2.0", id: null, result });
      }).catch((error) => json(error?.code === "version_conflict" ? 409 : error?.code === "forbidden" ? 403 : 400, { jsonrpc: "2.0", id: null, error: { code: ["version_conflict", "required_action", "forbidden"].includes(error?.code) ? error.code : "invalid_request", message: "The Mac administration request could not be completed. Reload and retry." } }));
    }
    if (request.path === "/device/automation" || request.path === "/device/teammates") {
      const json = (status, body) => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (mount.root !== chatTools.CHATS_ROOT || meta.authorization?.authority !== "owner-administration" || !["GET", "PATCH", "DELETE"].includes(request.method) || typeof this.automationAdmin !== "function") return Promise.resolve(json(403, { jsonrpc: "2.0", id: null, error: { code: "forbidden", message: "Owner administration is required." } }));
      const generation = this.generation;
      return Promise.resolve().then(async () => {
        const current = () => generation === this.generation && (typeof meta.deadlineAt !== "number" || meta.deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
        if (!current() || typeof meta.requestActive !== "function" || !(await meta.requestActive()) || !current()) throw requiredAction("This owner request expired. Read the current authorization and retry.");
        return this.automationAdmin(request, meta.authorization);
      }).then((result) => json(200, { jsonrpc: "2.0", id: null, result }), (error) => json(error?.code === "version_conflict" ? 409 : error?.code === "forbidden" ? 403 : 400, { jsonrpc: "2.0", id: null, error: { code: ["version_conflict", "required_action", "forbidden"].includes(error?.code) ? error.code : "invalid_request", message: "The Mac automation settings could not be changed. Reload the current authorization and try again." } }));
    }
    const permit = this.automationMounts.get(mount.id);
    if (permit && !permit.current()) {
      this.cancelAutomationMounts();
      return handleMcpRequest(request, { tools: { toolList: async () => [], callTool: async () => ({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "required_action", message: "This Mac authorization was revoked. Request a new reach after authorization." } }) }] }) } });
    }
    if (meta.authorization?.actor || permit?.teammate) return this.answerTeammate(request, mount, meta);
    return this.answerMount(request, mount, meta);
  }

  answerMount(request, mount, meta) {
    if (mount.root === chatTools.CHATS_ROOT) return handleMcpRequest(request, { tools: chatTools, chats: this.macOnly() ? null : this.chats, control: this.macOnly() ? null : this.remoteControl });
    if (mount.root === HOST_ROOT) return this.answerHost(request, mount, meta);
    if (mount.root === BROWSER_ROOT) return this.answerBrowser(request, mount, meta);
    if (mount.root === SCREEN_ROOT) return this.answerScreen(request, mount, meta);
    const opened = this.rootDescriptors.get(mount.id);
    if (!opened) throw new Error("The mounted folder is no longer open. Remove it and choose it again.");
    const generation = this.generation;
    const deadlineAt = typeof meta.deadlineAt === "number" ? meta.deadlineAt : null;
    return handleMcpRequest(request, {
      rootFd: opened.fd,
      rootPath: opened.root,
      agents: this.agentRuns && !meta.authorization?.actor ? this.mountAgents(mount, opened, deadlineAt) : undefined,
      confirm: async (details) => {
        const allowed = await this.confirm(details, mount, generation, deadlineAt);
        if (!allowed || generation !== this.generation || this.rootDescriptors.get(mount.id)?.fd !== opened.fd) return false;
        const live = await this.mountStillLive(mount.id);
        if (!live || generation !== this.generation || this.rootDescriptors.get(mount.id) !== opened
          || (deadlineAt !== null && deadlineAt - Date.now() < EXECUTION_RESERVE_MS)) return false;
        const requestActive = typeof meta.requestActive === "function" && await meta.requestActive();
        return requestActive && generation === this.generation
          && this.rootDescriptors.get(mount.id) === opened
          && (deadlineAt === null || deadlineAt - Date.now() >= EXECUTION_RESERVE_MS);
      },
    });
  }

  /** The permit for one teammate call, only ever from teammate access and only on the mount they were lent. */
  teammatePermit(scope, mount) {
    const held = this.automationMounts.get(mount.id);
    if (!held?.teammate || held.teammate.actor.userId !== scope.authorization?.actor?.userId) return null;
    return this.teammateAccess?.capture({ ...scope, approved: held.teammate.approved }) ?? null;
  }

  /** Tells the platform who may ask this Mac, so a teammate at Never is refused there. It only narrows. */
  async publishTeammates() {
    if (this.teammateAccess?.enabled() !== true) return;
    const token = savedToken(readState());
    if (!token) return;
    await this.machineFetch(token, "/teammates", { method: "PUT", body: JSON.stringify({ teammates: this.teammateAccess.published() }) }).catch(() => undefined);
  }

  /** Someone left a workspace: their grant goes, which also ends what they have running. */
  endTeammates(ended) {
    for (const entry of this.teammateAccess?.end(ended) ?? []) {
      this.recordTeammate({ ownerId: this.link.authorization?.ownerId ?? this.owner(), teammateId: entry.userId, teammate: entry.name, workspace: entry.workspace, tool: "access", action: "Left the workspace", decision: "removed" });
    }
  }

  /** Writes one activity entry and answers whether it was kept. An action that cannot be recorded does not run. */
  recordTeammate(entry) {
    try {
      this.teammateActivity.record(entry);
      return true;
    } catch { return false; }
  }

  /** Asks the owner about one teammate action. Answers true for Allow once, false for Deny and null when no answer came in time; a teammate waits on one question at a time. */
  askTeammate({ actor, tool, target, action, root, label, mountId = null }, deadlineAt = null) {
    if ([...this.pending.values()].some((item) => item.teammateId === actor.userId)) return Promise.resolve(false);
    const budget = deadlineAt === null ? CONFIRM_TIMEOUT_MS : Math.min(CONFIRM_TIMEOUT_MS, deadlineAt - Date.now() - EXECUTION_RESERVE_MS);
    if (budget <= 0) return Promise.resolve(null);
    const generation = this.generation;
    const owner = this.owner();
    const id = randomUUID();
    const dismissed = new AbortController();
    return new Promise((resolve) => {
      const settle = (answer) => {
        if (!this.pending.has(id)) return;
        clearTimeout(timer);
        this.pending.delete(id);
        dismissed.abort();
        resolve(answer);
        this.broadcast();
      };
      const timer = setTimeout(() => settle(null), budget);
      const teammate = { name: actor.name, email: actor.email };
      this.pending.set(id, { id, mountId, teammateId: actor.userId, teammate, tool, target, action, root, label, askedAt: Date.now(), settle });
      this.broadcast();
      Promise.resolve()
        .then(() => this.confirmWith({ id, teammate, tool, target, action, root, label, signal: dismissed.signal }))
        .then((answer) => settle(answer === true && generation === this.generation && owner === this.owner()), () => settle(false));
    });
  }

  /** A teammate asked for a folder, a browser window or this Mac's apps. Their tier answers; the screen is never lent. */
  async answerTeammateReach({ id, kind, said }, authorization) {
    const respond = (outcome, detail) => this.respondReach(id, outcome, detail);
    if (kind === "chrome") return respond("denied", "A person's own Chrome tab is never lent to a teammate.");
    const actor = authorization?.actor;
    const record = (decision) => Boolean(actor) && this.recordTeammate({ ownerId: authorization.ownerId, teammateId: actor.userId, teammate: actor.name, email: actor.email, workspace: authorization.workspace, tool: `reach:${kind}`, action: said, decision });
    try {
      const permit = actor && this.teammateActivity ? this.teammateAccess?.capture({ kind, authorization }) : null;
      if (!permit) {
        record("denied");
        return await respond("denied", "This Mac's owner has not allowed that.");
      }
      if (permit.ask) {
        const [root, label] = kind === "host" ? [HOST_ROOT, HOST_LABEL] : kind === "browser" ? [BROWSER_ROOT, BROWSER_LABEL] : ["folder:", "Folder"];
        const answer = await this.askTeammate({ actor, tool: label, target: "This Mac", action: said ? `Asks to borrow it: “${said}”` : "Asks to borrow it", root, label });
        if (answer !== true || !permit.current()) {
          record(answer === null ? "no_answer" : "denied");
          return await respond("denied", "This Mac's owner did not allow that.");
        }
      }
      if (!record("allowed")) return await respond("denied", "This Mac could not record the action.");
      if (kind === "folder") {
        const parent = this.presentWindow?.() ?? undefined;
        const mount = await this.pickFolder(parent, {
          reachRequestId: id, permit,
          ...(permit.ask ? {} : { preauthorizedRoot: permit.folderRoots[0] }),
          message: `${actor.name} (${actor.email}) asks for a folder on this Mac. Choose the folder their agent may work in, or Cancel to refuse.`,
        });
        if (!mount) await respond("denied", "This Mac's owner did not choose a folder.");
      } else if (kind === "browser") await this.openBrowser({ reachRequestId: id, permit, label: `${BROWSER_LABEL} · ${actor.name}`, partition: `agentsky-signed-out-${randomUUID()}` });
      else await this.openHost({ reachRequestId: id, permit });
    } catch (error) {
      if (error?.status === 410) return;
      await respond(error?.code === "required_action" ? "required_action" : "reach_unavailable", String(error?.message ?? "The Mac could not lend it.").slice(0, 300)).catch(() => undefined);
    }
  }

  /**
   * Where a teammate's call acts and whether it reads or changes, for the question and the record. `refused` marks an
   * address or path a teammate may never use, so the record names what was tried instead of what a tool would have said.
   */
  teammateCall(kind, mount, name, args) {
    if (kind === "browser") {
      const action = ["list_tabs", "read_page", "wait_for", "screenshot"].includes(name) ? "Read" : "Act on the page";
      const asked = ["navigate", "open_tab"].includes(name) && typeof args.url === "string" ? args.url : this.browsers.get(mount.id)?.reach.currentUrl() || "about:blank";
      const place = classifyTarget(asked);
      if (place.kind === "blank") return { origin: null, target: "No site yet", action };
      if (!place.ok || place.kind === "file") return { origin: null, refused: true, target: place.kind === "file" ? place.url : "Not a web address", action };
      return { origin: place.key, target: place.key, action };
    }
    if (kind === "folder") {
      const named = [args.path, args.from, args.to].filter((entry) => typeof entry === "string");
      const places = named.map((entry) => path.resolve(mount.root, entry));
      return { origin: null, places, refused: named.some((entry) => path.isAbsolute(entry) || entry.split("/").includes("..")), target: places.join(" → ") || mount.root, action: folderTools.TOOLS[name]?.changes ? "Change" : "Read" };
    }
    return { origin: null, target: "This Mac", action: hostTools.CHANGE_TOOLS.includes(name) ? "Change" : "Read" };
  }

  /**
   * One call from a teammate's agent. Nothing reaches the ordinary mount handlers until the caller the platform
   * verified matches the teammate this mount was lent to, their tier still covers this exact tool and place, the
   * owner has answered if they asked to be asked, and the action is recorded. Anything else refuses, and is recorded.
   */
  async answerTeammate(request, mount, meta) {
    const refuse = (message) => handleMcpRequest(request, { tools: { toolList: async () => [], callTool: async () => ({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "required_action", message } }) }] }) } });
    const held = this.automationMounts.get(mount.id);
    const authorization = meta.authorization;
    const actor = authorization?.actor;
    const kind = mount.root === HOST_ROOT ? "host" : mount.root === BROWSER_ROOT ? "browser" : mount.root.startsWith("/") ? "folder" : null;
    if (!held?.teammate || !actor || held.teammate.actor.userId !== actor.userId || held.authorization.workspaceId !== authorization.workspaceId || !kind || !this.teammateAccess || !this.teammateActivity) return refuse("This Mac reach is not yours. Request a new one.");
    let call;
    try { call = JSON.parse(request.body); } catch { return refuse("Send one JSON-RPC call."); }
    if (!call || typeof call !== "object" || Array.isArray(call)) return refuse("Send one JSON-RPC call.");
    if (call.method === "tools/list") {
      const offered = this.teammateAccess.toolsFor(kind, authorization);
      const tools = { host: hostTools, browser: browserTools, folder: folderTools }[kind];
      return handleMcpRequest(request, { tools: { toolList: async (ctx) => (await tools.toolList(ctx)).filter((tool) => offered.includes(tool.name)), callTool: tools.callTool }, host: this.host });
    }
    if (call.method !== "tools/call") return ["initialize", "ping", "notifications/initialized"].includes(call.method) ? handleMcpRequest(request, { tools: { toolList: async () => [], callTool: async () => ({ isError: true, content: [] }) } }) : refuse("That call is not available.");
    const name = String(call.params?.name ?? "");
    const args = call.params?.arguments && typeof call.params.arguments === "object" ? call.params.arguments : {};
    const { origin, target, action, refused = false, places = [] } = this.teammateCall(kind, mount, name, args);
    const record = (decision) => this.recordTeammate({ ownerId: authorization.ownerId, teammateId: actor.userId, teammate: actor.name, email: actor.email, workspace: authorization.workspace, tool: name, target, action, decision });
    const folder = kind === "folder" ? this.rootDescriptors.get(mount.id)?.root : null;
    const permit = kind === "folder" && !folder ? null : this.teammatePermit({ kind, tool: name, authorization, ...(folder ? { folders: [folder] } : {}) }, mount);
    const siteOpen = !permit || origin === null || (permit.ask ? permit.siteOpen(origin) : permit.originAllowed(origin));
    if (!permit || !held.current() || !siteOpen || refused || !places.every((place) => permit.pathAllowed(nearestExisting(place)))) {
      record("denied");
      return refuse("This Mac's owner has not allowed that.");
    }
    if (permit.ask) {
      const answer = await this.askTeammate({ actor, tool: name, target, action, root: mount.root, label: mount.label, mountId: mount.id }, typeof meta.deadlineAt === "number" ? meta.deadlineAt : null);
      if (answer !== true || !held.current() || !permit.current()) {
        record(answer === null ? "no_answer" : "denied");
        return refuse(answer === null ? "This Mac's owner did not answer." : "This Mac's owner declined.");
      }
    }
    if (!record("allowed")) return refuse("This Mac could not record the action, so it did not run.");
    if (permit.ask && origin) held.teammate.approved.add(origin);
    try { return await this.answerMount(request, mount, meta); }
    finally { if (permit.ask && origin) held.teammate.approved.delete(origin); }
  }

  mountAgents(mount, opened, deadlineAt) {
    const runs = this.agentRuns;
    const view = (run) => (run ? runs.view(run) : null);
    return {
      choose: (agent) => runs.choose(agent),
      start: ({ agent, prompt }) => {
        const stat = fs.statSync(opened.root);
        if (String(stat.dev) !== opened.dev || String(stat.ino) !== opened.ino || this.rootDescriptors.get(mount.id) !== opened) {
          throw new Error("The mounted folder changed on disk. Remove it and choose it again.");
        }
        const generation = this.generation;
        const run = runs.start({
          mountId: mount.id,
          folder: opened.root,
          label: mount.label,
          agent,
          prompt,
          confirm: (details) => this.confirm({ ...details, tool: `${AGENT_NAMES[agent]}: ${details.tool}` }, mount, generation),
        });
        const { run_id, status } = runs.view(run);
        return { run_id, agent, status };
      },
      wait: (id, waitMs) => {
        const budget = deadlineAt === null ? waitMs : Math.min(waitMs, deadlineAt - Date.now() - RESULT_WAIT_RESERVE_MS);
        return runs.wait(mount.id, id, budget).then(view);
      },
      cancel: (id) => view(runs.cancel(mount.id, id)),
    };
  }

  confirm(details, mount, generation = this.generation, deadlineAt = null, permit = null) {
    if (generation !== this.generation || this.automationMounts.has(mount.id) && !this.automationMounts.get(mount.id).current()) return Promise.resolve(false);
    if (this.alreadyAllowed(details, mount, permit)) return Promise.resolve(true);
    if (this.automationMounts.has(mount.id)) return Promise.resolve(false);
    const budget = deadlineAt === null ? CONFIRM_TIMEOUT_MS : Math.min(CONFIRM_TIMEOUT_MS, deadlineAt - Date.now() - EXECUTION_RESERVE_MS);
    if (budget <= 0) return Promise.resolve(false);
    const owner = this.owner();
    const siteRevision = mount.root === CHROME_ROOT && details.origin ? this.chromeSites?.revision?.(details.origin) : null;
    const expiresAt = Date.now() + budget;
    const id = randomUUID();
    return new Promise((resolve) => {
      const settle = (allowed) => {
        if (!this.pending.has(id)) return;
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(allowed);
        this.broadcast();
      };
      const timer = setTimeout(() => settle(false), budget);
      const item = { id, mountId: mount.id, ...(details.origin ? { origin: details.origin } : {}), tool: details.tool, args: details.args, preview: details.preview, root: mount.root, label: mount.label, askedAt: Date.now(), settle };
      this.pending.set(id, item);
      this.broadcast();
      Promise.resolve()
        .then(() => this.confirmWith({ id, tool: details.tool, args: details.args, preview: details.preview, root: mount.root, label: mount.label, ...(details.origin ? { origin: details.origin } : {}), ...(details.sensitive ? { sensitive: true } : {}) }))
        .then((allowed) => {
          if (!this.pending.has(id)) return;
          if (generation !== this.generation || owner !== this.owner() || Date.now() >= expiresAt || siteRevision !== null && siteRevision !== this.chromeSites?.revision?.(details.origin)) { settle(false); return; }
          this.remember(details, mount, allowed);
          settle(allowed === "task" || allowed === "always" ? allowed : Boolean(allowed));
        }, () => settle(false));
    });
  }

  /** Lent-folder changes and allowed sites need no question. Uploads additionally require a current workspace permit covering every source; site access alone never grants local file access. */
  alreadyAllowed(details, mount, permit = null) {
    if (details.tool === "upload_file" && Array.isArray(details.args?.paths)) {
      return Boolean(details.origin && this.alreadyAllowed({ origin: details.origin }, mount, permit) && permit?.current()
        && details.args.paths.length && details.args.paths.every((file) => permit.pathAllowed(file)));
    }
    if (mount.root === SCREEN_ROOT || mount.root === HOST_ROOT) return false;
    if (this.automationMounts.has(mount.id) && details.origin) return Boolean(permit?.current() && permit.originAllowed?.(details.origin));
    if (details.origin) return (this.grants.get(mount.id)?.origins.has(details.origin) ?? false) || (mount.root === CHROME_ROOT && this.chromeSites?.has(details.origin) === true);
    return true;
  }

  remember(details, mount, allowed) {
    if (!allowed || details.tool === "upload_file" && Array.isArray(details.args?.paths) || mount.root === SCREEN_ROOT || mount.root === HOST_ROOT) return;
    if (mount.root === CHROME_ROOT && allowed === "always" && details.origin) this.chromeSites?.add(details.origin);
    const grant = this.grants.get(mount.id) ?? { task: false, origins: new Set() };
    if (details.origin) grant.origins.add(details.origin);
    if (allowed === "task") grant.task = true;
    this.grants.set(mount.id, grant);
  }

  list() {
    return [...this.pending.values()].map(({ settle, ...item }) => item);
  }

  reply(id, allowed) {
    this.pending.get(id)?.settle(Boolean(allowed));
  }

  broadcast() {
    this.emit("pending", this.list());
    this.emit("changed", this.status());
  }
}

module.exports = { ThisMac, clearRegistration, isProtectedRoot, protectedPathsWithin, CONFIRM_TIMEOUT_MS, CHROME_ROOT };

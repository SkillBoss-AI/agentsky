"use strict";

const { isLocalHarness } = require("../shared/local-run.cjs");

/**
 * Keeps every conversation Claude Code and Codex record on this Mac mirrored
 * into the person's AgentSky workspace: the app's own local chats and the
 * runs the person starts in a terminal. Nothing runs in the cloud and nothing
 * is billed — the platform stores the messages on a session that never gets a
 * sandbox, and the web shows it as a thread that runs on this Mac.
 *
 * On by default, for each workspace on its own: an app chat syncs to the
 * workspace it was started in, a run started in a terminal to the workspace
 * chosen for Terminal sessions (by default the one the sidebar has
 * selected), and Settings › This Mac turns sync off for a workspace (what is
 * already there stays); a chat's menu leaves out that chat, and the settings
 * file can leave out Terminal runs or folders. A chat the platform refuses for good (archived, over
 * its message limit) stops syncing instead of retrying. Every message is masked with the
 * platform's own import redaction rules before it leaves this Mac. The state
 * of what was sent is kept in `local-sync.json` under the app's data
 * directory (mode 0600): for each conversation its cloud session and a short
 * hash of each message as last sent, so a message is sent again only when it
 * changed, and a fingerprint of the transcript last read through, so an unchanged
 * file is not read again.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { readToolImages, TranscriptReader, discover, discoverAsync, watchRoots, TRANSCRIPT_FORMAT } = require("./local-transcripts");
const { redactLine, redactPlainText } = require("./import-redact");
const { redactRun, runForMessage } = require("./turn-run");
const { assertTransfer } = require("./transfer-authorization");
const { ApiError } = require("./api");
const { SettingsStore } = require("./settings-store");

const DEFAULTS = Object.freeze({ off: [], terminal: true, cloudFolders: true, terminalWorkspace: null, excludedFolders: [], excludedChats: [], backfillDays: 30 });
const LEFT_OUT = "(Left out of the synced copy: AgentSky could not mask it safely.)";
// Must match MAX_MESSAGE_PARTS in ts/apps/asteroids/src/lib/mirror-messages.ts.
// A message whose parts array exceeds this is truncated before it is sent so it
// never hits the platform's validation and blocks the entire session from syncing.
const MAX_MIRROR_PARTS = 2_000;
const SWEEP_MS = 60_000;
const SETTLE_MS = 1_500;
const SAVE_EVERY_MS = 5_000;
const PACE_MS = 16;
const FIRST_SWEEP_DELAY_MS = 8_000;
const READER_IDLE_MS = 15 * 60_000;
const BATCH_MESSAGES = 100;
const BATCH_BYTES = 2 * 1024 * 1024;
const RETRY_MS = [5_000, 30_000, 120_000, 600_000];
const MAX_TITLE_LENGTH = 120;
// Must match local_mirror.folder in ts/apps/asteroids/src/lib/agents/api-schemas.ts: a longer folder is refused.
const MAX_FOLDER_LENGTH = 200;
const TEMPORARY_ROOTS = ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"];
const MAX_FAILURE_MESSAGE = 300;
const STOPPED = Object.freeze({
  archived: "Archived on the web.",
  not_mirror: "This chat can't be saved to the cloud any more. It stays on this Mac.",
  quota: "Reached the 20,000 message limit.",
  too_large: "One message is too large for the cloud. This chat stays on this Mac.",
  continued: "Continued in the cloud.",
  temporary: "It ran in a temporary folder and AgentSky refused it, so it is not tried again.",
});

function settingsOf(stored) {
  const value = stored && typeof stored === "object" ? stored : {};
  return {
    ...(value.enabled === false || value.offByDefault === true ? { offByDefault: true, on: Array.isArray(value.on) ? [...new Set(value.on.filter((entry) => typeof entry === "string"))] : [] } : {}),
    off: Array.isArray(value.off) ? [...new Set(value.off.filter((entry) => typeof entry === "string"))] : [],
    terminal: value.terminal !== false,
    cloudFolders: value.cloudFolders !== false,
    terminalWorkspace: typeof value.terminalWorkspace === "string" ? value.terminalWorkspace : typeof value.workspace === "string" ? value.workspace : null,
    excludedFolders: Array.isArray(value.excludedFolders) ? value.excludedFolders.filter((entry) => typeof entry === "string" && entry) : [],
    excludedChats: Array.isArray(value.excludedChats) ? value.excludedChats.filter((entry) => typeof entry === "string" && entry) : [],
    backfillDays: Number.isInteger(value.backfillDays) && value.backfillDays >= 0 && value.backfillDays <= 3650 ? value.backfillDays : DEFAULTS.backfillDays,
  };
}

/** A message as it leaves this Mac: every part masked by the platform's import redaction rules. One the rules cannot
 *  mask safely goes as a line saying it was left out, never as it was. Parts above MAX_MIRROR_PARTS are dropped with a
 *  trailing summary marker so the platform's array-length validation never blocks the whole session from syncing. */
function redactMessage(message) {
  try {
    let parts = JSON.parse(redactLine(JSON.stringify({ parts: message.parts }), { requireStructured: true }).line).parts;
    if (parts.length > MAX_MIRROR_PARTS) {
      const dropped = parts.length - (MAX_MIRROR_PARTS - 1);
      parts = [
        ...parts.slice(0, MAX_MIRROR_PARTS - 1),
        { type: "text", index: MAX_MIRROR_PARTS - 1, text: `[${dropped} more part${dropped === 1 ? "" : "s"} not synced — session too long for workspace mirror]` },
      ];
    }
    return { ...message, parts };
  } catch {
    return { ...message, parts: [{ type: "text", index: 0, text: LEFT_OUT }] };
  }
}

function withRun(message, run) {
  const sent = redactRun(run);
  return sent ? { ...message, run: sent } : message;
}

/** A title within the platform's limit, never ending in half a character. */
function capTitle(title) {
  if (typeof title !== "string" || title.length <= MAX_TITLE_LENGTH) return title;
  const cut = title.slice(0, MAX_TITLE_LENGTH);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

function hashOf(message, run = null) {
  const sent = [message.role, message.parts, run ? redactRun(run) : null];
  return createHash("sha256").update(JSON.stringify(sent)).digest("hex").slice(0, 16);
}

function fingerprintOf(file, parentKey, chat, runs) {
  let stat = null;
  try { stat = fs.statSync(file); } catch {}
  const read = [TRANSCRIPT_FORMAT, stat?.size, stat?.mtimeMs, parentKey, chat?.title ?? null, runs];
  return createHash("sha256").update(JSON.stringify(read)).digest("hex").slice(0, 16);
}

function pacer() {
  let last = Date.now();
  return async () => {
    if (Date.now() - last < PACE_MS) return;
    await new Promise(setImmediate);
    last = Date.now();
  };
}

/** A folder as the web shows it: under the home folder it starts with `~`. */
function folderLabel(cwd, home = os.homedir()) {
  if (typeof cwd !== "string" || !cwd) return null;
  return cwd === home ? "~" : cwd.startsWith(`${home}/`) ? `~/${cwd.slice(home.length + 1)}` : cwd;
}

/** A folder label within the platform's limit; a long one keeps its end, which names the folder. */
function capFolder(folder) {
  if (typeof folder !== "string" || folder.length <= MAX_FOLDER_LENGTH) return folder;
  const tail = folder.slice(-(MAX_FOLDER_LENGTH - 1));
  return `…${/^[\uDC00-\uDFFF]/.test(tail) ? tail.slice(1) : tail}`;
}

/** Whether a folder label names a scratch folder the system clears (never one under the home folder). */
function isTemporaryFolder(folder) {
  return typeof folder === "string" && TEMPORARY_ROOTS.some((root) => folder.startsWith(root));
}

/** Whether a refusal is about this chat itself, so sending it again unchanged is refused again. */
function refusedForGood(status) {
  return Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function inFolder(cwd, folder, home = os.homedir()) {
  if (!cwd) return false;
  const root = folder.startsWith("~/") ? path.join(home, folder.slice(2)) : folder === "~" ? home : folder;
  const clean = root.replace(/\/+$/, "");
  return cwd === clean || cwd.startsWith(`${clean}/`);
}

/** Batches of messages under the platform's limits for one call; an item `{original, sent}` is measured by what is sent. */
function batches(messages) {
  const out = [];
  let current = [];
  let bytes = 0;
  for (const message of messages) {
    const size = Buffer.byteLength(JSON.stringify(message.sent ?? message));
    if (current.length && (current.length >= BATCH_MESSAGES || bytes + size > BATCH_BYTES)) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(message);
    bytes += size;
  }
  if (current.length) out.push(current);
  return out;
}

/** Whether an entry is one of these native conversations or a recorded descendant of one. */
function belongsTo(entry, keys, entries) {
  const seen = new Set();
  while (entry && !seen.has(entry.key)) {
    if (keys.has(entry.key)) return true;
    seen.add(entry.key);
    entry = entry.parentCliSessionId ? entries.get(`${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}`) : null;
  }
  return false;
}

class LocalSync {
  /**
   * `api` is the app's public-API client (`/v1`), carrying the person's token. `settings` is
   * the app's settings store (`localSync` key), `localChats` answers the app's
   * own chats (`{cliSessionId, title}`), `runsFor(chat)` the run records of
   * a chat's own messages (`recordedRuns`), `startingChats` the folders of the
   * app's chats whose first turn is running (they have no CLI session id
   * yet), `maskParts(parts)` hides what was typed into a password field
   * through computer use (`ScreenLog.maskParts`) before the import
   * redaction, `workspace` the workspace the window
   * has selected, and `signedIn` whether there is a token at all.
   * `onContinued({ key, origin, title, sessionId, playgroundId })` hears that
   * a conversation went on in the cloud from the web, so this Mac stops
   * running it: one conversation has one stream.
   * `onThreadOpened({ chatId, sessionId, playgroundId, workspace })` hears the actual mirror binding, before message upload.
   * `onTurnSynced({ sessionId, workspace, folder, harness, nativeId })` hears that a conversation's turn ended and
   * its messages are synced, with the folder it ran in and its CLI session, so both can be stored beside them
   * (`environment-mirror.js`); `cloudCopy()` answers what is kept there, for the Sync row.
   */
  constructor({ dataDir, api, settings, localChats = () => [], runsFor = () => [], startingChats = () => [], maskParts = (parts) => parts, workspace = () => "", signedIn = () => true, macOnly = () => false, env = process.env, home = os.homedir(), machine = os.hostname().replace(/\.local$/, ""), watch = fs.watch, timers = { setTimeout, clearTimeout, setInterval, clearInterval }, now = Date.now, onChange = () => {}, onFirstSync = () => {}, onThreadOpened = () => {}, onContinued = () => {}, onTurnSynced = () => {}, cloudCopy = () => null, configSync = null, log = (message, error) => console.warn(`[local-sync] ${message}:`, error?.message ?? error) }) {
    this.dataDir = dataDir;
    this.stateFile = path.join(dataDir, "local-sync.json");
    Object.assign(this, { api, settings, localChats, runsFor, startingChats, maskParts, workspace, signedIn, macOnly, env, home, machine, watchFn: watch, timers, now, onChange, onFirstSync, onThreadOpened, onContinued, onTurnSynced, cloudCopy, configSync, log });
    this.state = this.readState();
    this.readers = new Map();
    this.pending = new Map();
    this.queue = new Set();
    this.urgent = [];
    this.watchers = [];
    this.running = false;
    this.busy = false;
    this.disabledByPlatform = false;
    this.lastError = null;
    this.lastSyncedAt = this.state.lastSyncedAt ?? null;
    this.retryAt = new Map();
    this.codexIds = new Map();
    this.lastSweep = 0;
    this.generation = 0;
  }

  readState() {
    try {
      const state = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
      return state && typeof state === "object" && state.sources && typeof state.sources === "object" ? state : { sources: {} };
    } catch {
      return { sources: {} };
    }
  }

  saveState({ strict = false } = {}) {
    try {
      const next = { ...this.state, lastSyncedAt: this.lastSyncedAt };
      const body = JSON.stringify(next);
      if (body === this.savedState) return;
      new SettingsStore(this.stateFile).write(next);
      this.savedState = body;
    } catch (error) {
      if (strict) throw error;
      this.log("could not save sync state", error);
    }
  }

  options() {
    return settingsOf(this.settings.read().localSync);
  }

  hasSyncScope() {
    const options = this.options();
    return !options.offByDefault || options.on.some((workspace) => !options.off.includes(workspace));
  }

  /** Whether chats started in `workspace` ("" for the person's own) sync; on unless turned off for it. */
  syncsTo(workspace) {
    const options = this.options();
    const key = workspace ?? "";
    return !options.off.includes(key) && (!options.offByDefault || options.on.includes(key));
  }

  /** The settings key a synced conversation is switched on or off by: the workspace setting it was opened under. A copy
   *  opened before that was kept records only the workspace the platform answered with, which for the default
   *  workspace is its slug; it follows the default's switch unless that workspace was switched off by name. */
  sourceKey(source) {
    if (typeof source.syncKey === "string") return source.syncKey;
    const workspace = source.workspace ?? "";
    if (!workspace || this.options().off.includes(workspace) || this.syncsTo(workspace)) return workspace;
    return "";
  }

  hostCurrent(options) {
    if (!options) return;
    assertTransfer(options);
    if (!Object.hasOwn(options.authorization, "workspace") || (options.authorization.workspace ?? null) !== (options.context.workspace ?? null)) {
      throw new ApiError(403, "required_action", "The sync destination is outside this task's authorization.");
    }
  }

  hostWorkspace(entry, ancestors = null, seen = new Set()) {
    if (!entry || seen.has(entry.key)) return undefined;
    seen.add(entry.key);
    const source = this.state.sources[entry.key];
    if (source?.sessionId) return Object.hasOwn(source, "workspace") ? source.workspace || null : undefined;
    const chat = this.appChat(entry.sessionId);
    if (chat) return typeof chat.workspace === "string" ? chat.workspace || null : undefined;
    if (entry.parentCliSessionId) {
      const parent = `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}`;
      return this.hostWorkspace(ancestors?.get(parent) ?? this.readers.get(parent)?.entry, ancestors, seen);
    }
    const destination = this.options().terminalWorkspace;
    return typeof destination === "string" ? destination || null : undefined;
  }

  hostEntryAllowed(entry, ancestors, options, conversation = null) {
    if (!options) return true;
    this.hostCurrent(options);
    if (options.chatId) {
      const chat = this.localChats().find(candidate => candidate.chatId === options.chatId);
      if (!chat || this.keyForChat(chat) !== entry.key || chat.folder !== options.targetFolder || (chat.workspace || null) !== (options.context.workspace ?? null) || !options.pathAllowed?.(chat.folder)) throw new ApiError(403, "required_action", "The selected local chat or its authorized project changed.");
      if (this.options().excludedFolders.some(folder => inFolder(chat.folder, folder, this.home))) throw new ApiError(403, "required_action", "The selected local chat's folder is excluded from sharing.");
    }
    const workspace = this.hostWorkspace(entry, ancestors);
    if (workspace === undefined || workspace !== (options.context.workspace ?? null)) return false;
    if (!conversation) return true;
    let currentFolder = conversation.cwd;
    if (options.chatId) {
      const chat = this.localChats().find(candidate => candidate.chatId === options.chatId);
      try {
        const relocated = entry.profileOwned && chat?.nativeState && chat.landed?.folder === chat.folder && chat.landed?.nativeFolder === conversation.cwd;
        if (!chat || chat.cliSessionId !== entry.sessionId || (!relocated && fs.realpathSync(conversation.cwd) !== fs.realpathSync(chat.folder))) throw new Error("Selected chat folder changed.");
        currentFolder = chat.folder;
      } catch { throw new ApiError(403, "required_action", "The selected transcript does not belong to this chat's authorized project folder."); }
    }
    const allowed = typeof currentFolder === "string" && typeof options.pathAllowed === "function" && options.pathAllowed(currentFolder);
    if (!allowed) options.skipped?.add(entry.key);
    return allowed;
  }

  /** Runs the existing sync worker once within a captured device authorization, without changing the background service. */
  async syncNow(options) {
    if (!options) return this.queueAll();
    options = { ...options, context: { ...options.context }, authorization: { ...options.authorization }, receipts: [], skipped: new Set() };
    this.hostCurrent(options);
    let found;
    if (Object.hasOwn(options, "chatId")) {
      const chat = typeof options.chatId === "string" && options.chatId ? this.localChats().find(candidate => candidate.chatId === options.chatId) : null;
      if (!chat || !isLocalHarness(chat.agent) || typeof chat.workspace !== "string" || (chat.workspace || null) !== (options.context.workspace ?? null)) throw new ApiError(403, "required_action", "Choose an existing local chat in the authorized workspace.");
      if (typeof chat.folder !== "string" || typeof options.pathAllowed !== "function" || !options.pathAllowed(chat.folder)) throw new ApiError(403, "required_action", "The selected chat's folder is outside this device authorization.");
      if (!this.signedIn() || this.macOnly()) throw new ApiError(409, "required_action", "Sync is unavailable while signed out or in Mac-only mode.");
      options.targetFolder = chat.folder;
      const selected = { key: this.keyForChat(chat), harness: chat.agent, sessionId: chat.cliSessionId, ...(chat.nativeState ? { profileOwned: true } : {}) };
      if (!this.hostEntryAllowed(selected, null, options)) throw new ApiError(403, "required_action", "The selected chat's saved sync destination does not match this device authorization.");
      const configured = this.options();
      if (configured.excludedFolders.some(folder => inFolder(chat.folder, folder, this.home)) || !this.readAllowed(selected, null, options)) throw new ApiError(403, "required_action", "The selected chat is excluded from sharing or unavailable for sync.");
      this.hostCurrent(options);
      const located = await require("./local-codex-history").sessionFilesAsync(chat.agent, chat.cliSessionId, { dataDir: this.dataDir, isolated: chat.nativeState === true, rolloutPath: chat.nativeRolloutPath, rolloutPaths: chat.nativeRolloutPaths, env: this.env, home: this.home, folder: chat.folder, ...(chat.nativeState && chat.landed?.folder === chat.folder ? { recordedFolder: chat.landed.nativeFolder } : {}), onlyMain: true, bounded: true, allowed: () => this.readAllowed(selected, null, options) });
      try {
        const file = located.sourcePath?.(located.transcript) ?? path.join(located.root, located.transcript);
        const stat = fs.lstatSync(file);
        found = [{ ...selected, file, size: stat.size, mtimeMs: stat.mtimeMs }];
      } finally { located.dispose(); }
    } else found = await discoverAsync({ dataDir: this.dataDir, env: this.env, home: this.home, since: 0, codexIds: this.codexIds, includeChildren: true });
    const ancestors = new Map(found.map(entry => [entry.key, entry]));
    const entries = found.filter(entry => this.hostEntryAllowed(entry, ancestors, options));
    try {
      await this.process(entries, [], () => {
        this.hostCurrent(options);
        for (const entry of entries) this.readers.delete(entry.key);
      }, options);
      this.hostCurrent(options);
      return { ...this.status(options), skippedSources: options.skipped.size,
        ...(options.chatId ? { mode: "once", targetChatId: options.chatId, backgroundSyncEnabled: this.syncsTo(options.context.workspace || "") } : {}),
        ...(options.skipped.size ? { warning: "Sources without an authorized project folder stayed on this Mac." } : {}), ...(options.receipts.length ? { committed: true, receipt: { status: "synced", ...(options.chatId ? { mode: "once", chatId: options.chatId } : {}), operations: options.receipts } } : {}) };
    } catch (error) {
      if (!options.receipts.length) throw error;
      return { syncedNow: false, committed: true, receipt: { status: "partially_synced", operations: options.receipts }, error: error.message };
    }
  }

  /** Changes the person's sync settings. `{workspace, enabled}` turns sync on or off for one workspace only. */
  configure(patch, hostOptions = null) {
    this.hostCurrent(hostOptions);
    const current = this.options();
    const change = patch && typeof patch === "object" ? { ...patch } : {};
    const ownerAdministration = hostOptions?.ownerAdministration === true;
    const { config } = change;
    delete change.config;
    if (config !== undefined) {
      if (typeof config !== "boolean") throw new ApiError(400, "invalid_request", "Invalid sync setting: config.");
      if (hostOptions && !ownerAdministration) throw new ApiError(403, "required_action", "Account-wide owner administration is required for config sync.");
    }
    const destinations = new Set();
    if (ownerAdministration && hostOptions.authorization.authority !== "owner-administration") throw new ApiError(403, "required_action", "Account-wide owner administration is required for global sync preferences.");
    if (ownerAdministration) {
      const arrays = new Set(["off", "on", "excludedFolders", "excludedChats"]);
      const booleans = new Set(["enabled", "offByDefault", "terminal", "cloudFolders"]);
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new ApiError(400, "invalid_request", "Send sync settings as an object.");
      for (const [key, value] of Object.entries(change)) {
        if (arrays.has(key)) {
          if (!Array.isArray(value) || value.some(item => typeof item !== "string")) throw new ApiError(400, "invalid_request", `Invalid sync setting: ${key}.`);
          if (key === "on" || key === "off") for (const workspace of [...(current[key] ?? []), ...value]) destinations.add(workspace || null);
        } else if (booleans.has(key)) {
          if (typeof value !== "boolean") throw new ApiError(400, "invalid_request", `Invalid sync setting: ${key}.`);
        } else if (key === "workspace" || key === "terminalWorkspace") {
          if (typeof value !== "string" && !(key === "terminalWorkspace" && value === null)) throw new ApiError(400, "invalid_request", `Invalid sync setting: ${key}.`);
          if (key === "terminalWorkspace" && value === null) change.terminalWorkspace = hostOptions.context.workspace ?? "";
          destinations.add(change[key] || null);
        } else if (key !== "backfillDays" || !Number.isInteger(value) || value < 0 || value > 3650) throw new ApiError(400, "invalid_request", `Invalid sync setting: ${key}.`);
      }
    }
    if (hostOptions && !ownerAdministration) {
      const workspace = hostOptions.context.workspace || "";
      for (const [key, value] of Object.entries(change)) {
        if (key === "workspace" || key === "terminalWorkspace") {
          if (value !== workspace) throw new ApiError(403, "required_action", "Choose the authorized sync workspace.");
          if (key === "terminalWorkspace" && value !== current.terminalWorkspace) throw new ApiError(403, "required_action", "Retargeting all Terminal sessions requires global sync authorization.");
        } else if (key === "on" || key === "off") {
          if (!Array.isArray(value) || [...new Set([...(current[key] ?? []), ...value])].some(item => item !== workspace && (current[key] ?? []).includes(item) !== value.includes(item))) {
            throw new ApiError(403, "required_action", "This change affects another workspace's sync settings.");
          }
        } else if (key !== "enabled" && JSON.stringify(value) !== JSON.stringify(current[key])) {
          throw new ApiError(403, "required_action", "Global sync preferences require authorization for every affected workspace.");
        }
      }
      if (typeof change.enabled === "boolean" && typeof change.workspace !== "string") throw new ApiError(403, "required_action", "Name the authorized workspace before changing sync.");
    }
    if (typeof change.workspace === "string" && typeof change.enabled === "boolean") {
      if (current.offByDefault) change.on = change.enabled ? [...new Set([...current.on, change.workspace])] : current.on.filter((entry) => entry !== change.workspace);
      change.off = change.enabled ? current.off.filter((entry) => entry !== change.workspace) : [...current.off, change.workspace];
    }
    delete change.workspace;
    delete change.enabled;
    const next = settingsOf({ ...current, ...change });
    if (ownerAdministration) {
      // A global restart uses the existing worker's real destinations. Never
      // substitute the administration request's workspace for any of them.
      const enabled = workspace => !next.off.includes(workspace || "") && (!next.offByDefault || next.on.includes(workspace || ""));
      if (next.terminal && enabled(next.terminalWorkspace ?? this.workspace())) destinations.add((next.terminalWorkspace ?? this.workspace()) || null);
      for (const source of Object.values(this.state.sources)) if (source.sessionId && !source.dropped && !source.stopped && !source.hostAuthorizationRequired && enabled(source.syncKey ?? source.workspace)) destinations.add(source.workspace || null);
      for (const chat of this.localChats()) {
        const workspace = typeof chat.workspace === "string" ? chat.workspace : this.workspace() || "";
        if (enabled(workspace)) destinations.add(workspace || null);
      }
      if (typeof hostOptions.destinationAllowed !== "function" || [...destinations].some(workspace => !hostOptions.destinationAllowed(workspace))) throw new ApiError(403, "required_action", "Authorize every affected sync destination before changing global preferences.");
    }
    this.hostCurrent(hostOptions);
    this.settings.write({ localSync: next });
    if (ownerAdministration) {
      return (async () => {
        try {
          this.hostCurrent(hostOptions);
          this.start();
          this.hostCurrent(hostOptions);
          await this.queueAll();
          this.hostCurrent(hostOptions);
          const status = this.status();
          this.hostCurrent(hostOptions);
          this.onChange(status);
          return { ...status, saved: true, syncedNow: true, committed: true, receipt: { status: "configured" } };
        } catch (error) {
          return { saved: true, syncedNow: false, committed: true, receipt: { status: "configured_sync_incomplete" }, error: error.message };
        }
      })();
    }
    if (config !== undefined) this.configSync?.setEnabled(config);
    if (hostOptions) return this.syncNow(hostOptions).then(status => ({ ...status, saved: true, syncedNow: status.syncedNow !== false, committed: true, receipt: { status: status.syncedNow === false ? "configured_sync_incomplete" : "configured", ...(status.receipt ? { sync: status.receipt } : {}) } }), error => ({ saved: true, syncedNow: false, committed: true, receipt: { status: "configured" }, error: error.message }));
    this.start();
    this.queueAll();
    this.onChange(this.status());
    return this.status();
  }

  status(hostOptions = null) {
    this.hostCurrent(hostOptions);
    const options = this.options();
    const allSources = Object.entries(this.state.sources);
    if (hostOptions) {
      const permitted = allSources.filter(([key, source]) => Object.hasOwn(source, "workspace") && (source.workspace || null) === (hostOptions.context.workspace ?? null)
        && typeof source.folder === "string" && hostOptions.pathAllowed?.(source.folder.startsWith("~/") ? path.join(this.home, source.folder.slice(2)) : source.folder));
      const sources = permitted.map(([, source]) => source);
      return { workspace: hostOptions.context.workspace, enabled: this.syncsTo(hostOptions.context.workspace || ""),
        synced: sources.filter(source => source.sessionId && !source.dropped && !source.stopped).length,
        stopped: sources.filter(source => source.stopped && !source.dropped).slice(0, 50).map(source => ({ title: source.title ?? null, folder: source.folder, reason: STOPPED[source.stopped] ?? STOPPED.not_mirror })),
        failing: sources.filter(source => source.lastFailure && !source.stopped && !source.dropped).slice(0, 50).map(source => ({ title: source.title ?? null, folder: source.folder, status: source.lastFailure.status, code: source.lastFailure.code, at: source.lastFailure.at, attempts: source.failures ?? 1 })),
        pending: permitted.reduce((sum, [key]) => sum + (this.pending.get(key)?.size ?? 0), 0),
        lastSyncedAt: sources.map(source => source.syncedAt).filter(Boolean).sort().at(-1) ?? null,
        config: this.configSync?.status() ?? null,
        folders: [...new Set(sources.map(source => source.folder))].sort().slice(0, 200) };
    }
    const sources = allSources.map(([, source]) => source);
    return {
      ...options,
      workspace: this.workspace() || "",
      enabled: this.syncsTo(this.workspace() || ""),
      active: this.running && !this.disabledByPlatform,
      platformOff: this.disabledByPlatform,
      synced: sources.filter((source) => source.sessionId && !source.dropped && !source.stopped).length,
      stopped: sources.filter((source) => source.stopped && !source.dropped).slice(0, 50).map((source) => ({ title: source.title ?? null, folder: source.folder ?? null, reason: STOPPED[source.stopped] ?? STOPPED.not_mirror })),
      failing: sources.filter((source) => source.lastFailure && !source.stopped && !source.dropped).slice(0, 50).map((source) => ({ title: source.title ?? null, folder: source.folder ?? null, status: source.lastFailure.status, code: source.lastFailure.code, at: source.lastFailure.at, attempts: source.failures ?? 1 })),
      pending: [...this.pending.values()].reduce((sum, map) => sum + map.size, 0),
      lastSyncedAt: this.lastSyncedAt,
      error: this.lastError,
      config: this.configSync?.status() ?? null,
      folders: [...new Set(sources.map((source) => source.folder).filter(Boolean))].sort().slice(0, 200),
      cloudCopy: this.cloudCopyStatus(sources),
    };
  }

  /** What is kept in the cloud beside the synced messages (`cloudCopy()`), with each failing chat named as the Sync row names it. */
  cloudCopyStatus(sources) {
    let copy = null;
    try { copy = this.cloudCopy(); } catch {}
    if (!copy) return null;
    const named = new Map(sources.filter((source) => source.sessionId).map((source) => [source.sessionId, source]));
    return {
      ...copy,
      failing: (copy.failing ?? []).slice(0, 50).map((chat) => ({ ...chat, title: named.get(chat.sessionId)?.title ?? null, folder: named.get(chat.sessionId)?.folder ?? null })),
    };
  }

  start() {
    if (!this.hasSyncScope()) { this.stop(); return; }
    if (this.running || !this.signedIn() || this.macOnly()) return;
    this.running = true;
    for (const root of watchRoots(this.env, this.home, this.dataDir)) {
      try {
        this.watchers.push(this.watchFn(root, { recursive: true, persistent: false }, (_event, name) => this.onFileEvent(root, name)));
      } catch (error) {
        this.log(`could not watch ${root}`, error);
      }
    }
    this.sweepTimer = this.timers.setInterval(() => this.sweep(), SWEEP_MS);
    this.firstTimer = this.timers.setTimeout(() => this.sweep(true), FIRST_SWEEP_DELAY_MS);
  }

  stop() {
    if (this.running) this.generation += 1;
    this.running = false;
    for (const watcher of this.watchers.splice(0)) {
      try {
        watcher.close();
      } catch {}
    }
    if (this.sweepTimer) this.timers.clearInterval(this.sweepTimer);
    if (this.firstTimer) this.timers.clearTimeout(this.firstTimer);
    if (this.settleTimer) this.timers.clearTimeout(this.settleTimer);
    this.sweepTimer = this.firstTimer = this.settleTimer = null;
  }

  /** After sign-out: stop, and forget which cloud sessions belonged to the account that signed out. */
  signedOut() {
    this.generation += 1;
    this.stop();
    this.configSync?.stop();
    this.state = { sources: {} };
    this.pending.clear();
    this.readers.clear();
    this.retryAt.clear();
    this.lastError = null;
    this.disabledByPlatform = false;
    this.platformCheckedAt = 0;
    this.saveState();
  }

  onFileEvent(root, name) {
    if (!this.hasSyncScope()) return;
    if (!name || !String(name).endsWith(".jsonl")) return;
    const file = path.join(root, String(name));
    this.queue.add(file);
    if (this.settleTimer) return;
    this.settleTimer = this.timers.setTimeout(() => {
      this.settleTimer = null;
      this.drainFiles();
    }, SETTLE_MS);
  }

  async drainFiles() {
    if (!this.hasSyncScope()) return;
    const files = new Set(this.queue);
    this.queue.clear();
    const generation = this.generation;
    const found = (await discoverAsync({ dataDir: this.dataDir, env: this.env, home: this.home, since: this.now() - 10 * 60_000, codexIds: this.codexIds, includeChildren: true })).filter((entry) => files.has(entry.file));
    if (generation !== this.generation) return;
    await this.process(found);
  }

  queueAll(hostOptions = null) {
    if (hostOptions) return this.syncNow(hostOptions);
    const reset = () => {
      for (const map of this.pending.values()) map.clear();
      this.readers.clear();
      this.retryAt.clear();
      for (const source of Object.values(this.state.sources)) delete source.readThrough;
    };
    this.lastSweep = 0;
    return this.running ? this.sweep(true, reset) : this.process([], [], reset);
  }

  async sweep(full = false, beforeRead = null) {
    if (!this.running || !this.hasSyncScope()) return beforeRead ? this.process([], [], beforeRead) : undefined;
    const since = full || !this.lastSweep ? this.now() - this.options().backfillDays * 86_400_000 : this.lastSweep - SWEEP_MS;
    this.lastSweep = this.now();
    const own = full ? this.appSessionKeys() : new Set();
    const generation = this.generation;
    const discovered = await discoverAsync({ dataDir: this.dataDir, env: this.env, home: this.home, since: own.size ? 0 : since, codexIds: this.codexIds, includeChildren: true });
    if (generation !== this.generation) return beforeRead ? this.process([], [], beforeRead) : undefined;
    const entries = new Map(discovered.map((entry) => [entry.key, entry]));
    const found = discovered.filter((entry) => entry.mtimeMs >= since || belongsTo(entry, own, entries));
    const retry = Object.keys(this.state.sources).filter((key) => this.pending.get(key)?.size);
    await this.process(found, retry, () => {
      beforeRead?.();
      for (const [key, reader] of this.readers) {
        if (this.now() - (reader.touchedAt ?? 0) > READER_IDLE_MS && !this.pending.get(key)?.size) this.readers.delete(key);
      }
    });
  }

  startingIn(cwd) {
    if (!cwd) return false;
    const real = (folder) => { try { return fs.realpathSync(folder); } catch { return folder; } };
    try {
      return this.startingChats().some((folder) => real(folder) === real(cwd));
    } catch {
      return false;
    }
  }

  appSessionKeys() {
    try {
      return new Set(this.localChats().map((chat) => this.keyForChat(chat)).filter(Boolean));
    } catch {
      return new Set();
    }
  }

  /** After a turn of one of the app's chats ends: its file is read again from the start, so a first turn, which ran
   *  before the chat knew its CLI session, is sent now. */
  async chatFinished(chat) {
    const key = this.keyForChat(chat);
    if (!key || !this.running) return;
    const generation = this.generation;
    const found = await discoverAsync({ dataDir: this.dataDir, env: this.env, home: this.home, since: 0, codexIds: this.codexIds, includeChildren: true });
    if (generation !== this.generation) return;
    const entries = new Map(found.map((entry) => [entry.key, entry]));
    const own = found.filter((entry) => belongsTo(entry, new Set([key]), entries));
    if (this.processing) {
      this.urgent.push({ entries: own, parents: entries, beforeRead: () => this.readers.delete(key) });
      return;
    }
    await this.process(own, [], () => this.readers.delete(key));
  }

  async process(entries, retryKeys = [], beforeRead = null, hostOptions = null) {
    this.hostCurrent(hostOptions);
    const generation = this.generation;
    while (this.processing) { await this.processing; this.hostCurrent(hostOptions); }
    if (generation !== this.generation) return;
    beforeRead?.();
    if ((!this.running && !hostOptions) || (!hostOptions?.chatId && !this.hasSyncScope()) || !this.signedIn() || this.macOnly()) {
      if (hostOptions) throw new ApiError(409, "required_action", "Sync is unavailable while signed out, in Mac-only mode, or turned off for all workspaces.");
      return;
    }
    const processing = this.processEntries(entries, retryKeys, hostOptions);
    this.processing = processing;
    try {
      return await processing;
    } finally {
      if (this.processing === processing) this.processing = null;
    }
  }

  async processEntries(entries, retryKeys, hostOptions = null) {
    this.busy = true;
    const generation = this.generation;
    try {
      if (!(await this.platformAllows(hostOptions)) || generation !== this.generation) return;
      this.hostCurrent(hostOptions);
      const seen = new Set();
      const parents = new Map(entries.map((entry) => [entry.key, entry]));
      // Ancestors may predate the incremental sweep. Resolve only the ancestors of changed entries.
      if (entries.some((entry) => entry.parentCliSessionId) || retryKeys.some((key) => this.readers.get(key)?.entry?.parentCliSessionId)) {
        for (const entry of await discoverAsync({ dataDir: this.dataDir, env: this.env, home: this.home, since: 0, codexIds: this.codexIds, includeChildren: true })) parents.set(entry.key, entry);
      }
      const visit = async (entry, ancestry = new Set(), ofChild = false) => {
        if (generation !== this.generation || seen.has(entry.key) || ancestry.has(entry.key)) return;
        if (!ofChild && this.readThrough(entry, hostOptions)) return;
        ancestry.add(entry.key);
        if (entry.parentCliSessionId) {
          const parent = parents.get(`${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}`);
          if (parent) await visit(parent, ancestry, true);
        }
        seen.add(entry.key);
        await this.syncOne(entry, parents, hostOptions);
        if (this.now() - (this.savedAt ?? 0) >= SAVE_EVERY_MS) {
          this.saveState();
          this.savedAt = this.now();
        }
      };
      const drainUrgent = async () => {
        if (hostOptions) return;
        while (this.urgent.length && this.running && generation === this.generation) {
          const job = this.urgent.shift();
          for (const [key, entry] of job.parents) if (!parents.has(key)) parents.set(key, entry);
          job.beforeRead?.();
          for (const entry of job.entries) { seen.delete(entry.key); await visit(entry); }
        }
      };
      for (const entry of entries) {
        if ((!this.running && !hostOptions) || generation !== this.generation) break;
        await drainUrgent();
        await visit(entry);
      }
      await drainUrgent();
      for (const key of retryKeys) {
        if (generation !== this.generation) break;
        const reader = this.readers.get(key);
        if (reader && !seen.has(key)) {
          const entry = reader.entry ?? { ...reader, key };
          await visit(entry);
        }
      }
    } finally {
      this.busy = false;
      this.saveState();
      this.onChange(this.status());
      if (this.queue.size && this.running && !this.settleTimer) this.settleTimer = this.timers.setTimeout(() => { this.settleTimer = null; this.drainFiles(); }, SETTLE_MS);
    }
  }

  /** Whether the platform takes mirrors (its switch is on); asked at most once a minute. */
  async platformAllows(hostOptions = null) {
    this.hostCurrent(hostOptions);
    if (hostOptions) {
      const answer = await this.api.request("GET", "/threads/local", undefined, hostOptions.context);
      this.hostCurrent(hostOptions);
      return answer?.enabled !== false;
    }
    if (this.platformCheckedAt && this.now() - this.platformCheckedAt < 60_000) return !this.disabledByPlatform;
    this.platformCheckedAt = this.now();
    try {
      const answer = await this.api.request("GET", "/threads/local");
      this.disabledByPlatform = answer?.enabled === false;
    } catch (error) {
      if (error?.status === 404) this.disabledByPlatform = true;
      else if (error?.status === 401) {
        this.stop();
        return false;
      }
    }
    return !this.disabledByPlatform;
  }

  appChat(sessionId) {
    try {
      return this.localChats().find((chat) => chat.cliSessionId === sessionId) ?? null;
    } catch {
      return null;
    }
  }

  /** A native child belongs to the app chat that owns its ancestor, without borrowing its turn provenance. */
  appChatFor(entry) {
    if (entry.profileOwned && entry.harness === "codex") {
      const owner = this.localChats().find(chat => chat.nativeState && (chat.cliSessionId === entry.sessionId || chat.nativeRolloutPaths?.[entry.sessionId]));
      if (owner) return owner;
    }
    const seen = new Set();
    let current = entry;
    while (current && !seen.has(current.key)) {
      seen.add(current.key);
      const chat = this.appChat(current.sessionId);
      if (chat) return chat;
      if (!current.parentCliSessionId) break;
      const key = `${current.parentEngine || current.harness}:${current.parentCliSessionId}`;
      current = this.readers.get(key)?.entry ?? { key, sessionId: current.parentCliSessionId };
    }
    return null;
  }

  nativePath(entry) {
    if (!entry.profileOwned || entry.harness !== "codex") return null;
    const chat = this.appChatFor(entry);
    const selected = chat?.cliSessionId === entry.sessionId ? chat.nativeRolloutPath : chat?.nativeRolloutPaths?.[entry.sessionId];
    if (typeof selected !== "string" || !path.isAbsolute(selected)) return null;
    try {
      const root = fs.realpathSync(require("./local-native-state").nativeEnvironment(this.dataDir, this.env).CODEX_HOME);
      const file = fs.realpathSync(fs.existsSync(selected) ? selected : `${selected}.zst`);
      return file.startsWith(`${root}${path.sep}`) ? file : null;
    } catch { return null; }
  }

  /** Why this conversation is not mirrored, or null when it is. */
  leftOut(entry, conversation, chat) {
    const options = this.options();
    if (options.excludedChats.includes(entry.key)) return "chat";
    if (entry.parentCliSessionId && options.excludedChats.includes(`${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}`)) return "chat";
    if (!chat && !options.terminal) return "terminal";
    if (options.excludedFolders.some((folder) => inFolder(conversation.cwd, folder, this.home) || (chat?.folder && inFolder(chat.folder, folder, this.home)))) return "folder";
    if (!conversation.userTurns) return "empty";
    return null;
  }

  leftOutTree(entry, conversation, chat = this.appChatFor(entry)) {
    const own = this.leftOut(entry, conversation, chat);
    if (own) return own;
    const seen = new Set();
    let key = entry.parentCliSessionId ? `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}` : null;
    while (key && !seen.has(key)) {
      seen.add(key);
      const ancestor = this.readers.get(key);
      if (!ancestor) return "parent";
      const reason = this.leftOut(ancestor.entry, ancestor.conversation, this.appChatFor(ancestor.entry));
      if (reason) return reason;
      key = ancestor.entry.parentCliSessionId ? `${ancestor.entry.parentEngine || ancestor.entry.harness}:${ancestor.entry.parentCliSessionId}` : null;
    }
    return null;
  }

  readAllowed(entry, ancestors = null, hostOptions = null) {
    if ((!hostOptions?.chatId && !this.hasSyncScope()) || !this.signedIn() || this.macOnly()) return false;
    const options = this.options();
    const seen = new Set();
    for (let key = entry.key; key && !seen.has(key);) {
      seen.add(key);
      const source = this.state.sources[key];
      if (source?.dropped || (source?.hostAuthorizationRequired && !hostOptions) || source?.stopped || options.excludedChats.includes(key)) return false;
      const ancestor = key === entry.key ? entry : ancestors?.get(key) ?? this.readers.get(key)?.entry;
      key = ancestor?.parentCliSessionId ? `${ancestor.parentEngine || ancestor.harness}:${ancestor.parentCliSessionId}` : source?.parentKey;
    }
    const source = this.state.sources[entry.key];
    const parentKey = entry.parentCliSessionId ? `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}` : null;
    const parent = parentKey ? this.state.sources[parentKey] : null;
    if (parentKey && (options.excludedChats.includes(parentKey) || !parent?.sessionId || parent.dropped || parent.stopped)) return false;
    const chat = this.appChatFor(entry);
    if (chat?.lifted) return false;
    if (entry.profileOwned && !chat) return false;
    if (chat?.nativeState && !entry.profileOwned) return false;
    if (entry.profileOwned && entry.harness === "codex" && entry.file) {
      try { if (this.nativePath(entry) !== fs.realpathSync(entry.file)) return false; }
      catch { return false; }
    }
    if (!chat && !options.terminal) return false;
    const workspace = parent ? this.sourceKey(parent) : source?.sessionId ? this.sourceKey(source)
      : chat ? (typeof chat.workspace === "string" ? chat.workspace : this.workspace() || "")
      : options.terminalWorkspace ?? (this.workspace() || "");
    return Boolean(hostOptions?.chatId) || this.syncsTo(workspace);
  }

  fingerprint(entry) {
    const parentKey = entry.parentCliSessionId ? `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}` : null;
    const chat = parentKey ? null : this.appChat(entry.sessionId);
    return fingerprintOf(this.nativePath(entry) ?? entry.file, parentKey, chat, chat ? this.recordedRuns(chat) : []);
  }

  readThrough(entry, hostOptions) {
    const known = this.state.sources[entry.key];
    if (hostOptions || !known?.readThrough || this.pending.get(entry.key)?.size) return false;
    if (entry.parentCliSessionId && known.parentKey !== `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}`) return false;
    return known.readThrough === this.fingerprint(entry);
  }

  async syncOne(entry, ancestors = null, hostOptions = null) {
    if (entry.profileOwned && entry.harness === "codex") {
      const file = this.nativePath(entry);
      if (!file) return;
      const stat = fs.statSync(file);
      entry = { ...entry, file, size: stat.size, mtimeMs: stat.mtimeMs };
    }
    if (!this.hostEntryAllowed(entry, ancestors, hostOptions)) return;
    const generation = this.generation;
    if (!this.readAllowed(entry, ancestors, hostOptions)) return;
    if (this.retryAt.get(entry.key) > this.now()) return;
    const fingerprint = this.fingerprint(entry);
    let reader = this.readers.get(entry.key);
    if (!reader || reader.file !== entry.file) {
      if (reader) this.pending.delete(entry.key);
      const known = this.state.sources[entry.key];
      reader = new TranscriptReader({ ...entry, pagesLongTurns: !known || known.pagesLongTurns === true || Object.keys(known.sent ?? {}).length === 0 });
      reader.entry = entry;
      this.readers.set(entry.key, reader);
    }
    reader.touchedAt = this.now();
    let interrupted = false;
    try {
      await reader.readAsync(() => {
        const allowed = generation === this.generation && this.readAllowed(entry, ancestors, hostOptions) && this.hostEntryAllowed(entry, ancestors, hostOptions);
        if (!allowed) interrupted = true;
        return allowed;
      });
    } catch (error) {
      if (hostOptions?.chatId) throw error;
      this.log(`could not read ${entry.file}`, error);
      return;
    }
    this.hostCurrent(hostOptions);
    if (interrupted && hostOptions?.chatId) throw new ApiError(403, "required_action", "The selected local chat changed while its transcript was being read.");
    if (interrupted || generation !== this.generation || !this.readAllowed(entry, ancestors, hostOptions)) return;
    const conversation = reader.conversation;
    if (!this.hostEntryAllowed(entry, ancestors, hostOptions, conversation)) return;
    const pending = this.pending.get(entry.key) ?? new Map();
    this.pending.set(entry.key, pending);
    for (const message of conversation.takeChanged()) pending.set(message.id, message);
    const parentKey = entry.parentCliSessionId ? `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}` : null;
    const parent = parentKey ? this.state.sources[parentKey] : null;
    const chat = this.appChatFor(entry);
    // A child is never silently promoted to an unrelated task or another workspace.
    if (parentKey && (!parent?.sessionId || parent.dropped || parent.stopped)) { pending.clear(); return; }
    if (!chat && !this.state.sources[entry.key]?.sessionId && this.startingIn(conversation.cwd)) {
      this.readers.delete(entry.key);
      pending.clear();
      return;
    }
    const source = this.state.sources[entry.key] ?? { sent: {} };
    if (reader.pagesLongTurns) source.pagesLongTurns = true;
    source.folder = folderLabel(conversation.cwd, this.home);
    this.state.sources[entry.key] = source;
    if (source.dropped || source.stopped || this.leftOutTree(entry, conversation, chat)) {
      pending.clear();
      if (!hostOptions && !source.dropped && !source.stopped && this.leftOut(entry, conversation, chat) === "empty") source.readThrough = fingerprint;
      return;
    }
    const workspace = hostOptions?.chatId ? hostOptions.context.workspace || "" : parent ? this.sourceKey(parent) : source.sessionId ? this.sourceKey(source)
      : chat ? (typeof chat.workspace === "string" ? chat.workspace : this.workspace() || "")
      : this.options().terminalWorkspace ?? (this.workspace() || "");
    if (!hostOptions?.chatId && !this.syncsTo(workspace)) {
      pending.clear();
      return;
    }
    const runs = chat && !parentKey ? this.recordedRuns(chat) : [];
    const all = chat && !parentKey ? conversation.all() : [];
    const sentHash = (message) => hashOf(message, runForMessage(message, all, runs));
    // A finished reach changes the run even when the CLI transcript has no new bytes.
    const pace = pacer();
    for (const message of all) {
      if (message.role === "user" && source.sent[message.id] !== sentHash(message)) pending.set(message.id, message);
      await pace();
    }
    for (const [id, message] of pending) {
      if (source.sent[id] === sentHash(message)) pending.delete(id);
      await pace();
    }
    this.hostCurrent(hostOptions);
    if (generation !== this.generation || !this.readAllowed(entry, ancestors, hostOptions)) return;
    const recordedState = ["unknown", "working", "completed", "failed", "cancelled"].includes(conversation.recordedState) ? conversation.recordedState : "unknown";
    const raw = (!parentKey && chat?.title) || reader.title || null;
    const title = raw ? capTitle(redactPlainText(raw).text) : null;
    if (!pending.size && (source.title === title || !source.sessionId) && (!parentKey || source.parentKey === parentKey) && source.recordedState === recordedState) {
      if (hostOptions?.chatId && hostOptions.includeLocalServices === true && source.sessionId && conversation.cwd) {
        this.hostCurrent(hostOptions);
        await this.onTurnSynced({ sessionId: source.sessionId, workspace: source.workspace || null, folder: chat?.folder || conversation.cwd, harness: entry.harness, nativeId: entry.sessionId, ...(entry.profileOwned ? { nativeState: true, nativeRolloutPath: this.appChatFor(entry)?.nativeRolloutPath ?? entry.file, nativeRolloutPaths: this.appChatFor(entry)?.nativeRolloutPaths, nativeFolder: chat?.landed?.folder === chat?.folder ? chat?.landed?.nativeFolder : null } : {}), syncedAt: source.syncedAt }, hostOptions);
        this.hostCurrent(hostOptions);
      }
      if (!hostOptions) source.readThrough = fingerprint;
      return;
    }
    try {
      if (hostOptions) {
        source.hostAuthorizationRequired = true;
        this.saveState({ strict: true });
      }
      if (!source.sessionId || (parentKey && source.parentKey !== parentKey)) await this.openThread(entry, source, conversation, chat, title, workspace, hostOptions);
      this.hostCurrent(hostOptions);
      const status = recordedState === "working" ? "running" : "idle";
      const masked = [];
      for (const message of pending.values()) {
        masked.push({ original: message, sent: withRun(redactMessage({ ...message, parts: this.maskParts(message.parts) }), runForMessage(message, all, runs)) });
        await pace();
      }
      const groups = batches(masked);
      if (!groups.length) groups.push([]);
      while (groups.length) {
        this.hostCurrent(hostOptions);
        if (!this.hostEntryAllowed(entry, ancestors, hostOptions, conversation)) return;
        const group = groups.shift();
        if (generation !== this.generation || !this.readAllowed(entry, ancestors, hostOptions) || source.dropped || source.stopped || (!hostOptions?.chatId && !this.syncsTo(workspace)) || this.leftOutTree(entry, conversation)) {
          pending.clear();
          return;
        }
        let answer;
        const sentRecordedState = groups.length ? "unknown" : recordedState;
        try {
          answer = await this.api.request("PUT", `/sessions/${encodeURIComponent(source.sessionId)}/mirror`, { messages: group.map((item) => item.sent), ...(title ? { title } : {}), status, recorded_state: sentRecordedState }, { ...(hostOptions?.context ?? {}), workspace: source.workspace || null, background: true });
        } catch (error) {
          if (error?.status !== 413 || group.length < 2) throw error;
          const half = Math.ceil(group.length / 2);
          groups.unshift(group.slice(0, half), group.slice(half));
          continue;
        }
        if (generation !== this.generation) return;
        for (const { original } of group) {
          source.sent[original.id] = sentHash(original);
          pending.delete(original.id);
        }
        source.recordedState = sentRecordedState;
        source.syncedAt = answer?.syncedAt ?? null;
        this.lastSyncedAt = source.syncedAt ?? new Date(this.now()).toISOString();
        hostOptions?.receipts?.push({ status: "messages_synced", sessionId: source.sessionId, messages: group.length });
        this.hostCurrent(hostOptions);
      }
      source.title = title;
      if (!hostOptions && !pending.size) source.readThrough = fingerprint;
      delete source.hostAuthorizationRequired;
      source.failures = 0;
      delete source.lastFailure;
      if (!this.state.announced) {
        this.state.announced = true;
        this.onFirstSync({ workspace: source.workspace });
      }
      this.retryAt.delete(entry.key);
      this.lastError = null;
      if (generation !== this.generation || !this.readAllowed(entry, ancestors, hostOptions) || (!hostOptions?.chatId && !this.syncsTo(workspace)) || this.leftOutTree(entry, conversation)) return;
      if (!parentKey && (status === "idle" || hostOptions?.chatId && hostOptions.includeLocalServices === true) && conversation.cwd) {
        try {
          const copy = this.onTurnSynced({ sessionId: source.sessionId, workspace: source.workspace || null, folder: chat?.folder || conversation.cwd, harness: entry.harness, nativeId: entry.sessionId, ...(entry.profileOwned ? { nativeState: true, nativeRolloutPath: this.appChatFor(entry)?.nativeRolloutPath ?? entry.file, nativeRolloutPaths: this.appChatFor(entry)?.nativeRolloutPaths, nativeFolder: chat?.landed?.folder === chat?.folder ? chat?.landed?.nativeFolder : null } : {}), syncedAt: source.syncedAt }, hostOptions);
          if (hostOptions) { await copy; this.hostCurrent(hostOptions); }
        } catch (error) {
          if (hostOptions) throw error;
          this.log("could not queue the folder", error);
        }
      }
    } catch (error) {
      if (hostOptions) {
        if (error?.code !== "required_action") this.failed(entry, source, error);
        throw error;
      }
      this.failed(entry, source, error);
    }
  }

  /** The pictures a tool call in a conversation on this Mac returned, for a cloud `sessionId` or a local `chat`; empty when the transcript is not here. */
  async toolImages({ sessionId, chat, callId }) {
    const key = chat ? this.keyForChat(chat) : Object.keys(this.state.sources).find((candidate) => this.state.sources[candidate].sessionId === sessionId);
    if (!key) return [];
    const file = this.readers.get(key)?.file ?? (await discoverAsync({ dataDir: this.dataDir, env: this.env, home: this.home, includeChildren: true })).find((entry) => entry.key === key)?.file;
    return file ? readToolImages(file, callId) : [];
  }

  recordedRuns(chat) {
    try {
      return this.runsFor(chat) ?? [];
    } catch {
      return [];
    }
  }

  async openThread(entry, source, conversation, chat, title, workspace, hostOptions = null) {
    this.hostCurrent(hostOptions);
    if (hostOptions && (workspace || null) !== (hostOptions.context.workspace ?? null)) throw new ApiError(403, "required_action", "This conversation syncs to another workspace.");
    const parent = entry.parentCliSessionId ? this.state.sources[`${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}`] : null;
    const landing = !hostOptions && typeof parent?.workspace === "string" ? parent.workspace : workspace;
    const environment = conversation.environment?.cwd ? { ...conversation.environment, cwd: folderLabel(conversation.environment.cwd, this.home) } : conversation.environment;
    const created = await this.api.request("POST", "/threads/local", {
      harness: entry.harness,
      sourceSessionId: entry.sessionId,
      ...(entry.parentCliSessionId ? { parentSourceSessionId: entry.parentCliSessionId, parentHarness: entry.parentEngine || entry.harness } : {}),
      origin: chat ? "app" : "terminal",
      ...(!source.sessionId && typeof chat?.startRequestId === "string" && chat.startRequestId ? { startRequestId: chat.startRequestId.slice(0, 200) } : {}),
      ...(environment ? { environment } : {}),
      ...(conversation.model ? { llm: conversation.model } : {}),
      ...(title ? { title } : {}),
      ...(source.folder ? { folder: capFolder(source.folder) } : {}),
      machine: this.machine,
    }, { ...(hostOptions?.context ?? {}), workspace: landing || null, background: true });
    if (hostOptions && created.workspace !== undefined && (created.workspace || null) !== (hostOptions.context.workspace ?? null)) throw new ApiError(403, "required_action", "The synced conversation belongs to another workspace.");
    Object.assign(source, { sessionId: created.sessionId, playgroundId: created.playgroundId ?? null, workspace: typeof created.workspace === "string" ? created.workspace : workspace, ...(entry.parentCliSessionId ? { parentKey: `${entry.parentEngine || entry.harness}:${entry.parentCliSessionId}` } : {}), syncKey: workspace, origin: chat ? "app" : "terminal" });
    hostOptions?.receipts?.push({ status: "thread_opened", sessionId: source.sessionId, playgroundId: source.playgroundId });
    this.hostCurrent(hostOptions);
    if (chat?.chatId) this.onThreadOpened({ chatId: chat.chatId, sessionId: source.sessionId, playgroundId: source.playgroundId ?? null, workspace: source.workspace || null });
  }

  /** The cloud threads that copy one of the app's own local chats, which the sidebar already lists as that chat. A
   *  thread the chat went on in, in place, is that chat from then on and is listed as itself. */
  appThreadIds() {
    const chats = new Set();
    try {
      for (const chat of this.localChats()) if (chat.cliSessionId) chats.add(this.keyForChat(chat));
    } catch {}
    return new Set(Object.entries(this.state.sources)
      .filter(([key, source]) => source.playgroundId && (source.origin === "app" || chats.has(key)) && !this.continuedInPlace(source))
      .map(([, source]) => source.playgroundId));
  }

  /** Whether the app's local chat went on in the cloud in its own synced thread, which then stands for it. */
  continuedHere(chat) {
    const key = this.keyForChat(chat);
    const source = key ? this.state.sources[key] : null;
    return Boolean(source && this.continuedInPlace(source));
  }

  continuedInPlace(source) {
    return source.stopped === "continued" && Boolean(source.playgroundId) && source.continuedTo?.playgroundId === source.playgroundId;
  }

  failed(entry, source, error) {
    const status = error?.status;
    if (status === 401) {
      this.stop();
      this.lastError = "Sign in again to keep syncing.";
      return;
    }
    if (status === 404 && source.sessionId) {
      // The thread was deleted on the web: the person put it away, so it is not made again.
      source.dropped = true;
      this.pending.get(entry.key)?.clear();
      return;
    }
    if (status === 409 && error?.code === "continued_in_cloud" && source.sessionId) {
      const to = error.details?.continued_to ?? {};
      const first = source.stopped !== "continued";
      Object.assign(source, { stopped: "continued", continuedTo: { sessionId: to.session_id ?? null, playgroundId: to.playground_id ?? source.playgroundId ?? null } });
      this.pending.get(entry.key)?.clear();
      this.retryAt.delete(entry.key);
      if (first || to.playground_id) this.onContinued({ key: entry.key, origin: source.origin ?? null, title: source.title ?? null, ...source.continuedTo });
      return;
    }
    if (status === 503 && error?.code === "local_sync_disabled") {
      this.disabledByPlatform = true;
      return;
    }
    const stopped = status === 410 ? "archived" : status === 409 ? "not_mirror" : status === 422 && error?.code === "mirror_quota_exceeded" ? "quota" : status === 413 ? "too_large" : null;
    if (stopped && source.sessionId) {
      source.stopped = stopped;
      this.pending.get(entry.key)?.clear();
      this.retryAt.delete(entry.key);
      return;
    }
    source.lastFailure = {
      status: Number.isInteger(status) && status > 0 ? status : null,
      code: typeof error?.code === "string" ? error.code.slice(0, 80) : null,
      message: String(error?.message ?? "").slice(0, MAX_FAILURE_MESSAGE),
      at: new Date(this.now()).toISOString(),
    };
    this.log(`could not sync ${entry.key} (${source.lastFailure.status ?? "no answer"}${source.lastFailure.code ? ` ${source.lastFailure.code}` : ""})`, error);
    if (isTemporaryFolder(source.folder) && refusedForGood(status)) {
      source.stopped = "temporary";
      this.pending.get(entry.key)?.clear();
      this.retryAt.delete(entry.key);
      return;
    }
    source.failures = (source.failures ?? 0) + 1;
    this.retryAt.set(entry.key, this.now() + RETRY_MS[Math.min(source.failures - 1, RETRY_MS.length - 1)]);
    this.lastError = status === 400 || status === 422
      ? "Some chats aren't saved to the cloud yet. AgentSky will try again."
      : "Can't reach AgentSky. Your chats stay on this Mac and go up when it's back.";
  }

  /**
   * Before one of the app's chats runs on this Mac again: whether it has gone on in the cloud since, asked with an
   * empty write to its synced copy. Answers `{ sessionId, playgroundId }` of the cloud chat when it has (and tells
   * `onContinued`), otherwise null — also when AgentSky cannot be reached in time, so a chat never stops running
   * here for want of a network. A cloud chat not yet known by its thread is asked about again.
   */
  async continuedElsewhere(chat, { timeoutMs = 3000, context = {} } = {}) {
    const key = this.keyForChat(chat);
    const source = key ? this.state.sources[key] : null;
    if (!source?.sessionId || source.dropped || (source.stopped && source.stopped !== "continued")) return null;
    if (source.stopped === "continued" && source.continuedTo?.playgroundId) return source.continuedTo;
    try {
      await this.api.request("PUT", `/sessions/${encodeURIComponent(source.sessionId)}/mirror`, { messages: [], status: "running" }, { background: true, workspace: source.workspace || null, bearerToken: context.bearerToken, signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
      return null;
    } catch (error) {
      if (context.signal?.aborted) return null;
      if (error?.status !== 409 || error?.code !== "continued_in_cloud") return source.stopped === "continued" ? source.continuedTo : null;
      this.failed({ key }, source, error);
      this.saveState();
      this.onChange(this.status());
      return source.continuedTo;
    }
  }

  /** Stops mirroring one conversation (or starts again); the thread already made stays on the web. */
  setChat(key, synced) {
    const options = this.options();
    const excludedChats = synced ? options.excludedChats.filter((entry) => entry !== key) : [...new Set([...options.excludedChats, key])];
    return this.configure({ excludedChats });
  }

  /** The mirror key of one of the app's local chats, for its row menu. */
  /** The conversation synced as `sessionId`, while its copy is still written from this Mac: `{ key, workspace, origin }`, or null. */
  syncedAs(sessionId) {
    const entry = Object.entries(this.state.sources).find(([, source]) => source.sessionId === sessionId);
    if (!entry) return null;
    const [key, source] = entry;
    if (source.dropped || source.stopped || !this.syncsTo(this.sourceKey(source)) || this.options().excludedChats.includes(key)) return null;
    return { key, workspace: source.workspace ?? "", origin: source.origin ?? null };
  }

  keyForChat(chat) {
    if (!chat?.cliSessionId) return null;
    return `${chat.agent === "codex" ? "codex" : "claude_code"}:${chat.cliSessionId}`;
  }

  threadFor(chat) {
    const key = this.keyForChat(chat);
    const source = key ? this.state.sources[key] : null;
    return source?.sessionId && !source.dropped ? { key, sessionId: source.sessionId, playgroundId: source.playgroundId ?? null, excluded: this.options().excludedChats.includes(key) } : key ? { key, sessionId: null, playgroundId: null, excluded: this.options().excludedChats.includes(key) } : null;
  }

  /** The synced copy one of the app's chats is shared through, `{ sessionId, playgroundId }`; null until it has synced
   *  and while it is left out of sync. */
  sharedThread(chat) {
    const mirror = this.threadFor(chat);
    return mirror?.sessionId && !mirror.excluded ? { sessionId: mirror.sessionId, playgroundId: mirror.playgroundId } : null;
  }
}

module.exports = { LocalSync, settingsOf, folderLabel, capFolder, isTemporaryFolder, inFolder, batches, hashOf, redactMessage, capTitle, DEFAULTS, MAX_MIRROR_PARTS, MAX_TITLE_LENGTH, MAX_FOLDER_LENGTH };

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { isProtectedRoot } = require("./local-tools/protected-paths");
const { binding, equal, exactBrowserOrigin, requiredAction } = require("./mac-automation-policy");

const KEY = "macTeammateAccess";
const TIERS = ["never", "ask", "allowed"];
const KINDS = ["folder", "browser", "host"];
const MAX_TEAMMATES = 200;
const MAX_SCOPE_ENTRIES = 300;
const ID = /^[A-Za-z0-9_-]{1,200}$/;

const FOLDER_TOOLS = Object.freeze(["list_dir", "read_file", "file_info", "search_files", "search_in_files", "write_file", "append_file", "make_dir", "move_path", "copy_path", "trash_path"]);
const BROWSER_TOOLS = Object.freeze(["list_tabs", "open_tab", "switch_tab", "close_tab", "navigate", "read_page", "click", "type", "press_key", "scroll", "select_option", "handle_dialog", "wait_for", "screenshot"]);
const HOST_TOOLS = Object.freeze([
  "list_mail", "search_mail", "read_mail", "draft_mail",
  "list_notes", "search_notes", "read_notes", "create_note",
  "list_calendar", "search_calendar", "read_calendar", "create_calendar_event",
  "list_reminders", "search_reminders", "read_reminders", "create_reminder",
  "list_contacts", "search_contacts", "read_contacts",
  "list_call_notes", "read_call_note", "read_call_note_facts",
]);
const SIGN_IN_SITES = [
  /^accounts\.google\.[a-z.]+$/, /^accounts\.youtube\.com$/, /^myaccount\.google\.com$/, /^passwords\.google(\.com)?$/,
  /^(appleid|account|iforgot|idmsa)\.apple\.com$/, /(^|\.)icloud\.com$/,
  /(^|\.)(1password\.(com|ca|eu)|lastpass\.com|bitwarden\.com|dashlane\.com|keepersecurity\.com|nordpass\.com)$/,
];

/** Whether a site is one no teammate may ever use: Google and Apple sign-in, and password managers. */
function signInSite(origin) {
  try { return SIGN_IN_SITES.some((pattern) => pattern.test(new URL(origin).hostname)); } catch { return true; }
}

const entryKey = (userId, workspace) => `${workspace ?? ""}:${userId}`;
const inside = (file, root) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const texts = (value) => Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
const eligibleTools = (kind) => kind === "folder" ? FOLDER_TOOLS : kind === "browser" ? BROWSER_TOOLS : kind === "host" ? HOST_TOOLS : [];

function strings(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_SCOPE_ENTRIES || value.some((entry) => typeof entry !== "string")) throw new Error(`Invalid ${field}.`);
  return [...new Set(value)];
}

/**
 * What each workspace teammate's agents may do on this Mac, kept beside the owner's own approval in the SettingsStore
 * and bound to the same owner, machine and workspace. Never is the absence of an entry. A teammate holds only what
 * their entry lists, always inside the owner's current approval and the fixed tools on offer: it is a separate store
 * with its own revision, so nothing broad about the owner's own state can reach a teammate, and a change for one
 * teammate leaves the owner and everyone else running. Only trusted Settings callers receive configure.
 *
 * `identity` is the owner identity the automation policy reads, `automation` that policy and `enabled` whether the
 * platform has the feature on.
 */
class MacTeammateAccess extends EventEmitter {
  constructor({ settings, identity, automation, enabled = () => false }) {
    super();
    this.settings = settings;
    this.identity = identity;
    this.automation = automation;
    this.enabled = enabled;
    this.connection = 0;
  }

  stored() {
    const current = binding(this.identity());
    const raw = this.settings.read()[KEY];
    const bound = equal(raw?.binding, current);
    return { current, revision: Number.isSafeInteger(raw?.revision) ? raw.revision : 0, entries: bound && raw.teammates && typeof raw.teammates === "object" ? raw.teammates : {} };
  }

  /** The teammates who are not at Never, what they may be given, and the revision a change must name. */
  read() {
    const { current, revision, entries } = this.stored();
    const ceiling = this.automation.teammateCeiling();
    return {
      available: this.enabled() === true,
      identityReady: Boolean(current),
      revision,
      teammates: Object.values(entries).map(({ userId, workspace, name, tier, scope }) => ({ user_id: userId, workspace, name, tier, scope })),
      offered: {
        hostTools: HOST_TOOLS.filter((tool) => ceiling.hostTools.includes(tool)),
        folderRoots: ceiling.folderRoots,
        browserOrigins: ceiling.browserOrigins,
        anySite: ceiling.anySite,
        reachKinds: KINDS.filter((kind) => ceiling.reachKinds.includes(kind)),
      },
    };
  }

  /** Who the platform should let ask: every teammate above Never. It only narrows; this store still decides. */
  published() {
    return Object.values(this.stored().entries).map(({ userId, workspace }) => ({ user_id: userId, workspace }));
  }

  validScope(scope, ceiling) {
    if (!scope || typeof scope !== "object" || Array.isArray(scope) || Object.keys(scope).some((key) => !["hostTools", "folderRoots", "browserOrigins"].includes(key))) throw new Error("Invalid scope.");
    const hostTools = strings(scope.hostTools, "hostTools");
    const folderRoots = strings(scope.folderRoots, "folderRoots");
    const browserOrigins = strings(scope.browserOrigins, "browserOrigins");
    if (hostTools.some((tool) => !HOST_TOOLS.includes(tool) || !ceiling.hostTools.includes(tool))) throw requiredAction("Choose only tools you have approved for yourself.");
    if (folderRoots.some((root) => !path.isAbsolute(root) || path.normalize(root) !== root || isProtectedRoot(root) || !ceiling.folderRoots.some((owned) => inside(root, owned)))) throw requiredAction("Choose only folders you have approved for yourself.");
    if (browserOrigins.some((origin) => !exactBrowserOrigin(origin) || signInSite(origin) || !ceiling.anySite && !ceiling.browserOrigins.includes(origin))) throw requiredAction("Choose only sites you have approved for yourself. Sign-in and password sites are never available.");
    if (!hostTools.length && !folderRoots.length && !browserOrigins.length) throw requiredAction("Choose at least one tool, folder or site.");
    return { hostTools, folderRoots, browserOrigins };
  }

  /** Sets one teammate's tier. Never removes them; Allowed needs an explicit scope no wider than the owner's own. */
  configure({ user_id: userId, workspace, name, tier, scope, ...rest } = {}, { expectedRevision } = {}) {
    if (this.enabled() !== true) throw requiredAction("Teammate access is not available yet.");
    const { current, revision, entries } = this.stored();
    if (!current) throw requiredAction("Sign in and connect this Mac before changing teammate access.");
    if (Object.keys(rest).length) throw new Error("Unknown teammate setting.");
    if (typeof userId !== "string" || !ID.test(userId) || userId === current.ownerId) throw new Error("Choose a teammate.");
    if (workspace !== null && (typeof workspace !== "string" || !ID.test(workspace))) throw new Error("Choose a workspace.");
    if (!TIERS.includes(tier)) throw new Error("Choose Never, Ask me each time or Allowed.");
    if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > 120)) throw new Error("Invalid name.");
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== revision) throw Object.assign(new Error("Teammate access changed. Read it again before saving."), { code: "version_conflict" });
    if (tier !== "allowed" && scope !== undefined) throw new Error("Only Allowed takes a scope.");
    const key = entryKey(userId, workspace);
    const next = { ...entries };
    if (tier === "never") delete next[key];
    else {
      if (!Object.hasOwn(next, key) && Object.keys(next).length >= MAX_TEAMMATES) throw new Error("Too many teammates.");
      next[key] = { userId, workspace, name: name ?? next[key]?.name ?? userId, tier, ...(tier === "allowed" ? { scope: this.validScope(scope, this.automation.teammateCeiling()) } : {}) };
    }
    this.save(next, current, revision);
    return this.read();
  }

  /** Drops grants the platform says have ended (`[{ user_id, workspace }]`) and answers those actually dropped. */
  end(ended) {
    const { current, revision, entries } = this.stored();
    if (!current || !Array.isArray(ended)) return [];
    const next = { ...entries };
    const dropped = ended.map((entry) => next[entryKey(entry?.user_id, entry?.workspace ?? null)]).filter(Boolean);
    for (const { userId, workspace } of dropped) delete next[entryKey(userId, workspace)];
    if (dropped.length) this.save(next, current, revision);
    else this.emit("published");
    return dropped;
  }

  save(teammates, current, revision) {
    this.settings.write({ [KEY]: { binding: current, revision: revision + 1, teammates } });
    this.emit("changed");
  }

  /** Ends every permit held over the connection that is going away. */
  invalidate() {
    this.connection += 1;
    this.emit("changed");
  }

  /** What one teammate holds now: their entry inside the owner's current approval, or null at Never. */
  effective(userId, workspace) {
    const entry = this.stored().entries[entryKey(userId, workspace)];
    if (!entry || !["ask", "allowed"].includes(entry.tier)) return null;
    const ceiling = this.automation.teammateCeiling();
    if (!ceiling.anyWorkspace && !ceiling.workspaces.includes(workspace)) return null;
    const ownerTools = HOST_TOOLS.filter((tool) => ceiling.hostTools.includes(tool));
    if (entry.tier === "ask") return { tier: "ask", reachKinds: KINDS.filter((kind) => ceiling.reachKinds.includes(kind)), hostTools: ownerTools, folderRoots: ceiling.folderRoots.filter((root) => !isProtectedRoot(root)), browserOrigins: ceiling.browserOrigins.filter((origin) => !signInSite(origin)), anySite: ceiling.anySite };
    const scope = entry.scope ?? {};
    const hostTools = texts(scope.hostTools).filter((tool) => ownerTools.includes(tool));
    const folderRoots = texts(scope.folderRoots).filter((root) => !isProtectedRoot(root) && ceiling.folderRoots.some((owned) => inside(root, owned)));
    const browserOrigins = texts(scope.browserOrigins).filter((origin) => !signInSite(origin) && (ceiling.anySite || ceiling.browserOrigins.includes(origin)));
    const held = { host: hostTools.length, folder: folderRoots.length, browser: browserOrigins.length };
    return { tier: "allowed", reachKinds: KINDS.filter((kind) => held[kind] > 0 && ceiling.reachKinds.includes(kind)), hostTools, folderRoots, browserOrigins, anySite: false };
  }

  /** The tools a teammate's agent can see on a reach of this kind; the same limits `capture` applies. */
  toolsFor(kind, authorization) {
    const held = authorization?.actor ? this.effective(authorization.actor.userId, authorization.workspace) : null;
    if (!held || !held.reachKinds.includes(kind)) return [];
    return kind === "host" ? held.hostTools : [...eligibleTools(kind)];
  }

  /**
   * A revocable permit for one teammate call, in the shape `MacAutomationPolicy.capture` answers, or null. The
   * authorization is the platform's verified caller. `ask` says the owner must still answer before the call runs;
   * `approved` is the set of sites answered Allow once for the call in flight.
   */
  capture({ kind, tool, authorization: auth, folders = [], destinations = [], authorities = [], approved = new Set() } = {}) {
    if (this.enabled() !== true) return null;
    const identity = this.identity();
    const current = binding(identity);
    const actor = auth?.actor;
    if (!current || !actor || typeof actor.userId !== "string" || actor.userId === current.ownerId || auth.personalOwner !== undefined || auth.ownerKey !== undefined || auth.authority === "owner-administration") return null;
    if (!equal(current, { ownerId: auth.ownerId, machineId: auth.machineId, workspaceId: auth.machineWorkspaceId }) || !Object.hasOwn(auth, "workspace")) return null;
    const held = this.effective(actor.userId, auth.workspace);
    if (!held || !KINDS.includes(kind) || !held.reachKinds.includes(kind)) return null;
    if (tool !== undefined && !(kind === "host" ? held.hostTools : eligibleTools(kind)).includes(tool)) return null;
    if (!Array.isArray(authorities) || authorities.length) return null;
    if (!Array.isArray(destinations) || destinations.some((destination) => destination !== auth.workspace)) return null;
    let roots;
    try {
      roots = held.folderRoots.map((root) => {
        const canonical = fs.realpathSync(root);
        const stat = fs.statSync(canonical);
        if (!stat.isDirectory() || isProtectedRoot(canonical)) throw new Error("Invalid root.");
        return { root, canonical, dev: stat.dev, ino: stat.ino };
      });
    } catch { return null; }
    const rootsCurrent = () => roots.every(({ root, canonical, dev, ino }) => {
      try {
        const stat = fs.statSync(root);
        return fs.realpathSync(root) === canonical && stat.dev === dev && stat.ino === ino;
      } catch { return false; }
    });
    const pathAllowed = (file) => {
      try {
        const target = fs.realpathSync(file);
        return rootsCurrent() && !isProtectedRoot(target) && roots.some(({ canonical }) => inside(target, canonical));
      } catch { return false; }
    };
    if (!Array.isArray(folders) || folders.some((folder) => typeof folder !== "string" || !path.isAbsolute(folder) || !pathAllowed(folder))) return null;
    const fingerprint = JSON.stringify(held);
    const identityEpoch = identity.epoch;
    const connection = this.connection;
    const authority = JSON.stringify(auth);
    const ask = held.tier === "ask";
    const siteOpen = (origin) => exactBrowserOrigin(origin) && !signInSite(origin) && (held.anySite || held.browserOrigins.includes(origin));
    return Object.freeze({
      revision: this.stored().revision,
      personalDefault: false,
      ask,
      teammate: Object.freeze({ actor, approved }),
      sameOwner: () => { const now = this.identity(); return equal(current, binding(now)) && now?.epoch === identityEpoch && JSON.stringify(auth) === authority; },
      authorization: Object.freeze({ ...auth }),
      pathAllowed,
      destinationAllowed: (workspace) => workspace === auth.workspace,
      folderRoots: Object.freeze([...held.folderRoots]),
      browserOrigins: Object.freeze([...held.browserOrigins]),
      siteOpen,
      originAllowed: (origin) => siteOpen(origin) && (!ask || approved.has(origin)),
      hasAuthority: () => false,
      current: () => {
        const now = this.identity();
        if (this.enabled() !== true || now?.epoch !== identityEpoch || !equal(current, binding(now)) || !rootsCurrent() || this.connection !== connection) return false;
        return JSON.stringify(this.effective(actor.userId, auth.workspace)) === fingerprint;
      },
    });
  }
}

module.exports = { MacTeammateAccess, signInSite, FOLDER_TOOLS, BROWSER_TOOLS, HOST_TOOLS };

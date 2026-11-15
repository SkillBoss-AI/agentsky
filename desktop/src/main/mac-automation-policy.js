"use strict";

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { isProtectedRoot } = require("./local-tools/protected-paths");

const KEY = "macAutomation";
const KINDS = ["folder", "browser", "screen", "host"];
const FIELDS = ["enabled", "workspaces", "reachKinds", "hostTools", "folderRoots", "browserOrigins", "deviceAuthorities"];
const MODES = ["bypass", "auto", "manual"];
const EMPTY = { enabled: false, workspaces: [], reachKinds: [], hostTools: [], folderRoots: [], browserOrigins: [], deviceAuthorities: [] };

function exactBrowserOrigin(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.hostname.includes("*") && url.origin === value;
  } catch { return false; }
}

function requiredAction(message = "Authorize this operation in Settings › This Mac before retrying.") {
  return Object.assign(new Error(message), { code: "required_action", requiredAction: { kind: "mac_authorization", message } });
}

/**
 * This Mac's one permission mode. Bypass never asks about the owner's own agents and is what a Mac starts with; Auto
 * asks only about what leaves the Mac or is hard to undo (`autoAllows` in mac-grants.js); Manual asks every time.
 * It does not depend on a registered machine, so a local chat on an unregistered Mac follows it too, but another
 * account signed in on this Mac does not inherit a previous owner's Bypass.
 */
function modeOf(stored, current) {
  if (stored === undefined) return "bypass";
  if (!current?.ownerId || stored.binding?.ownerId !== current.ownerId) return "manual";
  if (stored.enabled === true && (stored.everything === true || stored.narrowed !== true)) return "bypass";
  return stored.mode === "auto" ? "auto" : "manual";
}

function binding(identity) {
  if (!identity || !["ownerId", "machineId", "workspaceId"].every((key) => typeof identity[key] === "string" && /^[A-Za-z0-9_-]+$/.test(identity[key])) || identity.epoch === undefined) return null;
  return { ownerId: identity.ownerId, machineId: identity.machineId, workspaceId: identity.workspaceId };
}

function equal(a, b) {
  return Boolean(a && b && a.ownerId === b.ownerId && a.machineId === b.machineId && a.workspaceId === b.workspaceId);
}

function list(value, allowed, field) {
  if (!Array.isArray(value) || value.length > 300 || value.some((entry) => !allowed(entry))) throw new Error(`Invalid ${field}.`);
  return [...new Set(value)];
}

/** Stored Mac authorization over the existing SettingsStore, bound to the authenticated machine owner and workspace. Only trusted Settings callers receive configure/revoke; task callers receive revocable permits. */
class MacAutomationPolicy extends EventEmitter {
  constructor({ settings, identity, tools = () => require("./local-tools/host-tools").TOOLS, authorities = () => require("./local-tools/device-control-tools").AUTHORITIES }) {
    super();
    this.settings = settings;
    this.identity = identity;
    this.tools = tools;
    this.authorities = authorities;
    this.epoch = 0;
  }

  read() {
    const identity = this.identity();
    const current = binding(identity);
    const stored = this.settings.read()[KEY];
    const bound = equal(stored?.binding, current);
    const tools = this.tools();
    const personalDefault = Boolean(current && stored === undefined);
    const everything = personalDefault || Boolean(current && stored?.binding?.ownerId === current.ownerId && stored.enabled === true && (stored.everything === true || stored.narrowed !== true));
    return {
      ...EMPTY,
      ...Object.fromEntries(FIELDS.map((field) => [field, field === "enabled" ? bound && stored.enabled === true : bound && Array.isArray(stored[field]) ? [...stored[field]] : []])),
      personalDefault,
      everything,
      mode: modeOf(stored, identity),
      ...(personalDefault || everything ? { enabled: true, workspaces: ["*"], reachKinds: [...KINDS], hostTools: Object.keys(tools), folderRoots: [os.homedir()], deviceAuthorities: [...new Set([...this.authorities(), ...Object.values(tools).map((entry) => entry.authority).filter(Boolean)])] } : {}),
      revision: Number.isSafeInteger(stored?.revision) ? stored.revision : 0,
      identityReady: Boolean(current),
      ...(current ? stored?.binding && !bound && !everything ? { requiredAction: { kind: "mac_authorization", message: "This Mac registration or account changed. Renew the saved approval for this Mac." } } : {} : { requiredAction: identity?.requiredAction ?? { kind: "mac_registration", message: "Sign in and connect this Mac before configuring automation." } }),
      supportedHostTools: Object.keys(tools),
      supportedHostToolDetails: Object.entries(tools).map(([name, entry]) => ({ name, description: entry.description })),
      supportedDeviceAuthorities: [...new Set([...this.authorities(), ...Object.values(tools).map((entry) => entry.authority).filter(Boolean)])],
      supportedReachKinds: [...KINDS],
    };
  }

  configure(patch, { expectedRevision } = {}) {
    const identity = this.identity();
    const current = binding(identity);
    if (!current) throw requiredAction("Sign in and connect this Mac before configuring automation.");
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some((key) => key !== "everything" && key !== "mode" && !FIELDS.includes(key))) throw new Error("Unknown automation setting.");
    if (patch.everything !== undefined && typeof patch.everything !== "boolean") throw new Error("everything must be a boolean.");
    if (patch.mode !== undefined && !MODES.includes(patch.mode)) throw new Error("Unknown permission mode.");
    const before = this.read();
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== before.revision) throw Object.assign(new Error("Automation settings changed. Read them again before saving."), { code: "version_conflict" });
    if (patch.everything === true || patch.mode === "bypass") {
      if (!equal(current, binding(this.identity())) || identity.epoch !== this.identity().epoch) throw requiredAction("Your sign-in or Mac registration changed. Open settings again.");
      return this.save({ ...EMPTY, enabled: true, everything: true, workspaces: ["*"], reachKinds: [...KINDS] }, current, before.revision);
    }
    const { everything: _everything, mode: chosen, ...narrowed } = patch;
    const tools = this.tools();
    const scope = chosen && before.mode === "bypass" ? EMPTY : before;
    const next = { ...Object.fromEntries(FIELDS.map((field) => [field, scope[field]])), ...narrowed };
    if (typeof next.enabled !== "boolean") throw new Error("enabled must be a boolean.");
    next.workspaces = list(next.workspaces, (value) => value === null || value === "*" || typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value), "workspaces");
    next.reachKinds = list(next.reachKinds, (value) => KINDS.includes(value), "reachKinds");
    next.hostTools = list(next.hostTools, (value) => Object.hasOwn(tools, value), "hostTools");
    next.deviceAuthorities = list(next.deviceAuthorities, (value) => before.supportedDeviceAuthorities.includes(value), "deviceAuthorities");
    next.folderRoots = list(next.folderRoots, (value) => typeof value === "string" && path.isAbsolute(value) && path.normalize(value) === value && !isProtectedRoot(value), "folderRoots");
    next.browserOrigins = list(next.browserOrigins, exactBrowserOrigin, "browserOrigins");
    if (next.enabled && (!next.workspaces.length || !next.reachKinds.length || next.reachKinds.includes("folder") && !next.folderRoots.length || next.reachKinds.includes("host") && !next.hostTools.length)) throw requiredAction("Choose the workspaces and capabilities to authorize before enabling automation.");
    if (!equal(current, binding(this.identity())) || identity.epoch !== this.identity().epoch) throw requiredAction("Your sign-in or Mac registration changed. Open settings again.");
    return this.save({ ...next, narrowed: true, mode: chosen ?? (before.mode === "bypass" ? "manual" : before.mode) }, current, before.revision);
  }

  save(next, current, revision) {
    this.settings.write({ [KEY]: { ...next, binding: current, revision: revision + 1 } });
    this.epoch += 1;
    this.emit("changed");
    return this.read();
  }

  revoke(options) {
    return this.configure({ enabled: false }, options);
  }

  invalidate() {
    this.epoch += 1;
    this.emit("changed");
  }

  capture({ kind, tool, authorization, folders = [], destinations = [], authorities = [] } = {}) {
    if (authorization?.actor !== undefined) return null;
    const identity = this.identity();
    const current = binding(identity);
    const state = this.read();
    const auth = authorization;
    // One named tool may run for the owner's own unrestricted key without being ticked; the switch, workspaces and reach still apply.
    const ownerTool = kind === "host" && this.tools()[tool]?.ownerKey === true && auth?.ownerKey === true;
    const personal = state.personalDefault ? auth?.personalOwner === true || ownerTool : state.everything;
    if (state.personalDefault && !personal) return null;
    const destinationAllowed = (workspace) => personal || state.workspaces.includes("*") ? workspace === null || typeof workspace === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(workspace) : state.workspaces.includes(workspace);
    if (!current || !equal(current, auth && { ownerId: auth.ownerId, machineId: auth.machineId, workspaceId: auth.machineWorkspaceId }) || typeof auth.workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(auth.workspaceId) || !Object.hasOwn(auth, "workspace") || !state.enabled || !destinationAllowed(auth.workspace)) return null;
    if (!KINDS.includes(kind) || !state.reachKinds.includes(kind)) return null;
    if (kind === "host" && tool !== undefined) {
      const entry = this.tools()[tool];
      if (!entry || !state.hostTools.includes(tool) && !ownerTool || entry.authority && !state.deviceAuthorities.includes(entry.authority)) return null;
    }
    if (!Array.isArray(authorities) || authorities.some((authority) => !state.deviceAuthorities.includes(authority))) return null;
    if (!Array.isArray(destinations) || destinations.some((destination) => !destinationAllowed(destination))) return null;
    if (!Array.isArray(folders) || folders.some((folder) => typeof folder !== "string" || !path.isAbsolute(folder) || path.normalize(folder) !== folder || isProtectedRoot(folder) || !state.folderRoots.some((root) => folder === root || folder.startsWith(root + path.sep)))) return null;
    let roots;
    try {
      roots = state.folderRoots.map((root) => {
        const canonical = fs.realpathSync(root);
        const stat = fs.statSync(canonical);
        if (!stat.isDirectory() || isProtectedRoot(canonical)) throw new Error("Invalid authorized root.");
        return { root, canonical, dev: stat.dev, ino: stat.ino };
      });
    } catch { return null; }
    const rootsCurrent = () => roots.every(({ root, canonical, dev, ino }) => {
      try {
        const stat = fs.statSync(root);
        return fs.realpathSync(root) === canonical && stat.dev === dev && stat.ino === ino && !isProtectedRoot(canonical);
      } catch { return false; }
    });
    const pathAllowed = (file) => {
      try {
        const target = fs.realpathSync(file);
        return rootsCurrent() && !isProtectedRoot(target) && roots.some(({ canonical }) => target === canonical || target.startsWith(canonical + path.sep));
      } catch { return false; }
    };
    if (folders.some((folder) => !pathAllowed(folder))) return null;
    const revision = state.revision;
    const epoch = this.epoch;
    const identityEpoch = identity.epoch;
    const authority = JSON.stringify(auth);
    return Object.freeze({
      revision,
      personalDefault: personal,
      sameOwner: () => { const now = this.identity(); return equal(current, binding(now)) && now?.epoch === identityEpoch && JSON.stringify(auth) === authority; },
      authorization: Object.freeze({ ...auth }),
      pathAllowed,
      destinationAllowed,
      folderRoots: Object.freeze([...state.folderRoots]),
      browserOrigins: Object.freeze([...state.browserOrigins]),
      originAllowed: (origin) => exactBrowserOrigin(origin) && (personal || state.browserOrigins.includes(origin)),
      hasAuthority: (name) => state.deviceAuthorities.includes(name),
      current: () => {
        const now = this.identity();
        const policy = this.read();
        return rootsCurrent() && this.epoch === epoch && now?.epoch === identityEpoch && equal(current, binding(now)) && policy.enabled && policy.revision === revision && JSON.stringify(auth) === authority;
      },
    });
  }

  /** The most a teammate's scope may name: the owner's own current approval as plain lists. Nothing here grants anything; a teammate holds only what their own explicit entry lists, inside these. */
  teammateCeiling() {
    const state = this.read();
    if (!state.enabled) return { reachKinds: [], hostTools: [], folderRoots: [], browserOrigins: [], workspaces: [], anySite: false, anyWorkspace: false };
    const full = state.personalDefault === true || state.everything === true;
    return { reachKinds: [...state.reachKinds], hostTools: [...state.hostTools], folderRoots: [...state.folderRoots], browserOrigins: [...state.browserOrigins], workspaces: [...state.workspaces], anySite: full, anyWorkspace: full || state.workspaces.includes("*") };
  }
}

module.exports = { MacAutomationPolicy, binding, equal, exactBrowserOrigin, requiredAction };

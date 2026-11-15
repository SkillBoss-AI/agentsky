"use strict";

// The app's side of the features whose implementations are closed and are left out of the open-source export
// (scripts/open-source/packages.json, `exclude`): Computer History, Mac app access, the WeChat reader and the CRM
// plugin. The official build has their modules beside this file and nothing here
// changes. A build without one still runs: the feature reads as not installed, its windows and tools answer that,
// and nothing records, listens or uploads. This is the only place those modules are loaded from, and it loads each
// through `closedModule`, so a missing one is never a dangling `require`.

const { EventEmitter } = require("node:events");
const BRAND = require("../../brand");

/**
 * A closed implementation module, or null in a build that does not have it. Only the module itself being absent
 * answers null: an error inside one that is present is thrown as it is.
 */
function closedModule(requireFrom, id) {
  let file;
  try {
    file = requireFrom.resolve(id);
  } catch (error) {
    if (error?.code === "MODULE_NOT_FOUND") return null;
    throw error;
  }
  return requireFrom(file);
}

const notInstalled = (name) => `${name} is not installed in this ${BRAND.productName}.`;
const refusal = (name) => Object.assign(new Error(notInstalled(name)), { code: "not_installed" });
/** A method that refuses, and one that refuses as a rejected promise, for callers that chain on it. */
const refuses = (name) => () => { throw refusal(name); };
const rejects = (name) => async () => { throw refusal(name); };

/** A plugin card for a feature this build does not have, marked the way Meetings marks its own. */
function notInstalledStatus(status, name) {
  return { ...status, enabled: false, running: false, installed: false, problem: notInstalled(name) };
}

// ── Computer History ─────────────────────────────────────────────────────────────────────────────────────────────

const HISTORY = "Computer History";

/** Stands in for ActivityHistory: no account, nothing recorded, and every read or change says it is not installed. */
class AbsentActivityHistory extends EventEmitter {
  constructor() {
    super();
    Object.assign(this, { state: "not_installed", owner: null, store: null, browserState: null, lastSource: null, problem: notInstalled(HISTORY) });
  }
  identity() { return null; }
  changed() {}
  stopProcess() {}
  maintain() {}
  browserEvent() {}
  observeFile() {}
  acceptsFiles() { return false; }
  pause() {}
  pauseSync() { return null; }
  pauseSynced() {}
  async followAccountPause() {}
  async systemResume() {}
  chatRevoked() { return true; }
  async firstRun() {}
}
for (const method of ["account", "status", "list", "read", "preview", "revokeChat", "witness"]) AbsentActivityHistory.prototype[method] = refuses(HISTORY);
for (const method of ["enable", "configure", "resume", "disable", "summarizeReady", "retry", "clear", "link"]) AbsentActivityHistory.prototype[method] = rejects(HISTORY);

// ── CRM ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const CRM = "The CRM plugin";

/** Stands in for CrmPlugin: no destination, nothing is sent, and its tools say it is not installed. */
class AbsentCrmPlugin {
  destination() { return null; }
  async status() { return { enabled: false, installed: false, active: false, meetingWorkspace: null, destination: null, problem: notInstalled(CRM) }; }
  async installed() { return false; }
  async meetingNote() { return null; }
  async messages() { return null; }
}
AbsentCrmPlugin.prototype.prepareMeeting = rejects(CRM);

const absentCrm = {
  CrmPlugin: AbsentCrmPlugin,
  callNoteHandoff: () => ({ prepareCallNote: rejects(CRM), sendCallNote: rejects(CRM) }),
  meetingWorkspaceOf: () => null,
  meetingWorkspacePatch: refuses(CRM),
};

// ── What this build has ──────────────────────────────────────────────────────────────────────────────────────────

const loaded = {
  activityHistory: closedModule(require, "./activity-history"),
  crm: closedModule(require, "./plugins/crm"),
  wechat: closedModule(require, "./wechat-reader"),
  macApps: closedModule(require, "./mac-app-access"),
};

/** Which closed features this build has, by the name each is loaded under. */
const installed = Object.freeze(Object.fromEntries(Object.entries(loaded).map(([name, module]) => [name, module !== null])));

module.exports = {
  closedModule,
  notInstalled,
  notInstalledStatus,
  installed,
  AbsentActivityHistory, AbsentCrmPlugin,
  /** `{ ActivityHistory }`: Computer History, or its stand-in. */
  activityHistory: loaded.activityHistory ?? { ActivityHistory: AbsentActivityHistory },
  /** The CRM plugin and its settings helpers, or their stand-ins. */
  crm: loaded.crm ?? absentCrm,
  /** `WechatReader`, or null: the app already runs with no reader. */
  WechatReader: loaded.wechat?.WechatReader ?? null,
  /** `MacAppAccess`, or null (agents' app tools then answer that app access is unavailable), and the apps it covers. */
  MacAppAccess: loaded.macApps?.MacAppAccess ?? null,
  MAC_APPS: loaded.macApps?.APPS ?? Object.freeze({}),
};

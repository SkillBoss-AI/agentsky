"use strict";

const REREAD_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;

/**
 * The platform plugin whose workspace state governs each of the Mac's device plugins, by the Mac's plugin id. The Web
 * browser's Mac half is read by its old id, `mac:browser`, which the platform answers with the Web browser
 * (`plugin:browser-use`) itself.
 */
const PLATFORM_IDS = Object.freeze({
  meetings: "mac:meetings",
  "computer-use": "mac:computer-use",
  browser: "mac:browser",
  "computer-history": "mac:computer-history",
  apps: "mac:apps",
  crm: "mac:crm",
});

/**
 * Whether a Plugin detail leaves the plugin on in its workspace: its pre-installed state is neither disabled nor
 * uninstalled, or, for a plugin with no pre-installed state, the platform does not list it as off.
 */
function workspaceAllows(detail) {
  const state = detail?.preinstalled?.state;
  if (state !== undefined) return state !== "disabled" && state !== "uninstalled";
  return detail?.status !== "off";
}

/**
 * Reads the signed-in workspace's state of every Mac device plugin from the platform (`GET /v1/plugins/<platform id>`)
 * when `check()` is called (the app calls it at start, on sign-in and on a workspace change) and every `interval`.
 * A plugin runs on this Mac only while both its own switch here and this state are on; the person's switch can only
 * narrow it further.
 *
 * `allows(id)` answers the last state read for the Mac plugin `id`. Until one is read, for a plugin the platform does
 * not know, and while nobody is signed in, it is on, the official build's default; a read that fails keeps the last
 * answer, so being offline never turns a plugin on or off. `onChange(id, allowed)` is called when an answer changes.
 * `workspaceOf(id)` answers `{ enabled, switchable, platformId }` for the plugin's status, or null before a read.
 * `api()` answers the signed-in `/v1` client or null, `signedIn()` whether anyone is, `workspace()` the selected
 * workspace: answers read for a workspace that is no longer selected are dropped and read again.
 */
function watchWorkspacePlugins({ api, signedIn = () => true, workspace = () => "", onChange = () => {}, ids = Object.keys(PLATFORM_IDS), interval = REREAD_MS, setTimer = setInterval, clearTimer = clearInterval }) {
  const known = new Map();
  let stopped = false;
  let reading = null;
  let again = false;

  const record = (id, answer) => {
    const before = known.get(id)?.enabled !== false;
    if (answer) known.set(id, answer);
    else known.delete(id);
    const after = answer?.enabled !== false;
    if (before !== after && !stopped) onChange(id, after);
  };

  const readOne = async (client, id, scope) => {
    const platformId = PLATFORM_IDS[id];
    try {
      const detail = await client.request("GET", `/plugins/${platformId}`, undefined, {
        ...(scope ? { workspace: scope } : {}),
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      return { enabled: workspaceAllows(detail), switchable: Boolean(detail?.preinstalled), platformId: detail?.preinstalled?.plugin_id ?? detail?.id ?? platformId };
    } catch {
      return null;
    }
  };

  const readAll = async (client) => {
    const scope = workspace() || "";
    for (const id of ids) {
      if (!PLATFORM_IDS[id]) continue;
      const answer = await readOne(client, id, scope);
      if (stopped) return;
      if ((workspace() || "") !== scope || !signedIn()) { again = true; return; }
      if (answer) record(id, answer);
    }
  };

  const check = () => {
    if (stopped) return Promise.resolve();
    if (!signedIn()) {
      for (const id of [...known.keys()]) record(id, null);
      return Promise.resolve();
    }
    const client = api();
    if (!client) return Promise.resolve();
    if (reading) { again = true; return reading; }
    reading = readAll(client).finally(() => {
      reading = null;
      if (again && !stopped) { again = false; void check(); }
    });
    return reading;
  };

  const timer = setTimer(() => void check(), interval);
  return {
    check,
    allows: (id) => known.get(id)?.enabled !== false,
    workspaceOf: (id) => known.get(id) ?? null,
    stop() { stopped = true; clearTimer(timer); },
  };
}

module.exports = { REREAD_MS, PLATFORM_IDS, workspaceAllows, watchWorkspacePlugins };

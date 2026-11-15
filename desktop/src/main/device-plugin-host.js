"use strict";

// The app's side of the device-plugin contract: which of its modules a plugin may use (HOST_MODULES), where
// plugins are found, which keys a downloaded one must be signed by, and the window's IPC for the plugin list.

const path = require("node:path");
const BRAND = require("../../brand");
const { DevicePlugins, defaultRoots } = require("./device-plugins");

/** App modules a plugin uses whole, by host-module name, and the file each one is. */
const MODULE_FILES = {
  "artifact-edits": "./artifact-edits",
  attention: "./attention",
  dictation: "./dictation",
  "helper-stream": "./helper-stream",
  library: "./library",
  "meeting-events": "./meeting-events",
  "local-run": "../shared/local-run.cjs",
  "local-transcribe": "./local-transcribe",
  "note-language": "./note-language",
  "note-summarizer": "./note-summarizer",
  "speech-models": "./speech-models",
  "speech-segments": "./speech-segments",
  "timeline-upload": "./timeline-upload",
  voiceprint: "./voiceprint",
};

/** Everything a device plugin may use of this app, by name (contract 1). Each is loaded only when asked for. */
const HOST_MODULES = {
  get "reach-error"() { return { ReachError: require("./browser-shell").ReachError }; },
  get "browser-shell"() { return require("./browser-shell"); },
  get "browser-downloads"() { return require("./browser-downloads"); },
  get "secure-files"() { return require("./local-tools/secure-files"); },
  get "protected-paths"() { return require("./local-tools/protected-paths"); },
  get "browser-contract"() { return require("../shared/browser-contract.cjs"); },
  get "line-stream"() { return { LineStream: require("./helper-stream").LineStream }; },
  get "app-tiers"() { return require("./app-tiers"); },
  get "screen-shell"() { return require("./screen-shell"); },
  get brand() { return BRAND; },
  get timeline() { return { localDay: require("./timeline-upload").localDay }; },
  /** The app's bundled skills (desktop/skills), by name: `read(name)` answers its SKILL.md. */
  get skills() { return { read: (name) => require("node:fs").readFileSync(path.join(__dirname, "..", "..", "skills", path.basename(String(name)), "SKILL.md"), "utf8") }; },
  /** Where each whole-module host module's file is, for a plugin's worker thread, which has no host of its own:
   *  the plugin passes these paths in its workerData and the worker requires them there. */
  get "module-paths"() { return { path: (name) => (Object.hasOwn(MODULE_FILES, name) ? require.resolve(MODULE_FILES[name]) : null) }; },
};
// The Meetings plugin: call notes, their speakers and follow-ups use these app modules whole.
for (const [name, file] of Object.entries(MODULE_FILES)) Object.defineProperty(HOST_MODULES, name, { enumerable: true, get: () => require(file) });

function trustedKeys() {
  return require("./device-plugin-keys.json").keys ?? {};
}

/**
 * The device plugins for the running app. `settings` is `{ read(), write(patch) }`; `api()` answers the signed-in
 * `/v1` client (or null); `fetch(url)` downloads a package.
 */
function createDevicePlugins({ app, settings, api = () => null, fetch: fetchImpl = null, roots = null }) {
  const userData = app.getPath("userData");
  return new DevicePlugins({
    roots: roots ?? defaultRoots({ userData, resourcesPath: process.resourcesPath, packaged: app.isPackaged }),
    installDir: path.join(userData, "device-plugins"),
    packaged: app.isPackaged,
    appVersion: app.getVersion(),
    trustedKeys: trustedKeys(),
    hostModules: HOST_MODULES,
    settings,
    api: { request: (method, route, body) => {
      const client = api();
      if (!client) throw new Error(`Sign in to ${BRAND.productName} to install plugins.`);
      return client.request(method, route, body);
    } },
    fetch: fetchImpl,
  });
}

/** The window's view of the device plugins: list, install, remove, and the per-plugin switch. */
function registerDevicePluginHandlers({ handle, plugins, onChange = () => {} }) {
  const changed = (state) => { try { onChange(state); } catch {} return state; };
  handle("devicePlugins:list", () => plugins.list());
  handle("devicePlugins:install", async ({ id }) => changed(await plugins.install(String(id))));
  handle("devicePlugins:uninstall", ({ id }) => changed(plugins.uninstall(String(id))));
  handle("devicePlugins:enable", ({ id, enabled }) => changed(plugins.setEnabled(String(id), enabled === true)));
}

module.exports = { HOST_MODULES, createDevicePlugins, registerDevicePluginHandlers };

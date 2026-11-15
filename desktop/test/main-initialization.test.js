"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

test("the complete main entry initializes before Electron becomes ready", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-main-init-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = path.resolve(__dirname, "../src/main/index.js");
  const entryRequire = createRequire(filename);
  let ready = null;
  const inert = new Proxy(function () { return inert; }, {
    get(_target, property) {
      if (property === Symbol.iterator) return function* () {};
      if (property === Symbol.toPrimitive) return () => "";
      return inert;
    },
    construct() { return inert; },
  });
  const electron = { ...Object.fromEntries(["BrowserWindow", "WebContentsView", "Menu", "Notification", "clipboard", "powerMonitor", "powerSaveBlocker", "Tray", "desktopCapturer", "dialog", "globalShortcut", "ipcMain", "nativeImage", "nativeTheme", "net", "protocol", "session", "shell", "systemPreferences"].map(name => [name, inert])),
    app: new Proxy({ isPackaged: true, setName() {}, getPath: () => directory, getVersion: () => "0.0.0-test", getLocale: () => "en-US", on() {}, requestSingleInstanceLock: () => true, whenReady: () => ({ then(callback) { ready = callback; return inert; } }) }, { get: (target, property) => property in target ? target[property] : inert }) };
  const requireForEntry = name => {
    if (name === "electron") return electron;
    if (name === "../../package.json") return { localBuild: false };
    if (name.startsWith("node:") && name !== "node:child_process") return entryRequire(name);
    if (["./api", "./config"].includes(name)) return entryRequire(name);
    return inert;
  };
  const source = fs.readFileSync(process.env.AGENTSKY_MAIN_TEST_SOURCE || filename, "utf8");
  vm.runInNewContext(source, {
    require: requireForEntry, __dirname: path.dirname(filename), __filename: filename,
    process: { env: {}, platform: process.platform, resourcesPath: directory, argv: [process.execPath, filename], on() {} },
    console, Buffer, URL, URLSearchParams, AbortController, AbortSignal,
    setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }), clearInterval() {}, clearTimeout() {},
  }, { filename, timeout: 5000 });
  assert.equal(typeof ready, "function", "the real entry must reach Electron readiness registration");
});

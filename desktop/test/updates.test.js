"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

const shown = [];
let version = "0.4.32";
let updater;
const MODULE = require.resolve("../src/main/updates");

/** A fresh updates module over a fresh stand-in updater, so each case starts from a clean state. */
function load() {
  updater = Object.assign(new EventEmitter(), { checks: 0, installs: 0, async checkForUpdates() { this.checks += 1; }, quitAndInstall() { this.installs += 1; } });
  delete require.cache[MODULE];
  const originalLoad = Module._load;
  Module._load = function stub(request, ...rest) {
    if (request === "electron") return { app: { isPackaged: true, getVersion: () => version }, dialog: { showMessageBox: async (options) => { shown.push(options); return { response: 1 }; } } };
    if (request === "electron-updater") return { autoUpdater: updater };
    return originalLoad.call(this, request, ...rest);
  };
  try { return require(MODULE); } finally { Module._load = originalLoad; }
}

const markerFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "updates-test-")), "update-install.json");

test.beforeEach(() => { version = "0.4.32"; });

test("a local QA build does not attach update listeners or query the production update feed", () => {
  const updates = load();
  updates.start({ enabled: false });
  assert.equal(updater.checks, 0);
  assert.equal(updater.eventNames().length, 0);
});

test("a downloaded update is offered at once and restarts only when asked", () => {
  const updates = load();
  const offered = [];
  updates.start({ onReady: (ready) => offered.push(ready) });
  assert.equal(updates.ready(), null);
  assert.equal(updates.restartToInstall(), false);
  assert.equal(updater.installs, 0);
  updater.emit("update-downloaded", { version: "0.4.33" });
  assert.deepEqual(offered, ["0.4.33"]);
  assert.equal(updates.ready(), "0.4.33");
  assert.equal(updates.installing(), false);
  assert.equal(updates.restartToInstall(), true);
  assert.equal(updater.installs, 1);
  assert.equal(updates.installing(), true);
});

test("checks run every thirty minutes, a failed background check stays quiet, and none runs while quitting to install", () => {
  const updates = load();
  assert.match(fs.readFileSync(MODULE, "utf8"), /CHECK_EVERY_MS = 30 \* 60 \* 1000/);
  updates.start();
  updater.emit("update-downloaded", { version: "0.4.33" });
  updater.emit("checking-for-update");
  updater.emit("error", new Error("offline"));
  assert.equal(updates.state().failure, null);
  updates.restartToInstall();
  const before = updater.checks;
  updates.checkNow();
  updates.requireUpgrade("0.4.40");
  assert.equal(updater.checks, before, "a check while quitting would re-stage the update under the installer");
});

test("a download that fails is reported with its reason, and Retry fetches it again", () => {
  const updates = load();
  const seen = [];
  updates.start({ onState: (state) => seen.push(state) });
  updater.emit("update-available", { version: "0.4.34" });
  updater.emit("error", new Error("ENOSPC: no space left on device"));
  assert.deepEqual(updates.state().failure, { reason: "disk" });
  assert.deepEqual(seen.at(-1).failure, { reason: "disk" });
  updater.emit("update-downloaded", { version: "0.4.34" });
  assert.equal(updates.state().failure, null);
  assert.ok(updater.checks >= 1);
});

test("an install that throws is reported at once", () => {
  const updates = load();
  updates.start();
  updater.emit("update-downloaded", { version: "0.4.33" });
  updater.quitAndInstall = () => { throw new Error("Could not locate update bundle"); };
  assert.equal(updates.restartToInstall(), false);
  assert.deepEqual(updates.state().failure, { reason: "install" });
  assert.equal(updates.installing(), false);
});

test("a quit for an update that is still under way is not called a failure; a long one offers the restart again", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const updates = load();
  updates.start();
  updater.emit("update-downloaded", { version: "0.4.33" });
  assert.equal(updates.restartToInstall(), true);
  t.mock.timers.tick(30_000);
  assert.deepEqual(updates.state(), { ready: "0.4.33", restarting: true, failure: null, required: null });
  t.mock.timers.tick(3 * 60 * 1000);
  assert.deepEqual(updates.state(), { ready: "0.4.33", restarting: false, failure: null, required: null });
  assert.equal(updates.installing(), false);
});

test("a quit a window called off to keep a draft leaves the update ready, not failed", () => {
  const updates = load();
  updates.start();
  updater.emit("update-downloaded", { version: "0.4.33" });
  updates.restartToInstall();
  updates.quitCancelled();
  assert.deepEqual(updates.state(), { ready: "0.4.33", restarting: false, failure: null, required: null });
  updates.quitCancelled();
  assert.equal(updates.restartToInstall(), true, "Restart to update works again");
});

test("the next launch reads whether the restart installed: on the new version all is well", () => {
  const marker = markerFile();
  let updates = load();
  updates.start({ installMarker: marker });
  updater.emit("update-downloaded", { version: "0.4.33" });
  updates.restartToInstall();
  assert.equal(JSON.parse(fs.readFileSync(marker, "utf8")).version, "0.4.33");
  version = "0.4.33";
  updates = load();
  updates.start({ installMarker: marker });
  assert.equal(updates.state().failure, null);
  assert.equal(fs.existsSync(marker), false);
});

test("an install the installer gave up on (the app was opened again) is a failed install with a Retry that installs it", () => {
  const marker = markerFile();
  let updates = load();
  updates.start({ installMarker: marker });
  updater.emit("update-downloaded", { version: "0.4.33" });
  updates.restartToInstall();
  updates = load();
  const told = [];
  updates.start({ installMarker: marker, onState: (state) => told.push(state) });
  assert.deepEqual(updates.state(), { ready: null, restarting: false, failure: { reason: "install" }, required: null });
  assert.equal(fs.existsSync(marker), false, "read once");
  assert.equal(updater.autoInstallOnAppQuit, true, "it installs on the next quit by itself");
  assert.ok(updater.checks >= 1, "the update is fetched and handed to the installer again at launch");
  updater.emit("update-available", { version: "0.4.33" });
  assert.deepEqual(updates.state().failure, { reason: "install" }, "the failure stays while it downloads again");
  assert.equal(updates.restartToInstall(), true, "Retry before it has downloaded again");
  assert.deepEqual(updates.state(), { ready: null, restarting: true, failure: null, required: null });
  assert.equal(updater.installs, 0);
  updater.emit("update-downloaded", { version: "0.4.33" });
  assert.equal(updater.installs, 1, "Retry restarts into it once it is there");
  assert.equal(updates.installing(), true);
  assert.equal(JSON.parse(fs.readFileSync(marker, "utf8")).version, "0.4.33");
});

test("an interrupted install that downloads again without a Retry stays failed until it is retried", () => {
  const marker = markerFile();
  fs.writeFileSync(marker, JSON.stringify({ version: "0.4.33" }));
  const updates = load();
  updates.start({ installMarker: marker });
  updater.emit("update-downloaded", { version: "0.4.33" });
  assert.deepEqual(updates.state(), { ready: "0.4.33", restarting: false, failure: { reason: "install" }, required: null });
  assert.equal(updates.restartToInstall(), true);
  assert.equal(updater.installs, 1);
  assert.equal(updates.state().failure, null);
});

test("a Retry whose fetch fails says so", () => {
  const marker = markerFile();
  fs.writeFileSync(marker, JSON.stringify({ version: "0.4.33" }));
  const updates = load();
  updates.start({ installMarker: marker });
  updates.restartToInstall();
  updater.emit("error", new Error("offline"));
  assert.deepEqual(updates.state(), { ready: null, restarting: false, failure: { reason: "install" }, required: null });
});

test("every update dialog speaks the person's language and keeps its button order", async () => {
  const updates = load();
  shown.length = 0;
  updates.start({ translate: (text, values) => `ZH:${values ? text.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match) : text}` });
  updates.checkNow();
  updater.emit("update-not-available");
  updates.checkNow();
  updater.emit("update-downloaded", { version: "0.4.40" });
  updates.checkNow();
  updater.emit("error", new Error("offline"));
  await new Promise((resolve) => setImmediate(resolve));
  const own = shown.filter((options) => options.message.startsWith("ZH:"));
  assert.deepEqual(own.map((options) => options.message), ["ZH:AgentSky is up to date.", "ZH:AgentSky 0.4.40 is ready.", "ZH:Could not check for updates."]);
  assert.deepEqual(own.map((options) => options.detail), ["ZH:Version 0.4.32.", "ZH:It installs the next time you quit AgentSky.", "ZH:Check your internet connection and try again."]);
  assert.deepEqual(own[1].buttons, ["ZH:Restart and update", "ZH:Not now"]);
  assert.equal(own[1].defaultId, 1);
});

test("a platform floor above this version is shown, looks for the update at once, and lets a restart fetch it", () => {
  const updates = load();
  const told = [];
  updates.start({ onState: (state) => told.push(state) });
  updater.checks = 0;
  assert.equal(updates.requireUpgrade("0.4.32"), false, "this version meets the floor");
  assert.equal(updates.requireUpgrade("latest"), false, "a floor that is not a version changes nothing");
  assert.equal(updates.state().required, null);
  assert.equal(updates.requireUpgrade("0.4.40"), true);
  assert.equal(updates.state().required, "0.4.40");
  assert.equal(told.at(-1).required, "0.4.40");
  assert.equal(updater.checks, 1);
  assert.equal(updates.requireUpgrade("0.4.35"), false, "a lower floor does not replace a higher one");
  assert.equal(updates.state().required, "0.4.40");
  assert.equal(updates.restartToInstall(), true);
  updater.emit("update-downloaded", { version: "0.4.40" });
  assert.equal(updater.installs, 1);
});

test("versions are ordered as semver orders them", () => {
  const updates = load();
  assert.equal(updates.older("0.4.32", "0.4.200"), true);
  assert.equal(updates.older("0.4.200", "0.4.32"), false);
  assert.equal(updates.older("1.0.0-beta", "1.0.0"), true);
  assert.equal(updates.older("1.0.0", "1.0.0"), false);
  assert.equal(updates.older("dev", "1.0.0"), false);
});

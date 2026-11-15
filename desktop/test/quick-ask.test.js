"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

class TestWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.destroyed = false;
    this.visible = false;
    this.webContents = Object.assign(new EventEmitter(), { mainFrame: {}, sent: [], send(channel, value) { this.sent.push([channel, value]); } });
  }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  setVisibleOnAllWorkspaces(visible, options) { this.allWorkspaces = { visible, ...options }; }
  loadURL(url) { this.url = url; }
  setPosition(x, y) { this.position = { x, y }; }
  show() { this.visible = true; }
  hide() { this.visible = false; }
  focus() {}
  setBackgroundColor(colour) { this.background = colour; }
  destroy() { this.destroyed = true; this.emit("closed"); }
}

const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false });
const display = { workArea: { x: 0, y: 25, width: 1440, height: 875 } };
const originalLoad = Module._load;
Module._load = function load(request) {
  if (request === "electron") {
    return {
      BrowserWindow: TestWindow,
      nativeTheme,
      screen: { getCursorScreenPoint: () => ({ x: 10, y: 10 }), getDisplayNearestPoint: () => display },
    };
  }
  return originalLoad.apply(this, arguments);
};
const quickAsk = require("../src/main/quick-ask");
Module._load = originalLoad;

const options = { partition: "persist:test" };

function eventFrom(window, url, frame = window.webContents.mainFrame) {
  return { sender: window.webContents, senderFrame: Object.assign(frame, { url }) };
}

test("only the app's own views can be opened from Quick Ask", () => {
  assert.equal(quickAsk.isView("settings"), true);
  assert.equal(quickAsk.isView("new"), true);
  assert.equal(quickAsk.isView("https://example.com"), false);
  assert.equal(quickAsk.isView("constructor"), false);
  assert.equal(quickAsk.isView(undefined), false);
});

test("the window sits centred in the upper part of the display under the cursor", () => {
  assert.deepEqual(quickAsk.placement(display.workArea), { x: 380, y: 218 });
  assert.deepEqual(quickAsk.placement({ x: 1440, y: 0, width: 1920, height: 1080 }), { x: 2060, y: 238 });
});

test("preparing loads a hidden floating panel from the app bundle; the shortcut then toggles it", () => {
  const first = quickAsk.prepare(options);
  assert.equal(first.created, true);
  assert.equal(first.window.url, "app://agentsky/quick-ask.html");
  assert.equal(first.window.options.type, "panel");
  assert.equal(first.window.options.webPreferences.sandbox, true);
  assert.equal(first.window.options.webPreferences.partition, "persist:test");
  // Without skipTransformProcessType Electron hides the Dock icon and menu bar for the whole app.
  assert.deepEqual(first.window.allWorkspaces, { visible: true, visibleOnFullScreen: true, skipTransformProcessType: true });
  first.window.emit("ready-to-show");
  assert.equal(first.window.isVisible(), false);

  const shown = quickAsk.toggle(options);
  assert.equal(shown.created, false);
  assert.equal(shown.window, first.window);
  assert.deepEqual(first.window.position, { x: 380, y: 218 });
  assert.equal(first.window.isVisible(), true);

  quickAsk.toggle(options);
  assert.equal(first.window.isVisible(), false);
});

test("losing focus hides the window", () => {
  const { window } = quickAsk.show(options);
  window.emit("blur");
  assert.equal(window.isVisible(), false);
});

test("a window summoned before its page is ready appears once it is, unless dismissed first", () => {
  quickAsk.show(options).window.destroy();
  const summoned = quickAsk.show(options);
  assert.equal(summoned.created, true);
  assert.equal(summoned.window.isVisible(), false);
  summoned.window.emit("ready-to-show");
  assert.equal(summoned.window.isVisible(), true);

  summoned.window.destroy();
  const dismissed = quickAsk.toggle(options);
  quickAsk.toggle(options);
  dismissed.window.emit("ready-to-show");
  assert.equal(dismissed.window.isVisible(), false);
  assert.equal(quickAsk.toggle(options).window.isVisible(), true);
});

test("only the bundled quick-ask page in the quick-ask window is answered", () => {
  const { window } = quickAsk.show(options);
  assert.equal(quickAsk.accepts(eventFrom(window, "app://agentsky/quick-ask.html")), true);
  assert.equal(quickAsk.accepts(eventFrom(window, "app://agentsky/index.html")), false);
  assert.equal(quickAsk.accepts(eventFrom(window, "https://agentsky.dev/quick-ask.html")), false);
  assert.equal(quickAsk.accepts(eventFrom(window, "app://agentsky/quick-ask.html", {})), false);
  assert.equal(quickAsk.accepts(eventFrom(new TestWindow({}), "app://agentsky/quick-ask.html")), false);
});

test("the panel follows the appearance and the accent while it stays open", () => {
  const { window } = quickAsk.show(options);
  quickAsk.setAccent("emerald");
  assert.deepEqual(window.webContents.sent.slice(-2), [["quick-ask:accent", "emerald"], ["settings:changed", { language: "en" }]]);
  assert.equal(window.background, "#ffffff");

  nativeTheme.shouldUseDarkColors = true;
  nativeTheme.emit("updated");
  assert.equal(window.background, "#212121");

  window.webContents.sent.length = 0;
  window.webContents.emit("did-finish-load");
  assert.deepEqual(window.webContents.sent, [["quick-ask:accent", "emerald"], ["settings:changed", { language: "en" }]]);

  quickAsk.setAccent(null);
  assert.deepEqual(window.webContents.sent.slice(-2), [["quick-ask:accent", null], ["settings:changed", { language: "en" }]]);
  nativeTheme.shouldUseDarkColors = false;
});


test("Quick Ask publishes the canonical language without reloading its exact authorized page", () => {
  const { window } = quickAsk.prepare(options);
  const url = window.url;
  quickAsk.setLanguage("zh");
  assert.deepEqual(window.webContents.sent.at(-1), ["settings:changed", { language: "zh" }]);
  assert.equal(window.url, url);
  assert.equal(quickAsk.accepts(eventFrom(window, url)), true);
  window.webContents.emit("did-finish-load");
  assert.ok(window.webContents.sent.some(([channel, patch]) => channel === "settings:changed" && patch.language === "zh"));
  assert.throws(() => quickAsk.setLanguage("invalid"), /invalid language/);
});


test("Quick Ask preload exposes only validated language changes and releases its listener", () => {
  const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
  const ipc = new EventEmitter();
  let exposed;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/preload-quick-ask.js"), "utf8"), { require: name => {
    assert.equal(name, "electron");
    return { contextBridge: { exposeInMainWorld: (_name, bridge) => { exposed = bridge; } }, ipcRenderer: ipc };
  } });
  const values = [];
  const stop = exposed.onLanguage(value => values.push(value));
  for (const patch of [null, [], { language: "fr" }, { accent: "emerald" }, { language: "zh" }, { language: "en" }]) ipc.emit("settings:changed", {}, patch);
  assert.deepEqual(values, ["zh", "en"]);
  stop();
  ipc.emit("settings:changed", {}, { language: "zh" });
  assert.deepEqual(values, ["zh", "en"]);
});

test("the actual account-runtime clear discards only the old Quick Ask renderer and immediately rejects its sender", () => {
  const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
  quickAsk.prepare(options).window.destroy();
  const { window: old } = quickAsk.show(options);
  old.webContents.unsentText = "synthetic account A draft";
  const clear = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const cache = { signedOut() {} };
  const world = { browserDataImport: null, threadList: { reset() {} }, responseCache: () => ({ clear() {} }), quickAsk, libraryDiscussion: null, streams: { stopAll() {} }, attention: { reset() {} }, shares: { reset() {} }, teamAttentionRead: 0, replies: new Map(), thisMac: null, localSync: null, traceLibrary: null, environmentMirror: null, wechatReader: null, updateDock() {}, untitledThreads: new Set(), artifactPreview: cache, browserTabs: cache, threadActions: cache, warmClaude: { closed: 0, closeAll() { this.closed += 1; } } };
  vm.runInNewContext("function endLocalChatBrowsers() {}\n" + clear.slice(clear.indexOf("function clearAccountRuntime("), clear.indexOf("function signOut(")) + "\nclearAccountRuntime();", world);
  assert.equal(world.warmClaude.closed, 1, "the old account's kept Claude Code processes end with it");
  assert.equal(old.isDestroyed(), true);
  assert.equal(quickAsk.accepts(eventFrom(old, "app://agentsky/quick-ask.html")), false);
  const next = quickAsk.prepare(options);
  assert.equal(next.created, true);
  assert.notEqual(next.window.webContents, old.webContents);
  assert.equal(next.window.webContents.unsentText, undefined);
  old.emit("ready-to-show");
  quickAsk.show(options);
  assert.equal(next.window.isVisible(), false);
  next.window.emit("ready-to-show");
  assert.equal(next.window.isVisible(), true);
  const sent = next.window.webContents.sent.length;
  old.emit("blur"); old.emit("closed"); old.webContents.emit("did-finish-load");
  assert.equal(next.window.isVisible(), true);
  assert.equal(next.window.webContents.sent.length, sent);
  assert.equal(quickAsk.prepare(options).window, next.window);
  assert.equal(quickAsk.accepts(eventFrom(next.window, "app://agentsky/quick-ask.html")), true);
});

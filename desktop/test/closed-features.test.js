"use strict";

// The open-source export leaves the closed plugins out, and the app must still start and say each is not installed.
// This loads closed-features.js with every closed module hidden, as the export has it, and checks that each stand-in
// answers every member the main process reaches for.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const MAIN = path.join(__dirname, "..", "src", "main");
const LOADER = path.join(MAIN, "closed-features.js");
const CLOSED = ["./activity-history", "./plugins/crm", "./wechat-reader", "./mac-app-access"];

function withoutClosedModules() {
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...rest) {
    if (parent?.filename === LOADER && CLOSED.includes(request)) throw Object.assign(new Error(`Cannot find module '${request}'`), { code: "MODULE_NOT_FOUND" });
    return resolve.call(this, request, parent, ...rest);
  };
  delete require.cache[LOADER];
  try {
    return require(LOADER);
  } finally {
    Module._resolveFilename = resolve;
    delete require.cache[LOADER];
  }
}

const indexSource = fs.readFileSync(path.join(MAIN, "index.js"), "utf8");
const membersOf = (pattern) => [...new Set([...indexSource.matchAll(pattern)].map((match) => match[1]))];

test("a build without the closed plugins reports each as not installed", () => {
  const features = withoutClosedModules();
  assert.deepEqual(features.installed, { activityHistory: false, crm: false, wechat: false, macApps: false });
  assert.equal(features.WechatReader, null);
  assert.equal(features.MacAppAccess, null);
  assert.deepEqual(features.MAC_APPS, {});
});

test("the Computer History stand-in answers every member the main process uses", () => {
  const { activityHistory } = withoutClosedModules();
  const history = new activityHistory.ActivityHistory({});
  const used = membersOf(/computerHistory\??\.([a-zA-Z]+)/g);
  assert.ok(used.length > 5, "the main process reads Computer History through `computerHistory`");
  assert.deepEqual(used.filter((member) => !(member in history)), []);
  assert.throws(() => history.status(), { code: "not_installed" });
});

test("the CRM stand-in answers every member the main process uses", async () => {
  const { crm } = withoutClosedModules();
  const plugin = new crm.CrmPlugin({});
  const used = membersOf(/crm\(\)\??\.([a-zA-Z]+)/g);
  assert.ok(used.length > 0);
  assert.deepEqual(used.filter((member) => typeof plugin[member] !== "function"), []);
  assert.equal(await plugin.installed(), false);
  assert.equal((await plugin.status()).installed, false);
});

test("dictation and on-device speech are open and load on their own", () => {
  assert.equal(typeof require("../src/main/dictation").Dictation, "function");
  assert.equal(typeof require("../src/main/speech-models").SpeechModels, "function");
});

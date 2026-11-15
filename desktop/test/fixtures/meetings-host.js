"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// The Meetings device plugin, bound to the app's host modules (the closed tree beside this checkout).
const { register } = require("../support/meetings-plugin").meetingsModule();

/** The Meetings plugin registered against a quiet host; `overrides` replaces any part the test is about. */
function registerForTest(overrides = {}) {
  const dataDir = overrides.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "meetings-host-"));
  const handlers = new Map();
  const events = [];
  const meetings = register({
    dataDir,
    releaseBuild: false,
    handle: (channel, handler) => handlers.set(channel, handler),
    authorized: (work) => work(),
    sendToPage: (channel, payload) => events.push({ channel, payload }),
    updateTray() {}, tell() {}, translate: () => (text) => text, confirm: async () => false, openOutside: async () => ({ opened: true }), openView() {}, showWindow() {},
    notifications: { show() {} },
    settings: () => ({ read: () => ({}), write() {} }),
    auth: () => ({ read: () => ({ token: "sky_test", email: "me@example.test" }) }),
    authGeneration: () => 1,
    macOnly: () => false,
    gatewayBase: () => null,
    fetch: async () => { throw new Error("offline"); },
    api: { request: async () => ({}) },
    threadsApi: { request: async () => ({}) },
    selectedWorkspace: () => "",
    timeline: null,
    timelineForContext: () => null,
    upload: async () => null,
    speechModels: () => ({ installed: () => false, dir: () => null }),
    locale: () => "en-US",
    macApps: () => null,
    wechatCall: () => null,
    handoffs: () => [],
    chats: () => [],
    updateChat() {},
    chatRunning: () => false,
    startChat: async () => null,
    assertDeviceCurrent: (options = {}) => { if (options.isCurrent && !options.isCurrent()) throw new Error("revoked"); },
    hostRequestOptions: (options) => options,
    ...overrides,
  });
  return { meetings, handlers, events, dataDir };
}

module.exports = { registerForTest };

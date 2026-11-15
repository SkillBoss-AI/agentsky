"use strict";

/**
 * Asserts that every cloud uploader is a no-op when the "Only on this Mac"
 * switch is on. Each test uses the module's own constructor; no network calls
 * should be made when macOnly() returns true.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

// Stub out Electron before any module that requires it is loaded.
const originalLoad = Module._load;
Module._load = function load(request) {
  if (request === "electron") return {
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    net: { fetch: async () => { throw new Error("net.fetch must be stubbed in tests"); } },
    ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
    app: { getPath: () => os.tmpdir(), getVersion: () => "0.0.0-test", isPackaged: false },
    shell: { openExternal: async () => {} },
  };
  return originalLoad.apply(this, arguments);
};

// ── LocalSync ─────────────────────────────────────────────────────────────────

const { LocalSync } = require("../src/main/local-sync");

test("LocalSync.start() is a no-op when macOnly is true", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-only-sync-"));
  const calls = [];
  const sync = new LocalSync({
    dataDir: dir,
    api: { request: () => { calls.push("api"); return Promise.resolve({}); }, universe: () => null },
    threadsApi: { request: () => Promise.resolve({}) },
    settings: { read: () => ({ localSync: { enabled: true } }), write: () => {} },
    signedIn: () => true,
    macOnly: () => true,
  });
  sync.start();
  assert.equal(sync.running, false, "running must stay false when macOnly is true");
  assert.equal(calls.length, 0, "no API calls when macOnly is true");
  fs.rmSync(dir, { recursive: true });
});

test("LocalSync.start() runs normally when macOnly is false", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-only-sync-on-"));
  const sync = new LocalSync({
    dataDir: dir,
    api: { request: () => Promise.resolve({}), universe: () => null },
    threadsApi: { request: () => Promise.resolve({}) },
    settings: { read: () => ({ localSync: { enabled: true } }), write: () => {} },
    signedIn: () => true,
    macOnly: () => false,
    timers: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} },
    watch: () => ({ close: () => {} }),
  });
  sync.start();
  assert.equal(sync.running, true, "running should be true when macOnly is false");
  sync.stop();
  fs.rmSync(dir, { recursive: true });
});

// ── BrowserLoginSync ──────────────────────────────────────────────────────────

const { browserUse, SKIP_WITHOUT } = require("./support/device-plugins");
const loginTest = (name, ...rest) => test(name, { skip: !browserUse && SKIP_WITHOUT }, ...rest);

loginTest("BrowserLoginSync.flush() returns null and makes no request when macOnly is true", async () => {
  const { EventEmitter } = require("node:events");
  const jar = new EventEmitter();
  jar.get = async () => [{ name: "sid", value: "secret", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: false, session: false, expirationDate: 1800000000, sameSite: "lax" }];
  const calls = [];
  const sync = browserUse.createLoginSync({
    session: { cookies: jar },
    api: { request: async (...args) => { calls.push(args); return { sites: [] }; } },
    signedIn: () => true,
    macOnly: () => true,
    context: () => "ctx",
  });
  sync.start();
  const result = await sync.flush("example.com");
  assert.equal(result, null, "flush must return null when macOnly is true");
  assert.equal(calls.length, 0, "no API request must be made when macOnly is true");
});

loginTest("BrowserLoginSync.flush() uploads cookies when macOnly is false", async () => {
  const { EventEmitter } = require("node:events");
  const jar = new EventEmitter();
  const cookie = { name: "sid", value: "secret", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: false, session: false, expirationDate: 1800000000, sameSite: "lax" };
  jar.get = async () => [cookie];
  const calls = [];
  const sync = browserUse.createLoginSync({
    session: { cookies: jar },
    api: { request: async (...args) => { calls.push(args); return { sites: ["example.com"] }; } },
    signedIn: () => true,
    macOnly: () => false,
    context: () => "ctx",
  });
  sync.start();
  await sync.flush("example.com");
  assert.equal(calls.length, 1, "flush must make exactly one API call when macOnly is false");
  assert.equal(calls[0][0], "POST");
});

// ── DriveUploads ──────────────────────────────────────────────────────────────

const { DriveUploads } = require("../src/main/drive-uploads");

test("DriveUploads.next() starts no uploads when macOnly is true", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-only-drive-"));
  const file = path.join(dir, "drive-uploads.json");
  const runCalls = [];
  const uploads = new DriveUploads({
    api: { request: async () => ({}), universe: () => null },
    file,
    put: async () => { runCalls.push("put"); return { status: 200 }; },
    mediaTypeOf: () => "application/octet-stream",
    macOnly: () => true,
  });
  // Queue a fake item directly
  uploads.items.push({ key: "test", path: file, name: "test.bin", size: 1, sent: 0, phase: "queued", error: null });
  uploads.next();
  assert.equal(uploads.running.size, 0, "no uploads should start when macOnly is true");
  fs.rmSync(dir, { recursive: true });
});

test("DriveUploads.next() starts uploads when macOnly is false", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-only-drive-on-"));
  const file = path.join(dir, "drive-uploads.json");
  // Prevent the actual upload from happening; we just check that running grows.
  let runCalled = false;
  const uploads = new DriveUploads({
    api: { request: async () => ({ id: "x", upload_url: "http://x", chunk_size: 1024, expires_at: new Date(Date.now() + 1e9).toISOString() }), universe: () => null },
    file,
    put: async () => { runCalled = true; return { status: 200, json: async () => ({}) }; },
    mediaTypeOf: () => "application/octet-stream",
    macOnly: () => false,
  });
  // Write a real file to upload
  fs.writeFileSync(file, "x");
  uploads.items.push({ key: "test", path: file, name: "test.txt", size: 1, sent: 0, phase: "queued", error: null });
  uploads.next();
  assert.equal(uploads.running.size, 1, "upload must start when macOnly is false");
  fs.rmSync(dir, { recursive: true });
});

// ── ThisMac ───────────────────────────────────────────────────────────────────
// Keep electron stub active while loading this-mac.js (it requires electron at module level)
const { ThisMac } = require("../src/main/this-mac");
// Restore original loader after all electron-dependent modules are loaded
Module._load = originalLoad;

test("ThisMac.connect() returns false without registering when macOnly is true", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-only-this-mac-"));
  const calls = [];
  const mac = new ThisMac({
    api: { request: async (...args) => { calls.push(args); return {}; }, token: () => "tok" },
    apiBase: "https://api.test/v1",
    appVersion: "0.0.0",
    owner: () => "test@example.com",
    confirmWith: async () => true,
    stateFile: path.join(dir, "this-mac.json"),
    macOnly: () => true,
    fetch: async () => { calls.push("fetch"); return { ok: false, status: 500, json: async () => ({}) }; },
  });
  const result = await mac.connect();
  assert.equal(result, false, "connect must return false when macOnly is true");
  assert.equal(calls.length, 0, "no registration calls must be made when macOnly is true");
  fs.rmSync(dir, { recursive: true });
});

// ── WechatReader ──────────────────────────────────────────────────────────────

// The WeChat reader is a closed implementation: an open-source checkout has none to start.
const { WechatReader } = require("../src/main/closed-features");

test("WechatReader.start() is a no-op when macOnly is true", { skip: !WechatReader && require("./support/closed-features").SKIP_WITHOUT }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-only-wechat-"));
  const spawns = [];
  const reader = new WechatReader({
    dataDir: dir,
    api: { request: async () => ({}) },
    settings: { read: () => ({ wechat: { enabled: true, allowlist: ["someone"] } }), write: () => {} },
    helperBin: "/nonexistent/helper",
    signedIn: () => true,
    macOnly: () => true,
    spawn: (...args) => { spawns.push(args); return { on: () => {}, stdout: { on: () => {} }, stderr: { on: () => {} } }; },
    timers: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} },
  });
  reader.start();
  assert.equal(reader.running, false, "running must stay false when macOnly is true");
  assert.equal(spawns.length, 0, "no helper spawn when macOnly is true");
  fs.rmSync(dir, { recursive: true });
});

// ── MeetingNotesCloud ─────────────────────────────────────────────────────────

const { makeMeetingNotesUpload } = require("./support/meetings-plugin").meetingsModule("meeting-notes-cloud");

test("makeMeetingNotesUpload returns null without calling doUpload when macOnly is true", async () => {
  const calls = [];
  const upload = makeMeetingNotesUpload({
    macOnly: () => true,
    doUpload: async (params) => { calls.push(params); return { fileId: "x" }; },
  });
  const result = await upload({ name: "call.m4a", mediaType: "audio/m4a", bytes: Buffer.from("x") });
  assert.equal(result, null, "upload must return null when macOnly is true");
  assert.equal(calls.length, 0, "doUpload must not be called when macOnly is true");
});

test("makeMeetingNotesUpload delegates to doUpload when macOnly is false", async () => {
  const calls = [];
  const upload = makeMeetingNotesUpload({
    macOnly: () => false,
    doUpload: async (params) => { calls.push(params); return { fileId: "abc" }; },
  });
  const params = { name: "call.m4a", mediaType: "audio/m4a", bytes: Buffer.from("data") };
  const result = await upload(params);
  assert.deepEqual(result, { fileId: "abc" }, "upload must return doUpload result when macOnly is false");
  assert.equal(calls.length, 1, "doUpload must be called exactly once when macOnly is false");
  assert.deepEqual(calls[0], params, "doUpload must receive the original params");
});


// ── SessionCloudGuard ─────────────────────────────────────────────────────────

const { assertCloudSessionAllowed, MAC_ONLY_CODE } = require("../src/main/session-cloud-guard");

test("a cloud session call is refused with the calm state when macOnly is true", () => {
  assert.throws(() => assertCloudSessionAllowed(() => true), (error) => {
    assert.equal(error.code, MAC_ONLY_CODE);
    assert.match(error.message, /^Turn the cloud back on to use this\./);
    return true;
  });
});

test("a cloud session call goes through when macOnly is false", () => {
  assert.doesNotThrow(() => assertCloudSessionAllowed(() => false));
});

test("index.js defines macOnly before its first use, so the app loads", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  const defined = source.indexOf("const macOnly = ");
  assert.ok(defined >= 0);
  assert.ok(defined < source.search(/\bmacOnly\b(?! = )/), "macOnly is used before it is defined");
});

test("sessions:start, sessions:send and local:lift check the switch before anything reaches the cloud", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  for (const channel of ["sessions:start", "sessions:send", "local:lift"]) {
    const at = source.indexOf(`handle("${channel}"`);
    assert.ok(at >= 0, `${channel} handler exists`);
    const body = source.slice(source.indexOf("\n", at) + 1).split("\n")[0];
    assert.equal(body.trim(), "assertCloudSessionAllowed(macOnly);", `${channel} refuses first`);
  }
});

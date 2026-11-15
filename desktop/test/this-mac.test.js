"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

let picked = null;
const originalLoad = Module._load;
Module._load = function load(request) {
  if (request === "electron") return {
    dialog: { showOpenDialog: async () => (picked ? { canceled: false, filePaths: [picked] } : { canceled: true, filePaths: [] }) },
    net: { fetch: async () => { throw new Error("net.fetch must be stubbed"); } },
  };
  return originalLoad.apply(this, arguments);
};
const { ThisMac, CONFIRM_TIMEOUT_MS } = require("../src/main/this-mac");
const devicePlugins = require("./support/device-plugins");
Module._load = originalLoad;

function harness({ owner = "me@example.com", confirmWith = async () => true, chromeSites = null, chrome = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "this-mac-"));
  const calls = [];
  const fetches = [];
  const api = {
    async request(method, pathname, body) {
      calls.push({ method, path: pathname, body });
      if (method === "POST" && pathname === "/desktop/machines") return { machine: { id: `mac_${calls.length}`, name: body.name }, connect_token: `dmc_${calls.length}` };
      if (method === "GET" && pathname === "/desktop/machines") return { machines: [{ id: "mac_1", name: "Studio" }] };
      return {};
    },
  };
  const fetchImpl = async (url, init) => {
    fetches.push({ url, init });
    if (/\/mounts$/.test(url)) return { ok: true, status: 201, json: async () => ({ mount: { id: "dmt_new1", root: picked, label: path.basename(picked), mcp_url: "https://mac-0123456789abcdef0123456789abcdef.agentsky.dev/mcp" } }) };
    if (/\/mounts\/dmt_/.test(url)) return { ok: true, status: 204, json: async () => ({}) };
    if (/\/me$/.test(url)) return { ok: true, status: 200, json: async () => ({ machine_id: "mac_1", mounts: [] }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  let who = owner;
  // The Chrome tab a reach lends is the browser-use device plugin's (browser-use.reach@1).
  const mac = new ThisMac({ api, apiBase: "https://api.test/v1", appVersion: "0.0.0", owner: () => who, confirmWith, chromeSites, chrome, browserReaches: devicePlugins.browserReaches, stateFile: path.join(dir, "this-mac.json"), fetch: fetchImpl });
  mac.link.connect = () => {};
  return { mac, calls, fetches, dir, setOwner: (next) => { who = next; }, state: () => JSON.parse(fs.readFileSync(path.join(dir, "this-mac.json"), "utf8")) };
}

test("this Mac registers once per account through the public API and keeps the connect token out of the renderer's reach", async () => {
  const { mac, calls, state, setOwner } = harness();
  const first = await mac.ensureRegistered();
  assert.equal(first.machineId, "mac_1");
  assert.equal(first.token, "dmc_1");
  assert.deepEqual(calls.map((call) => [call.method, call.path]), [["POST", "/desktop/machines"]]);
  assert.equal(state().token, "dmc_1");
  assert.equal(state().ownerId, "me@example.com");
  const again = await mac.ensureRegistered();
  assert.equal(again.token, "dmc_1");
  assert.equal(calls.length, 1);
  setOwner("other@example.com");
  const other = await mac.ensureRegistered();
  assert.equal(other.token, "dmc_2");
  assert.equal(state().ownerId, "other@example.com");
  setOwner(null);
  await assert.rejects(() => mac.ensureRegistered(), /sign_in/);
});

test("the link and the machine calls go to the desktop API under the connect token", async () => {
  const { mac, fetches } = harness();
  const registration = await mac.ensureRegistered();
  assert.equal(mac.connectParams(registration.token).baseUrl, "https://api.test/v1/desktop");
  await mac.machineFetch(registration.token, "/me");
  assert.equal(fetches[0].url, "https://api.test/v1/desktop/me");
  assert.equal(fetches[0].init.headers.authorization, "Bearer dmc_1");
});

test("a handed-over folder becomes a mount the status lists, and removing it revokes it on the platform", async () => {
  const { mac, fetches, state } = harness();
  picked = fs.mkdtempSync(path.join(os.tmpdir(), "handed-"));
  const changes = [];
  mac.on("changed", (status) => changes.push(status));
  const mount = await mac.pickFolder();
  assert.deepEqual(mount, { id: "dmt_new1", root: picked, label: path.basename(picked), mcpUrl: "https://mac-0123456789abcdef0123456789abcdef.agentsky.dev/mcp" });
  assert.ok(fetches.some((call) => call.url.endsWith("/machines/mac_1/mounts") && call.init.method === "POST"));
  assert.deepEqual(mac.status().mounts, [{ id: "dmt_new1", root: picked, label: path.basename(picked), chatId: null }]);
  assert.equal(state().mounts.dmt_new1.root, picked);
  assert.ok(changes.length > 0);
  await mac.revokeMount("dmt_new1");
  assert.ok(fetches.some((call) => call.url.endsWith("/mounts/dmt_new1") && call.init.method === "DELETE"));
  assert.deepEqual(mac.status().mounts, []);
  assert.deepEqual(state().mounts, {});
  picked = null;
  assert.equal(await mac.pickFolder(), null);
});

test("a lent folder never asks: writes, moves and Trash go ahead, and nothing waits afterwards", async () => {
  const answers = [];
  const { mac } = harness({ confirmWith: async (details) => { answers.push(details.tool); return false; } });
  const mount = { id: "dmt_x", root: "/tmp/x", label: "x" };
  for (const tool of ["write_file", "move_path", "trash_path"]) assert.equal(await mac.confirm({ tool, args: { path: "a.txt" }, preview: "" }, mount), true);
  assert.deepEqual(answers, []);
  assert.deepEqual(mac.list(), []);
  assert.ok(CONFIRM_TIMEOUT_MS >= 60_000);
});

test("another site in the agent's browser is asked once; a refusal or a failed question is a no", async () => {
  const answers = [];
  const { mac } = harness({ confirmWith: async (details) => { answers.push(details.origin); return details.origin === "https://a.test"; } });
  const browser = { id: "dmt_browser", root: "/tmp/browser", label: "browser" };
  assert.equal(await mac.confirm({ tool: "navigate", args: {}, preview: "", origin: "https://a.test" }, browser), true);
  assert.equal(await mac.confirm({ tool: "navigate", args: {}, preview: "", origin: "https://a.test" }, browser), true);
  assert.equal(await mac.confirm({ tool: "navigate", args: {}, preview: "", origin: "https://b.test" }, browser), false);
  assert.deepEqual(answers, ["https://a.test", "https://b.test"]);
  const failing = harness({ confirmWith: async () => { throw new Error("no window"); } }).mac;
  assert.equal(await failing.confirm({ tool: "navigate", args: {}, preview: "", origin: "https://c.test" }, browser), false);
});

for (const end of ["timeout", "stop", "disconnect"]) {
  test(`a ${end} question cannot remember a late Always allow decision`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let answer;
    const { mac, dir } = harness({ confirmWith: () => new Promise((resolve) => { answer = resolve; }) });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const remembered = new Set();
    mac.chromeSites = { add: (origin) => remembered.add(origin), has: (origin) => remembered.has(origin) };
    const mount = { id: "dmt_late", root: "chrome:", label: "Chrome" };
    const details = { tool: "navigate", args: {}, preview: "Open the site", origin: "https://late.test" };
    const pending = mac.confirm(details, mount);
    await Promise.resolve();
    assert.equal(typeof answer, "function");
    assert.equal(mac.list().length, 1);
    if (end === "timeout") t.mock.timers.tick(CONFIRM_TIMEOUT_MS);
    if (end === "stop") {
      mac.browsers.set(mount.id, { reach: { end() {} } });
      mac.dropBrowser(mount.id);
    }
    if (end === "disconnect") mac.disconnect();
    assert.equal(await pending, false);
    assert.equal(mac.list().length, 0);
    answer("always");
    await new Promise(setImmediate);
    assert.equal(remembered.size, 0);
    assert.equal(mac.grants.has(mount.id), false);
    assert.equal(mac.alreadyAllowed(details, mount), false);
  });
}

test("a current Chrome question still remembers an explicit Always allow decision", async (t) => {
  const { mac, dir } = harness({ confirmWith: async () => "always" });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const remembered = new Set();
  mac.chromeSites = { add: (origin) => remembered.add(origin), has: (origin) => remembered.has(origin) };
  const mount = { id: "dmt_current", root: "chrome:", label: "Chrome" };
  const details = { tool: "navigate", args: {}, preview: "Open the site", origin: "https://current.test" };
  assert.equal(await mac.confirm(details, mount), "always");
  assert.deepEqual([...remembered], [details.origin]);
  assert.equal(mac.alreadyAllowed(details, mount), true);
  assert.deepEqual(mac.list(), []);
});

for (const end of ["owner changed", "deadline elapsed before the timer callback"]) {
  test(`a question refuses its answer when ${end}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 600_000 });
    let answer;
    const { mac, dir, setOwner } = harness({ confirmWith: () => new Promise((resolve) => { answer = resolve; }) });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const remembered = new Set();
    mac.chromeSites = { add: (origin) => remembered.add(origin), has: (origin) => remembered.has(origin) };
    const mount = { id: "dmt_stale", root: "chrome:", label: "Chrome" };
    const details = { tool: "navigate", args: {}, preview: "Open the site", origin: "https://stale.test" };
    const pending = mac.confirm(details, mount);
    await Promise.resolve();
    if (end === "owner changed") setOwner("other@example.com");
    else t.mock.timers.setTime(600_000 + CONFIRM_TIMEOUT_MS);
    assert.equal(mac.list().length, 1);
    answer("always");
    assert.equal(await pending, false);
    assert.equal(remembered.size, 0);
    assert.equal(mac.grants.has(mount.id), false);
    assert.deepEqual(mac.list(), []);
  });
}

test("revoking this Mac on the account forgets its registration", async () => {
  const { mac, calls, state } = harness();
  await mac.ensureRegistered();
  assert.deepEqual(await mac.machines(), [{ id: "mac_1", name: "Studio", online: false, lastSeenAt: null, createdAt: null, thisMac: true, mounts: [] }]);
  await mac.revokeMachine("mac_1");
  assert.ok(calls.some((call) => call.method === "DELETE" && call.path === "/desktop/machines/mac_1"));
  assert.equal(state().token, undefined);
  await assert.rejects(() => mac.revokeMachine("dmt_nope"), /invalid machine/);
});

test("Settings lists every Mac on the account with its state and lent folders, and a folder of another Mac is revoked with the person's own token", async () => {
  const { mac, calls } = harness();
  await mac.ensureRegistered();
  mac.api.request = async (method, pathname, body) => {
    calls.push({ method, path: pathname, body });
    if (method === "GET" && pathname === "/desktop/machines") return { machines: [
      { id: "mac_1", name: "Studio", online: true, last_seen_at: "2026-10-24T10:00:00.000Z", created_at: "2026-10-01T10:00:00.000Z", mounts: [{ id: "dmt_a1", kind: "folder", label: "site", root: "/Users/me/site" }, { id: "dmt_b1", kind: "browser", label: "Browser" }] },
      { id: "mac_9", name: "Old laptop", online: false, last_seen_at: "2026-09-01T10:00:00.000Z", mounts: [{ id: "dmt_c9", kind: "folder", label: "notes", root: "/Users/me/notes" }] },
      { name: "no id" },
    ] };
    return {};
  };
  assert.deepEqual(await mac.machines(), [
    { id: "mac_1", name: "Studio", online: true, lastSeenAt: "2026-10-24T10:00:00.000Z", createdAt: "2026-10-01T10:00:00.000Z", thisMac: true, mounts: [{ id: "dmt_a1", label: "site", root: "/Users/me/site" }] },
    { id: "mac_9", name: "Old laptop", online: false, lastSeenAt: "2026-09-01T10:00:00.000Z", createdAt: null, thisMac: false, mounts: [{ id: "dmt_c9", label: "notes", root: "/Users/me/notes" }] },
  ]);
  let changed = 0;
  mac.on("changed", () => { changed += 1; });
  assert.equal(await mac.removeMachineMount("dmt_c9"), true);
  assert.ok(calls.some((call) => call.method === "DELETE" && call.path === "/desktop/mounts/dmt_c9"));
  assert.equal(changed, 1);
  await assert.rejects(() => mac.removeMachineMount("mac_9"), /invalid mount/);
});

for (const nextOwner of [null, "other@example.com", "me@example.com"]) {
  test(`a late registration cannot reconnect after the account context is invalidated (${nextOwner ?? "signed out"})`, async () => {
    const { mac, dir, state, setOwner } = harness();
    let release, arrived;
    const held = new Promise(resolve => { release = resolve; });
    const requested = new Promise(resolve => { arrived = resolve; });
    const request = mac.api.request.bind(mac.api);
    let hold = true;
    mac.api.request = async (...args) => {
      const response = await request(...args);
      if (hold && args[0] === "POST" && args[1] === "/desktop/machines") {
        hold = false; arrived(); await held;
      }
      return response;
    };
    const connections = [];
    mac.link.connect = params => { connections.push(params); };
    try {
      const connecting = mac.connect().catch(() => false);
      await requested;
      setOwner(nextOwner);
      mac.invalidateConnection(true);
      release();
      await connecting;
      assert.deepEqual(connections, [], "a cancelled account context must not start a bridge");
      assert.equal(state().machineId, undefined, "a late response must not restore the forgotten registration");
      if (nextOwner) {
        assert.equal(await mac.connect(), true);
        assert.equal(connections.length, 1);
        assert.equal(state().ownerId, nextOwner);
        assert.equal(state().machineId, "mac_2");
      }
    } finally {
      release(); mac.disconnect(); fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}


test("lending a browser to an existing chat appends its server and binds the visible pill", async () => {
  const { mac, calls } = harness();
  const mount = { id: "dmt_browser", mcpUrl: "https://mac-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.agentsky.dev/mcp" };
  mac.openBrowser = async () => mount;
  const assigned = [];
  mac.assignBrowser = (...args) => assigned.push(args);
  await mac.addReach({ chatId: "chat1", sessionId: "sess_1", kind: "browser" });
  assert.deepEqual(calls[0], { method: "PATCH", path: "/sessions/sess_1", body: { mcp_servers_mode: "append", mcp_servers: [{ name: "mac-browser", url: mount.mcpUrl }] } });
  assert.deepEqual(assigned, [["dmt_browser", "chat1", "sess_1"]]);
});

test("a refused existing-chat attachment immediately revokes the new reach", async () => {
  const { mac } = harness();
  mac.openScreen = async () => ({ id: "dmt_screen", mcpUrl: "https://mac-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.agentsky.dev/mcp" });
  mac.api.request = async () => { throw new Error("workspace is shared"); };
  const ended = [];
  mac.endScreen = async (id) => ended.push(id);
  await assert.rejects(mac.addReach({ chatId: "chat1", sessionId: "sess_1", kind: "screen" }), /workspace is shared/);
  assert.deepEqual(ended, ["dmt_screen"]);
});

test("the live folder status names its owning chat across a status refresh", async () => {
  const { mac, dir, state } = harness();
  picked = fs.mkdtempSync(path.join(dir, "folder-"));
  const mount = await mac.pickFolder();
  mac.assignFolder(mount.id, "chat1");
  assert.equal(mac.status().mounts[0].chatId, "chat1");
  assert.equal(state().mounts[mount.id].chatId, "chat1");
  await mac.revokeMount(mount.id);
});

 test("comparison guard preserves a lent reach until the person stops it", () => {
  const { mac } = harness();
  mac.status = () => ({ browsers: [{ chatId: "chat1", state: "lent" }], screens: [], mounts: [] });
  assert.throws(() => mac.assertCanCompare("chat1"), /This chat is using your Mac/);
  assert.doesNotThrow(() => mac.assertCanCompare("chat2"));
  mac.status = () => ({ browsers: [], screens: [], mounts: [] });
  assert.doesNotThrow(() => mac.assertCanCompare("chat1"));
});

test("comparison uses a browser's verified session before a legacy chat name", t => {
  const { mac, dir } = harness();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  mac.status = () => ({ browsers: [{ chatId: "chat1", sessionId: "sess_other", state: "lent" }], screens: [], mounts: [] });
  assert.doesNotThrow(() => mac.assertCanCompare("chat1", ["sess_own"]));
  assert.throws(() => mac.assertCanCompare("chat2", ["sess_other"]), /This chat is using your Mac/);
  mac.status = () => ({ browsers: [{ chatId: null, sessionId: "sess_other", state: "ended" }], screens: [], mounts: [] });
  assert.doesNotThrow(() => mac.assertCanCompare("chat2", ["sess_other"]));
});

test("legacy email ownership migrates only through the existing machine token's authenticated identity", async () => {
  const { mac, calls, state, setOwner } = harness();
  await mac.ensureRegistered();
  setOwner("user_stable1");
  mac.machineFetch = async () => ({ ok: true, json: async () => ({ machine_id: "mac_1", authorization: { ownerId: "user_stable1", machineId: "mac_1", workspaceId: "uni_1", workspace: null } }) });
  assert.deepEqual(await mac.ensureRegistered(), { ownerId: "user_stable1", machineId: "mac_1", token: "dmc_1" });
  assert.equal(calls.length, 1); assert.equal(state().ownerId, "user_stable1");
});

test("missing or mismatched server ownership cannot migrate or replace an existing Mac registration", async () => {
  for (const authorization of [undefined, { ownerId: "other_user", machineId: "mac_1" }, { ownerId: "user_stable1", machineId: "other_mac" }]) {
    const { mac, calls, state, setOwner } = harness();
    await mac.ensureRegistered(); setOwner("user_stable1");
    mac.machineFetch = async () => ({ ok: true, json: async () => ({ machine_id: "mac_1", authorization }) });
    await assert.rejects(mac.ensureRegistered(), { code: "required_action" });
    assert.equal(calls.length, 1); assert.equal(state().ownerId, "me@example.com"); assert.equal(state().token, "dmc_1");
  }
});


test("removing a Chrome origin settles an outstanding confirmation and cannot restore its task or persistent grant", async t => {
  const { ChromeSites } = require("../src/main/mac-grants"); let settings = { chromeSites: [] }, answer; const sites = new ChromeSites({ read: () => settings, write: patch => { settings = { ...settings, ...patch }; } });
  const f = harness({ chromeSites: sites, confirmWith: () => new Promise(resolve => { answer = resolve; }) }); t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const mount = { id: "chrome-permission", root: "chrome:", label: "Synthetic" }, origin = "https://one.example";
  const checking = f.mac.confirm({ tool: "click", origin }, mount); await Promise.resolve();
  assert.equal(f.mac.pending.size, 1); sites.remove(origin); assert.equal(await checking, false); assert.equal(f.mac.pending.size, 0);
  answer("always"); await Promise.resolve(); assert.equal(sites.has(origin), false); assert.equal(f.mac.grants.has(mount.id), false);
});

test("an opening Chrome tab cannot revive a removed origin with a held Always answer", { skip: !devicePlugins.browserReaches && devicePlugins.SKIP_WITHOUT }, async t => {
  const { ChromeSites } = require("../src/main/mac-grants"); let settings = { chromeSites: [] }, answer, entered;
  const waiting = new Promise(resolve => { entered = resolve; }), sites = new ChromeSites({ read: () => settings, write: patch => { settings = { ...settings, ...patch }; } });
  const f = harness({ chromeSites: sites, chrome: { connected: () => true, activeTab: async () => ({ tab: { url: "https://one.example/page", title: "Synthetic" } }) }, confirmWith: () => { entered(); return new Promise(resolve => { answer = resolve; }); } }); t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const opening = f.mac.openChromeTab(); await waiting; sites.remove("https://one.example"); answer("always"); await assert.rejects(opening, /not shared/); assert.equal(sites.has("https://one.example"), false); assert.equal(f.fetches.length, 0);
});

test("a Mac that lost its sign-in retires its old registration when it registers again", async () => {
  const { mac, calls } = harness();
  const first = await mac.ensureRegistered();
  mac.invalidateConnection(true);
  const second = await mac.ensureRegistered();
  const posts = calls.filter((call) => call.method === "POST" && call.path === "/desktop/machines");
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.replaces, undefined);
  assert.equal(posts[1].body.replaces, first.machineId);
  assert.notEqual(second.machineId, first.machineId);
  mac.invalidateConnection(true);
  await mac.ensureRegistered();
  assert.equal(calls.filter((call) => call.path === "/desktop/machines").at(-1).body.replaces, second.machineId);
});

test("session observation is a separate read-only relay and rechecks revocation around capture", async () => {
  const f = harness({ owner: "owner-id" });
  try {
    let allowed = true, captures = 0, revokeDuring = false;
    f.mac.chats = { observeBrowser: async ({ sessionId, workspace, current }) => {
      assert.equal(sessionId, "sess_bound"); assert.equal(workspace, "team"); assert.equal(await current(), true);
      captures++; if (revokeDuring) allowed = false; return { open: true, jpeg: "frame" };
    } };
    const mount = { root: "chats:" };
    const request = { method: "GET", path: "/session-browser/frame" };
    const meta = { authorization: { observationOnly: true, sessionId: "sess_bound", ownerId: "owner-id", workspace: "team" }, requestActive: async () => allowed };
    assert.equal((await f.mac.answer(request, mount, meta)).status, 200);
    assert.equal((await f.mac.answer({ ...request, method: "POST" }, mount, meta)).status, 403);
    assert.equal((await f.mac.answer(request, mount, { ...meta, authorization: { ...meta.authorization, personalOwner: true } })).status, 403);
    revokeDuring = true; assert.equal((await f.mac.answer(request, mount, meta)).status, 403);
    assert.equal((await f.mac.answer(request, mount, meta)).status, 403);
    assert.equal(captures, 2);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

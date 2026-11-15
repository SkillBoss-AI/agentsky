"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

const originalLoad = Module._load;
Module._load = function load(request) {
  if (request === "electron") return { dialog: {}, net: { fetch: async () => { throw new Error("net.fetch must be stubbed"); } } };
  return originalLoad.apply(this, arguments);
};
const { ThisMac } = require("../src/main/this-mac");
const { ENDED } = require("../src/main/screen-shell");
const { computerUse, SKIP_WITHOUT } = require("./support/device-plugins");
const screenTest = (name, ...rest) => test(name, { skip: !computerUse && SKIP_WITHOUT }, ...rest);
Module._load = originalLoad;

const MCP_URL = "https://mac-0123456789abcdef0123456789abcdef.agentsky.dev/mcp";
function image(width, height) {
  return { getSize: () => ({ width, height }), resize: (size) => image(size.width, size.height), toJPEG: () => Buffer.alloc(1000) };
}

function harness({ confirmWith = async () => true, allowed = true, grants = { screen: true, accessibility: true }, serverMounts = () => [], screenApps = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "this-mac-screen-"));
  const fetches = [];
  const bars = [];
  const runs = [];
  let next = 0;
  const setting = { allowed };
  const api = {
    async request(method, pathname, body) {
      if (method === "POST" && pathname === "/desktop/machines") return { machine: { id: "mac_1", name: body.name }, connect_token: "dmc_1" };
      return {};
    },
  };
  const fetchImpl = async (url, init = {}) => {
    fetches.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null });
    if (/\/mounts$/.test(url)) {
      next += 1;
      const body = JSON.parse(init.body);
      return { ok: true, status: 201, json: async () => ({ mount: { id: `dmt_s${next}`, root: body.root, label: body.label, mcp_url: MCP_URL } }) };
    }
    if (/\/mounts\/dmt_/.test(url)) return { ok: true, status: 204, json: async () => ({}) };
    if (/\/me$/.test(url)) return { ok: true, status: 200, json: async () => ({ machine_id: "mac_1", mounts: serverMounts() }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const driver = {
    ownBundleIds: ["dev.agentsky.desktop"],
    permissions: () => grants,
    run: async (operation, args) => {
      if (operation === "frontmost") return { name: "Finder", pid: 7 };
      if (operation === "list_apps") return { running: [{ name: "Notes", bundleId: "com.apple.Notes", pid: 42 }, { name: "Calendar", bundleId: "com.apple.iCal", pid: 43 }], installed: [] };
      return {};
    },
    computerUse: () => ({
      async call(name, args) {
        runs.push([name, args]);
        if (name === "get_app_state") return { content: [{ type: "text", text: "<app_state />" }, { type: "image", data: "cG5n" }], structuredContent: { screenshot: { contentRect: { x: 0, y: 0, width: 800, height: 600 } } } };
        return { content: [{ type: "text", text: `did ${name}` }] };
      },
      close() {},
    }),
    image: () => image(800, 600),
  };
  const mac = new ThisMac({
    api,
    apiBase: "https://api.test/v1",
    appVersion: "0.0.0",
    owner: () => "me@example.com",
    confirmWith,
    stateFile: path.join(dir, "this-mac.json"),
    fetch: fetchImpl,
    openScreenIndicator: ({ label }) => {
      const shell = new EventEmitter();
      Object.assign(shell, { label, states: [], closed: false, show(state) { shell.states.push(state.state); }, close() { shell.closed = true; } });
      bars.push(shell);
      return shell;
    },
    screenDriver: driver,
    createScreenReach: computerUse?.createReach,
    screenAllowed: () => setting.allowed,
    screenApps,
  });
  mac.link.connect = () => {};
  return { mac, fetches, bars, runs, setting };
}

const rpc = (body) => ({ method: "POST", path: "/mcp", headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }) });
const live = { deadlineAt: Date.now() + 180_000, requestActive: async () => true };
const call = async (mac, mount, name, args = {}, meta = live) => JSON.parse((await mac.answer(rpc({ method: "tools/call", params: { name, arguments: args } }), mount, meta)).body).result;
const settle = () => new Promise((resolve) => setImmediate(resolve));

screenTest("with the setting off a screen reach is refused and nothing reaches the platform", async () => {
  const { mac, fetches, bars } = harness({ allowed: false });
  assert.equal(mac.status().screenAllowed, false);
  await assert.rejects(mac.openScreen(), (error) => error.code === "screen_off" && /Computer use plugin/.test(error.message));
  assert.equal(fetches.length, 0);
  assert.equal(bars.length, 0);
});

screenTest("without Screen Recording or Accessibility the reach is refused, naming what to turn on", async () => {
  const { mac, fetches } = harness({ grants: { screen: true, accessibility: false } });
  await assert.rejects(mac.openScreen(), (error) => error.code === "screen_permissions" && /Accessibility/.test(error.message) && !/Screen Recording/.test(error.message));
  const both = harness({ grants: {} });
  await assert.rejects(both.mac.openScreen(), (error) => /Screen Recording and Accessibility/.test(error.message));
  assert.equal(fetches.length, 0);
});

screenTest("a screen reach is a mount with the screen root, shows a bar only once the agent uses it, and is listed apart from folders and browsers", async () => {
  const { mac, fetches, bars } = harness();
  const mount = await mac.openScreen();
  assert.deepEqual(mount, { id: "dmt_s1", root: "screen:", label: "Screen", mcpUrl: MCP_URL });
  assert.deepEqual(fetches.find((entry) => entry.method === "POST" && /\/mounts$/.test(entry.url)).body, { root: "screen:", label: "Screen" });
  assert.equal(bars.length, 0, "a lent screen nobody uses shows nothing");
  await call(mac, { id: mount.id, root: "screen:", label: "Screen" }, "list_apps");
  assert.deepEqual(bars[0].states, ["live"]);
  assert.ok(mac.assignScreen(mount.id, "pg_1"));
  const status = mac.status();
  assert.deepEqual(status.mounts, []);
  assert.deepEqual(status.browsers, []);
  assert.deepEqual(status.screens, [{ id: "dmt_s1", label: "Screen", chatId: "pg_1", state: "live", screenshots: 0, actions: 0, approvals: 0, denials: 0, apps: [], active: true }]);
  assert.equal(status.screenAllowed, true);
});

screenTest("over the relay an app allowed in an earlier task is used without a question, so the window never comes forward", async () => {
  const { ScreenApps } = require("../src/main/mac-grants");
  let stored = { screenApps: [{ bundleId: "com.apple.Notes", name: "Notes" }] };
  const screenApps = new ScreenApps({ read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } });
  const asked = [];
  const { mac, runs } = harness({ screenApps, confirmWith: async (details) => { asked.push(details); return true; } });
  const opened = await mac.openScreen();
  const mount = { id: opened.id, root: "screen:", label: "Screen" };
  await call(mac, mount, "get_app_state", { app: "Notes" });
  assert.equal(asked.length, 0);
  assert.equal(mac.list().length, 0, "no question was ever pending");
  assert.deepEqual(runs.map(([name]) => name), ["get_app_state"]);
  await call(mac, mount, "type_text", { app: "Calendar", text: "hi" });
  assert.equal(asked.length, 1, "an app not remembered still asks");
  assert.deepEqual(screenApps.list().map((entry) => entry.bundleId), ["com.apple.Notes"]);
});

screenTest("over the relay: listing apps needs no yes, each app asks once, and Allow lasts for the task", async () => {
  const asked = [];
  const { mac, runs } = harness({ confirmWith: async (details) => { asked.push(details); return true; } });
  const opened = await mac.openScreen();
  const mount = { id: opened.id, root: "screen:", label: "Screen" };
  const listed = JSON.parse((await mac.answer(rpc({ method: "tools/list" }), mount, {})).body);
  assert.ok(listed.result.tools.some((tool) => tool.name === "get_app_state"));
  const apps = await call(mac, mount, "list_apps");
  assert.equal(JSON.parse(apps.content[0].text).running.length, 2);
  assert.equal(asked.length, 0);
  const state = await call(mac, mount, "get_app_state", { app: "Notes" });
  assert.equal(state.content[1].type, "image");
  await call(mac, mount, "click", { app: "Notes", element_index: 3 });
  await call(mac, mount, "type_text", { app: "Calendar", text: "hello" });
  assert.equal(asked.length, 2);
  assert.equal(asked[0].root, "screen:");
  assert.equal(asked[0].tool, "use_app");
  assert.deepEqual(asked[0].args, { app: "Notes", bundleId: "com.apple.Notes" });
  assert.deepEqual(runs, [
    ["get_app_state", { app: "com.apple.Notes" }],
    ["click", { app: "com.apple.Notes", element_index: 3 }],
    ["type_text", { app: "com.apple.iCal", text: "hello", delivery: "background", strategy: "auto", restore_focus: true }],
  ]);
  assert.deepEqual(mac.status().screens[0], { id: opened.id, label: "Screen", chatId: null, state: "live", screenshots: 1, actions: 2, approvals: 2, denials: 0, apps: ["Notes", "Calendar"], active: true });
});

screenTest("an allowed app is used only while the relay call is active, and a denied one never is", async () => {
  const { mac, runs } = harness({ confirmWith: async () => true });
  const opened = await mac.openScreen();
  const mount = { id: opened.id, root: "screen:", label: "Screen" };
  const stale = await call(mac, mount, "click", { app: "Notes", element_index: 1 }, { deadlineAt: Date.now() + 180_000, requestActive: async () => false });
  assert.equal(stale.isError, true);
  const denied = harness({ confirmWith: async () => false });
  const deniedMount = await denied.mac.openScreen();
  const refused = await call(denied.mac, { id: deniedMount.id, root: "screen:", label: "Screen" }, "get_app_state", { app: "Calendar" });
  assert.match(refused.content[0].text, /did not allow Calendar/);
  assert.equal([...runs, ...denied.runs].length, 0);
});

screenTest("Stop on the bar ends the reach, revokes its mount, and later calls are told it ended", async () => {
  const { mac, fetches, bars } = harness();
  const opened = await mac.openScreen();
  await call(mac, { id: opened.id, root: "screen:", label: "Screen" }, "list_apps");
  bars[0].emit("stop");
  await settle();
  assert.ok(fetches.some((entry) => entry.method === "DELETE" && entry.url.endsWith(`/mounts/${opened.id}`)));
  assert.deepEqual(mac.status().screens, []);
  assert.equal(bars[0].closed, true);
  const answer = await call(mac, { id: opened.id, root: "screen:", label: "Screen" }, "list_apps");
  assert.equal(answer.isError, true);
  assert.equal(answer.content[0].text, ENDED);
});

screenTest("turning the setting off makes every call fail as ended; ending them all closes the bars", async () => {
  const { mac, bars, setting } = harness();
  const opened = await mac.openScreen();
  await call(mac, { id: opened.id, root: "screen:", label: "Screen" }, "list_apps");
  setting.allowed = false;
  const answer = await call(mac, { id: opened.id, root: "screen:", label: "Screen" }, "list_apps");
  assert.equal(answer.content[0].text, ENDED);
  await mac.endAllScreens();
  assert.equal(bars[0].closed, true);
  assert.deepEqual(mac.status().screens, []);
});

screenTest("deleting a chat ends its screen reach, signing out ends them all, and an orphan screen mount is revoked", async () => {
  const { mac, fetches } = harness();
  const first = await mac.openScreen();
  const second = await mac.openScreen();
  mac.assignScreen(first.id, "pg_1");
  mac.assignScreen(second.id, "pg_2");
  await mac.endScreensFor("pg_1");
  assert.deepEqual(mac.status().screens.map((entry) => entry.id), [second.id]);
  mac.invalidateConnection(true);
  assert.deepEqual(mac.status().screens, []);

  await mac.ensureRegistered();
  fetches.length = 0;
  mac.link.emit("mounts", new Map([["dmt_old", { id: "dmt_old", root: "screen:", label: "Screen" }], ["dmt_f1", { id: "dmt_f1", root: "/Users/me/site", label: "site" }]]));
  await settle();
  assert.deepEqual(fetches.filter((entry) => entry.method === "DELETE").map((entry) => entry.url), ["https://api.test/v1/desktop/mounts/dmt_old"]);
});

screenTest("every app can be allowed for the task from the confirmation, but the folder flow stays yes or no", async () => {
  const { mac } = harness({ confirmWith: async () => "task" });
  const answer = await mac.confirm({ tool: "use_app", args: { app: "Notes" }, preview: "Use Notes" }, { id: "dmt_x", root: "screen:", label: "Screen" });
  assert.equal(answer, "task");
  const folder = harness({ confirmWith: async () => "yes please" });
  assert.equal(await folder.mac.confirm({ tool: "write_file", args: {}, preview: "" }, { id: "dmt_f", root: "/Users/me", label: "me" }), true);
});

screenTest("without a bar factory or driver the screen reach is refused plainly", async () => {
  const mac = new ThisMac({ api: {}, apiBase: "https://api.test/v1", appVersion: "0", owner: () => "me", confirmWith: async () => false, stateFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tm-")), "s.json"), fetch: async () => ({}), screenAllowed: () => true });
  await assert.rejects(mac.openScreen(), /not available/);
});

screenTest("the screen accepts verified owner/member workspaces including teammates and invitations, and refuses unavailable membership", async () => {
  const answers = {
    "/universes/solo/members": { role: "owner", members: [{ id: "me" }], invites: [] },
    "/universes/invited/members": { role: "owner", members: [{ id: "me" }], invites: [{ email: "a@example.com" }] },
    "/universes/team/members": { role: "member", members: [{ id: "me" }, { id: "you" }] },
  };
  const asked = [];
  const api = {
    async request(method, pathname) {
      asked.push(pathname);
      if (pathname === "/universes/down/members") throw new Error("unreachable");
      return answers[pathname];
    },
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "this-mac-sole-"));
  const mac = new ThisMac({ api, apiBase: "https://api.test/v1", appVersion: "0.0.0", owner: () => "me@example.com", confirmWith: async () => true, stateFile: path.join(dir, "this-mac.json") });
  assert.equal(await mac.canAccessWorkspace(undefined), true);
  assert.equal(await mac.canAccessWorkspace("solo"), true);
  assert.equal(await mac.canAccessWorkspace("invited"), true);
  assert.equal(await mac.canAccessWorkspace("team"), true);
  assert.equal(await mac.canAccessWorkspace("down"), false, "an unavailable membership check does not authorize access");
  assert.equal(await mac.canAccessWorkspace("team"), true);
  assert.deepEqual(asked, ["/universes/solo/members", "/universes/invited/members", "/universes/team/members", "/universes/down/members"], "an answer is reused for a minute");
});

screenTest("an authenticated account-owner reach uses apps without repeated approval and stops on revoke", async () => {
  const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
  let stored = {};
  const authorization = { ownerId: "u1", machineId: "mac_1", machineWorkspaceId: "u1", workspaceId: "other", workspace: "other", personalOwner: true };
  const policy = new MacAutomationPolicy({ settings: { read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } }, identity: () => ({ ownerId: "u1", machineId: "mac_1", workspaceId: "u1", epoch: 1 }) });
  let prompts = 0;
  const { mac, runs } = harness({ confirmWith: async () => { prompts++; return false; } });
  mac.owner = () => "u1";
  mac.automationPolicy = policy;
  const opened = await mac.openScreen({ permit: policy.capture({ kind: "screen", authorization }) });
  const mount = { id: opened.id, root: "screen:", label: "Screen" };
  assert.equal((await call(mac, mount, "get_app_state", { app: "Notes" }, { ...live, authorization })).isError, undefined);
  assert.equal((await call(mac, mount, "type_text", { app: "Calendar", text: "Synthetic owner test" }, { ...live, authorization })).isError, undefined);
  assert.equal(prompts, 0);
  assert.equal(runs.length, 2);
  policy.revoke({ expectedRevision: 0 });
  assert.equal((await call(mac, mount, "get_app_state", { app: "Notes" }, { ...live, authorization })).isError, true);
  assert.equal(runs.length, 2);
  await mac.endScreen(opened.id);
});

screenTest("a new chat carries this Mac only where the person is alone", async () => {
  const answers = {
    "/universes/solo/members": { members: [{}], invites: [] },
    "/universes/invited/members": { members: [{}], invites: [{}] },
    "/universes/team/members": { members: [{}, {}] },
  };
  const api = { async request(_method, pathname) { if (!answers[pathname]) throw new Error("unreachable"); return answers[pathname]; } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "this-mac-alone-"));
  const mac = new ThisMac({ api, apiBase: "https://api.test/v1", appVersion: "0.0.0", owner: () => "me@example.com", confirmWith: async () => true, stateFile: path.join(dir, "this-mac.json") });
  assert.equal(await mac.aloneIn(""), true);
  assert.equal(await mac.aloneIn("solo"), true);
  assert.equal(await mac.aloneIn("invited"), false);
  assert.equal(await mac.aloneIn("team"), false);
  assert.equal(await mac.aloneIn("down"), false);
});


test("an agent reads a reach's whole answer as content: the structured part becomes one more line, so the tree is never hidden", () => {
  const { forAgent } = require("../src/main/local-tools/screen-tools");
  const answer = { content: [{ type: "text", text: "<app_state>[3] button 1</app_state>" }, { type: "image", data: "cG5n", mimeType: "image/jpeg" }], structuredContent: { windowBinding: { status: "bound" } } };
  const read = forAgent(answer);
  assert.equal(read.structuredContent, undefined);
  assert.deepEqual(read.content.map((item) => item.type), ["text", "image", "text"]);
  assert.equal(read.content[0].text, "<app_state>[3] button 1</app_state>");
  assert.deepEqual(JSON.parse(read.content[2].text), { windowBinding: { status: "bound" } });
  const plain = { content: [{ type: "text", text: "ok" }] };
  assert.equal(forAgent(plain), plain);
});

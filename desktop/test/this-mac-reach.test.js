"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

const dialogs = [];
let picked = null;
const originalLoad = Module._load;
Module._load = function load(request) {
  if (request === "electron") return {
    dialog: { showOpenDialog: async (_parent, options) => { dialogs.push(options); return picked ? { canceled: false, filePaths: [picked] } : { canceled: true, filePaths: [] }; } },
    net: { fetch: async () => { throw new Error("net.fetch must be stubbed"); } },
  };
  return originalLoad.apply(this, arguments);
};
const { ThisMac } = require("../src/main/this-mac");
const { computerUse, browserReaches, SKIP_WITHOUT } = require("./support/device-plugins");
const screenTest = (name, ...rest) => test(name, { skip: !(computerUse && browserReaches) && SKIP_WITHOUT }, ...rest);
Module._load = originalLoad;
const { MachineLink } = require("../src/main/machine-link");
const { createConfirmMacChange } = require("../src/main/mac-grants");

function harness({ confirmWith = async () => true, allowed = true, grants = { screen: true, accessibility: true }, browser = true, screen = true, mountStatus = 201, automationPolicy = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "this-mac-reach-"));
  const fetches = [];
  const windows = [];
  const bars = [];
  const asked = [];
  let next = 0;
  const api = {
    async request(method, pathname, body) {
      if (method === "POST" && pathname === "/desktop/machines") return { machine: { id: "mac_1", name: body.name }, connect_token: "dmc_1" };
      return {};
    },
  };
  const fetchImpl = async (url, init = {}) => {
    fetches.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null });
    if (/\/mounts$/.test(url)) {
      if (mountStatus !== 201) return { ok: false, status: mountStatus, json: async () => ({}) };
      next += 1;
      const body = JSON.parse(init.body);
      return { ok: true, status: 201, json: async () => ({ mount: { id: `dmt_r${next}`, root: body.root, label: body.label, mcp_url: null } }) };
    }
    if (/\/reach-requests\/drr_[^/]+\/response$/.test(url)) return { ok: true, status: 204, json: async () => ({}) };
    if (/\/mounts\/dmt_/.test(url)) return { ok: true, status: 204, json: async () => ({}) };
    if (/\/me$/.test(url)) return { ok: true, status: 200, json: async () => ({ machine_id: "mac_1", mounts: [] }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const mac = new ThisMac({
    api,
    automationPolicy,
    apiBase: "https://api.test/v1",
    appVersion: "0.0.0",
    owner: () => "me@example.com",
    confirmWith: async (details) => { asked.push(details); return confirmWith(details); },
    stateFile: path.join(dir, "this-mac.json"),
    fetch: fetchImpl,
    presentWindow: () => null,
    openBrowserWindow: browser ? ({ label, reachFor }) => {
      const shell = new EventEmitter();
      const contents = new EventEmitter();
      contents.id = 90 + windows.length;
      contents.debugger = Object.assign(new EventEmitter(), { isAttached: () => false, attach() {}, detach() {}, sendCommand: async () => ({}) });
      Object.assign(contents, { getURL: () => "about:blank", getTitle: () => "", isLoading: () => false, setWindowOpenHandler() {}, loadURL: async () => {} });
      Object.assign(shell, { label, reachFor, page: contents, setBar() {}, show() {}, close() { shell.emit("closed"); } });
      windows.push(shell);
      return shell;
    } : null,
    openScreenIndicator: screen ? ({ label }) => {
      const shell = new EventEmitter();
      Object.assign(shell, { label, show() {}, close() {} });
      bars.push(shell);
      return shell;
    } : null,
    screenDriver: screen ? { ownBundleIds: [], permissions: () => grants, run: async () => ({}), computerUse: () => ({ async call() { return { content: [] }; }, close() {} }), image: () => null } : null,
    createScreenReach: screen ? computerUse?.createReach ?? null : null,
    browserReaches: browser ? browserReaches : null,
    screenAllowed: () => allowed,
  });
  mac.link.connect = () => {};
  const mountPosts = () => fetches.filter((call) => call.method === "POST" && /\/machines\/mac_1\/mounts$/.test(call.url));
  const responses = () => fetches.filter((call) => /\/reach-requests\/.+\/response$/.test(call.url));
  return { mac, fetches, windows, bars, asked, mountPosts, responses };
}

screenTest("each poll tells the relay what this Mac can lend now, including why the screen is not lendable", async () => {
  assert.deepEqual(await harness().mac.reachReport(), { kinds: ["folder", "browser", "screen"], screen: "ready" });
  assert.deepEqual(await harness({ allowed: false }).mac.reachReport(), { kinds: ["folder", "browser"], screen: "off" });
  assert.deepEqual(await harness({ grants: { screen: true, accessibility: false } }).mac.reachReport(), { kinds: ["folder", "browser"], screen: "needs_permission" });
  assert.deepEqual(await harness({ browser: false, screen: false }).mac.reachReport(), { kinds: ["folder"], screen: "unavailable" });
});

screenTest("a browser reach request asks the person with the agent's reason quoted, and Allow opens the window under that request", async () => {
  const { mac, asked, windows, mountPosts, responses } = harness();
  await mac.ensureRegistered();
  await mac.answerReach({ id: "drr_b1", kind: "browser", reason: "Check my order status on shop.example" });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].reach, "browser");
  assert.equal(asked[0].reason, "Check my order status on shop.example");
  assert.equal(windows.length, 1);
  assert.deepEqual(mountPosts().map((call) => call.body), [{ root: "browser:", label: "Browser", reach_request_id: "drr_b1" }]);
  assert.deepEqual(responses(), []);
  assert.deepEqual(mac.status().browsers.map((entry) => entry.id), ["dmt_r1"]);
});

screenTest("Deny answers the request as denied and lends nothing", async () => {
  const { mac, windows, mountPosts, responses } = harness({ confirmWith: async () => false });
  await mac.ensureRegistered();
  await mac.answerReach({ id: "drr_b2", kind: "browser", reason: "Look at my bank" });
  assert.equal(windows.length, 0);
  assert.equal(mountPosts().length, 0);
  assert.deepEqual(responses().map((call) => [call.url, call.body.outcome]), [["https://api.test/v1/desktop/reach-requests/drr_b2/response", "denied"]]);
});

screenTest("a screen request is answered without a question when the screen is off or macOS has not granted it, and Allow lends it", async () => {
  const off = harness({ allowed: false });
  await off.mac.ensureRegistered();
  await off.mac.answerReach({ id: "drr_s1", kind: "screen", reason: "Use Numbers" });
  assert.equal(off.asked.length, 0);
  assert.equal(off.responses()[0].body.outcome, "screen_reach_off");

  const ungranted = harness({ grants: { screen: false, accessibility: true } });
  await ungranted.mac.ensureRegistered();
  await ungranted.mac.answerReach({ id: "drr_s2", kind: "screen", reason: "Use Numbers" });
  assert.equal(ungranted.asked.length, 0);
  assert.equal(ungranted.responses()[0].body.outcome, "screen_permissions_missing");

  const ready = harness();
  await ready.mac.ensureRegistered();
  await ready.mac.answerReach({ id: "drr_s3", kind: "screen", reason: "Use Numbers" });
  assert.equal(ready.asked[0].reach, "screen");
  assert.deepEqual(ready.mountPosts().map((call) => call.body), [{ root: "screen:", label: "Screen", reach_request_id: "drr_s3" }]);
  assert.equal(ready.bars.length, 0, "the bar waits for the agent's first use");
  assert.deepEqual(ready.responses(), []);
});

screenTest("a folder request opens the picker with the agent's reason; the person's pick becomes the mount and Cancel is a refusal", async () => {
  const { mac, mountPosts, responses } = harness();
  await mac.ensureRegistered();
  picked = fs.mkdtempSync(path.join(os.tmpdir(), "reach-folder-"));
  dialogs.length = 0;
  await mac.answerReach({ id: "drr_f1", kind: "folder", reason: "Fix the failing build" });
  assert.match(dialogs[0].message, /A cloud agent asks for a folder on this Mac\. It says: “Fix the failing build”/);
  assert.equal(dialogs[0].buttonLabel, "Hand over");
  assert.deepEqual(mountPosts()[0].body, { root: picked, label: path.basename(picked), reach_request_id: "drr_f1" });
  assert.deepEqual(mac.status().mounts.map((mount) => mount.root), [picked]);
  assert.deepEqual(responses(), []);

  picked = null;
  await mac.answerReach({ id: "drr_f2", kind: "folder", reason: "Again" });
  assert.equal(responses()[0].body.outcome, "denied");
  assert.equal(mountPosts().length, 1);
});

screenTest("an Allow that comes after the request closed (410) lends nothing and answers nothing", async () => {
  const { mac, windows, responses } = harness({ mountStatus: 410 });
  await mac.ensureRegistered();
  await mac.answerReach({ id: "drr_b9", kind: "browser", reason: "Late" });
  assert.equal(windows.length, 0);
  assert.deepEqual(responses(), []);
});

test("the link sends what the Mac can lend with each poll and hands reach requests to the Mac", async () => {
  const polls = [];
  const handed = [];
  const originalFetch = globalThis.fetch;
  let link;
  let pollCount = 0;
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/me")) return { ok: true, status: 200, json: async () => ({ machine_id: "mac_1", mounts: [] }) };
    if (url.includes("/requests?")) {
      polls.push(url);
      pollCount += 1;
      if (pollCount === 1) return { ok: true, status: 200, json: async () => ({ requests: [], mounts: [], reach_requests: [{ id: "drr_l1", kind: "browser", reason: "Book a table", deadline_at: new Date(Date.now() + 60_000).toISOString() }] }) };
      return new Promise((_, reject) => options.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const received = new Promise((resolve) => {
      link = new MachineLink({
        handle: async () => ({ status: 200, headers: {}, body: "" }),
        reach: async () => ({ kinds: ["folder", "browser"], screen: "off" }),
        handleReach: (request) => { handed.push(request); resolve(); },
      });
    });
    link.connect({ baseUrl: "https://relay.test", token: "dmc_test", app: { version: "1.0", os: "macOS 15" } });
    await received;
    assert.equal(polls[0], "https://relay.test/requests?wait=25&reach=folder%2Cbrowser&screen=off");
    assert.deepEqual(handed.map((request) => [request.id, request.kind, request.reason]), [["drr_l1", "browser", "Book a table"]]);
  } finally {
    link?.disconnect();
    globalThis.fetch = originalFetch;
  }
});

test("a link without a reach handler polls exactly as before", async () => {
  const link = new MachineLink({ handle: async () => ({}) });
  assert.equal(await link._pollQuery(), "wait=25");
});

screenTest("the reach question quotes the agent, defaults to Deny, and answers true only for Allow", async () => {
  for (const [response, answer] of [[0, false], [1, true]]) {
    const asked = [];
    const confirm = createConfirmMacChange({
      window: () => ({ isDestroyed: () => false, isFocused: () => true }),
      showWindow: () => {},
      showMessageBox: async (_win, options) => { asked.push(options); return { response }; },
      screenRoot: "screen:",
      browserRoot: "browser:",
    });
    assert.equal(await confirm({ reach: "screen", reason: "Fill in the invoice in Numbers", root: "screen:" }), answer);
    assert.equal(asked[0].message, "Let a cloud agent use this Mac's screen?");
    assert.match(asked[0].detail, /^The agent says: “Fill in the invoice in Numbers”/);
    assert.deepEqual(asked[0].buttons, ["Deny", "Allow"]);
    assert.equal(asked[0].defaultId, 0);
  }
  const asked = [];
  const confirm = createConfirmMacChange({ window: () => ({ isDestroyed: () => false, isFocused: () => true }), showWindow: () => {}, showMessageBox: async (_w, options) => { asked.push(options); return { response: 1 }; }, screenRoot: "screen:", browserRoot: "browser:" });
  assert.equal(await confirm({ reach: "browser", reason: "Check a delivery", root: "browser:" }), true);
  assert.equal(asked[0].message, "Let a cloud agent use a browser window on this Mac?");
});

screenTest("preauthorized reach reuses the actual host, browser, screen and folder owners without human prompts", async (t) => {
  const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
  const { SettingsStore } = require("../src/main/settings-store");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reach-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const authorization = { ownerId: "u1", machineId: "mac_1", machineWorkspaceId: "uni1", workspaceId: "uni1", workspace: "team" };
  const policy = new MacAutomationPolicy({ settings: new SettingsStore(path.join(dir, "settings.json")), identity: () => ({ ...authorization, epoch: 1 }) });
  policy.configure({ enabled: true, workspaces: ["team"], reachKinds: ["folder", "host", "browser", "screen"], hostTools: ["list_local_chats"], folderRoots: [dir] }, { expectedRevision: 0 });
  const { mac, asked, windows, bars, mountPosts, responses } = harness({ automationPolicy: policy });
  mac.host = {};
  for (const kind of ["host", "browser", "screen", "folder"]) await mac.answerReach({ id: `drr_auto${kind}`, kind }, authorization);
  assert.equal(asked.length, 0);
  assert.equal(windows.length, 1);
  assert.equal(bars.length, 0);
  assert.equal(mountPosts().length, 4);
  assert.equal(mac.hosts.size, 1);
  assert.equal(mac.screens.size, 1);
  assert.equal(responses().length, 0);
  policy.revoke({ expectedRevision: policy.read().revision });
  assert.equal(mac.hosts.size, 0);
  assert.equal(mac.browsers.size, 0);
  assert.equal(mac.screens.size, 0);
  assert.equal(mac.rootDescriptors.size, 0);
});

screenTest("a reach with no standing authorization asks on the Mac, and only the person's yes lends it", async (t) => {
  const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
  const { SettingsStore } = require("../src/main/settings-store");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reach-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const authorization = { ownerId: "u1", machineId: "mac_1", machineWorkspaceId: "uni1", workspaceId: "uni1", workspace: "team" };
  const policy = new MacAutomationPolicy({ settings: new SettingsStore(path.join(dir, "settings.json")), identity: () => ({ ...authorization, epoch: 1 }) });
  policy.configure({ enabled: true, workspaces: ["team"], reachKinds: ["screen"] }, { expectedRevision: 0 });
  let answer = false;
  const { mac, asked, windows, mountPosts, responses } = harness({ confirmWith: async () => answer });
  mac.automationPolicy = policy;
  await mac.ensureRegistered();
  await mac.answerReach({ id: "drr_no", kind: "browser", reason: "open a page" }, authorization);
  assert.equal(asked.length, 1);
  assert.equal(responses().at(-1).body.outcome, "denied");
  assert.equal(mountPosts().length, 0);
  answer = true;
  await mac.answerReach({ id: "drr_yes", kind: "browser", reason: "open a page" }, authorization);
  assert.equal(asked.length, 2);
  assert.equal(windows.length, 1);
  assert.equal(mountPosts().length, 1);
  assert.equal(mac.automationMounts.size, 0, "what the person allowed is a manual reach, not a standing one");
});

screenTest("reach refuses a missing OS permission without asking or creating a mount", async (t) => {
  const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
  const { SettingsStore } = require("../src/main/settings-store");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reach-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const authorization = { ownerId: "u1", machineId: "mac_1", machineWorkspaceId: "uni1", workspaceId: "uni1", workspace: "team" };
  const policy = new MacAutomationPolicy({ settings: new SettingsStore(path.join(dir, "settings.json")), identity: () => ({ ...authorization, epoch: 1 }) });
  policy.configure({ enabled: true, workspaces: ["team"], reachKinds: ["screen"] }, { expectedRevision: 0 });
  const { mac, asked, mountPosts, responses } = harness({ grants: { screen: false, accessibility: true } });
  mac.automationPolicy = policy;
  await mac.ensureRegistered();
  await mac.answerReach({ id: "drr_os", kind: "screen" }, authorization);
  assert.equal(asked.length, 0); assert.equal(mountPosts().length, 0);
  assert.match(responses().at(-1).body.detail, /Screen Recording/);
});

screenTest("revocation during platform mount creation removes the remote mount without adopting it", async () => {
  const { mac, fetches } = harness();
  mac.host = {};
  let current = true;
  const permit = { current: () => current };
  const fetch = mac.machineFetch.bind(mac);
  mac.machineFetch = async (...args) => {
    const response = await fetch(...args);
    if (args[2]?.method === "POST" && args[1].endsWith("/mounts")) current = false;
    return response;
  };
  await assert.rejects(mac.openHost({ permit }));
  assert.equal(mac.hosts.size, 0);
  assert.equal(fetches.filter((call) => call.method === "DELETE" && /\/mounts\/dmt_/.test(call.url)).length, 1);
});

test("a message from another device that this Mac started after its sender stopped waiting is taken back", async () => {
  const { callTool } = require("../src/main/local-tools/chat-tools");
  const { handleMcpRequest } = require("../src/main/local-tools/mcp-server");
  const tookBack = [];
  const chatsFor = (answer) => ({ continueChat: async () => answer, takeBack: (sent) => tookBack.push(sent) });
  const call = { session_id: "sess_1", text: "go on", request_id: "req_1" };

  const started = await callTool("continue_chat", call, { chats: chatsFor({ accepted: true, chat_id: "c1" }) });
  assert.equal(typeof started.whenRefused, "function");
  for (const answer of [{ accepted: true, duplicate: true }, { accepted: false, reason: "running" }]) {
    assert.equal((await callTool("continue_chat", call, { chats: chatsFor(answer) })).whenRefused, undefined);
  }

  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "continue_chat", arguments: call } });
  const response = await handleMcpRequest({ method: "POST", path: "/mcp", body }, { tools: require("../src/main/local-tools/chat-tools"), chats: chatsFor({ accepted: true, chat_id: "c1" }) });
  assert.deepEqual(JSON.parse(JSON.parse(response.body).result.content[0].text), { accepted: true, chat_id: "c1" });

  const originalFetch = globalThis.fetch;
  const answers = [404, 200];
  globalThis.fetch = async (url) => {
    if (url.endsWith("/response")) { const status = answers.shift(); return { ok: status === 200, status }; }
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const link = new MachineLink({ handle: async () => response });
    link._connectParams = { baseUrl: "https://relay.test", app: { version: "1.0", os: "macOS 15" } };
    link.mounts.set("dmt_1", { id: "dmt_1", root: "chats:" });
    const batch = () => link.handleBatch({ requests: [{ id: "req_row", mount_id: "dmt_1", method: "POST", path: "/mcp", headers: {}, body }] });
    await batch();
    assert.deepEqual(tookBack, [{ sessionId: "sess_1", requestId: "req_1" }]);
    await batch();
    assert.equal(tookBack.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

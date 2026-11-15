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
const { browserReaches, SKIP_WITHOUT } = require("./support/device-plugins");
const { HELPER_MISSING } = require("./support/native-helper");
const pluginTest = (name, ...rest) => {
  const options = rest.length > 1 && typeof rest[0] === "object" ? rest.shift() : {};
  return test(name, { ...options, skip: (!browserReaches && SKIP_WITHOUT) || options.skip || false }, ...rest);
};
const { ChromeSites, createConfirmMacChange } = require("../src/main/mac-grants");
const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
Module._load = originalLoad;

const MCP_URL = "https://mac-0123456789abcdef0123456789abcdef.agentsky.dev/mcp";

function page() {
  const contents = new EventEmitter();
  contents.id = 77;
  contents.debugger = Object.assign(new EventEmitter(), { isAttached: () => false, attach() {}, detach() {}, sendCommand: async () => ({}) });
  Object.assign(contents, { getURL: () => "https://shop.example/", getTitle: () => "Shop", isLoading: () => false, setWindowOpenHandler() {}, loadURL: async () => {} });
  return contents;
}

/** A ChromeBridge whose one profile shows `tab`; `cdp` answers DevTools commands sent to it. */
function fakeChrome(tab, { connected = true, cdp = () => ({}) } = {}) {
  const bridge = new EventEmitter();
  const sent = [];
  const connection = { tabs: new Set() };
  Object.assign(bridge, {
    connected: () => connected,
    activeTab: async () => ({ connection, tab: { ...tab } }),
    async shellFor({ tab: picked }) {
      connection.tabs.add(picked.tabId);
      return browserReaches.createChromeTabShell(bridge, connection, { ...picked });
    },
    async request(_connection, method, params) {
      sent.push({ method, params });
      if (method === "tab") return { ...tab };
      if (method === "cdp") return cdp(params);
      return true;
    },
  });
  return { bridge, sent, tab, connection };
}

function harness({ confirmWith = async () => true, serverMounts = () => [], chrome = null, chromeSites = null, automationPolicy = null, owner = () => "me@example.com" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "this-mac-browser-"));
  const fetches = [];
  const shells = [];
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
      next += 1;
      const body = JSON.parse(init.body);
      return { ok: true, status: 201, json: async () => ({ mount: { id: `dmt_b${next}`, root: body.root, label: body.label, mcp_url: MCP_URL } }) };
    }
    if (/\/mounts\/dmt_/.test(url)) return { ok: true, status: 204, json: async () => ({}) };
    if (/\/me$/.test(url)) return { ok: true, status: 200, json: async () => ({ machine_id: "mac_1", mounts: serverMounts() }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const mac = new ThisMac({
    api,
    apiBase: "https://api.test/v1",
    appVersion: "0.0.0",
    owner,
    confirmWith,
    stateFile: path.join(dir, "this-mac.json"),
    fetch: fetchImpl,
    chrome,
    chromeSites,
    automationPolicy,
    browserReaches,
    openBrowserWindow: ({ label, reachFor }) => {
      const shell = new EventEmitter();
      Object.assign(shell, { label, reachFor, page: page(), setBar() {}, show() { shell.shown = true; }, close() { shell.emit("closed"); } });
      shells.push(shell);
      return shell;
    },
  });
  mac.link.connect = () => {};
  return { mac, fetches, shells, dir };
}

const rpc = (body) => ({ method: "POST", path: "/mcp", headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }) });

pluginTest("a browser reach is a mount with the browser root, listed apart from the live folders", async () => {
  const { mac, fetches, shells } = harness();
  const mount = await mac.openBrowser();
  assert.deepEqual(mount, { id: "dmt_b1", root: "browser:", label: "Browser", mcpUrl: MCP_URL });
  const created = fetches.find((call) => call.method === "POST" && /\/machines\/mac_1\/mounts$/.test(call.url));
  assert.deepEqual(created.body, { root: "browser:", label: "Browser" });
  assert.equal(shells.length, 1);
  assert.equal(mac.reachFor(77)?.id, "dmt_b1");
  assert.ok(mac.assignBrowser("dmt_b1", "pg_1"));
  const status = mac.status();
  assert.deepEqual(status.mounts, []);
  assert.deepEqual(status.browsers, [{ id: "dmt_b1", kind: "window", label: "Browser", chatId: "pg_1", state: "live", url: "https://shop.example/", title: "Shop" }]);
  mac.showBrowser("dmt_b1");
  assert.equal(shells[0].shown, true);
});

pluginTest("the relay's calls on a browser mount reach the browser tools, and a refused new origin comes back as a refusal", async () => {
  const asked = [];
  const { mac } = harness({ confirmWith: async (details) => { asked.push(details); return false; } });
  const mount = await mac.openBrowser();
  const linked = { id: mount.id, root: "browser:", label: "Browser" };
  const listed = JSON.parse((await mac.answer(rpc({ method: "tools/list" }), linked, {})).body);
  assert.ok(listed.result.tools.some((tool) => tool.name === "navigate"));
  const refused = JSON.parse((await mac.answer(rpc({ method: "tools/call", params: { name: "navigate", arguments: { url: "https://bank.example/" } } }), linked, { deadlineAt: Date.now() + 180_000, requestActive: async () => true })).body);
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /did not allow opening https:\/\/bank\.example/);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].root, "browser:");
  assert.equal(asked[0].origin, "https://bank.example");
});

pluginTest("an allowed navigation still runs only while the relay call is active", async () => {
  const { mac } = harness({ confirmWith: async () => true });
  const mount = await mac.openBrowser();
  const linked = { id: mount.id, root: "browser:", label: "Browser" };
  const stale = JSON.parse((await mac.answer(rpc({ method: "tools/call", params: { name: "navigate", arguments: { url: "https://bank.example/" } } }), linked, { deadlineAt: Date.now() + 180_000, requestActive: async () => false })).body);
  assert.equal(stale.result.isError, true);
});

pluginTest("Stop in the window ends the reach, revokes its mount, and later calls are told it ended", async () => {
  const { mac, fetches, shells } = harness();
  const mount = await mac.openBrowser();
  shells[0].emit("bar", "stop");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(fetches.some((call) => call.method === "DELETE" && call.url.endsWith(`/mounts/${mount.id}`)));
  assert.deepEqual(mac.status().browsers, []);
  const answer = JSON.parse((await mac.answer(rpc({ method: "tools/call", params: { name: "read_page", arguments: {} } }), { id: mount.id, root: "browser:", label: "Browser" }, {})).body);
  assert.equal(answer.result.isError, true);
  assert.match(answer.result.content[0].text, /ended this browser reach/);
});

pluginTest("deleting a chat ends the reach opened for it, and signing out ends them all", async () => {
  const { mac, fetches } = harness();
  const first = await mac.openBrowser();
  const second = await mac.openBrowser();
  mac.assignBrowser(first.id, "pg_1");
  mac.assignBrowser(second.id, "pg_2");
  await mac.endBrowsersFor("pg_1");
  assert.deepEqual(mac.status().browsers.map((entry) => entry.id), [second.id]);
  assert.ok(fetches.some((call) => call.method === "DELETE" && call.url.endsWith(`/mounts/${first.id}`)));
  mac.invalidateConnection(true);
  assert.deepEqual(mac.status().browsers, []);
});

pluginTest("a browser mount the platform still lists but no window holds (after a relaunch) is revoked; one revoked elsewhere closes the reach", async () => {
  let listed = [];
  const { mac, fetches } = harness({ serverMounts: () => listed });
  await mac.ensureRegistered();
  mac.link.emit("mounts", new Map([["dmt_old", { id: "dmt_old", root: "browser:", label: "Browser" }], ["dmt_f1", { id: "dmt_f1", root: "/Users/me/site", label: "site" }]]));
  await new Promise((resolve) => setImmediate(resolve));
  const deletes = fetches.filter((call) => call.method === "DELETE").map((call) => call.url);
  assert.deepEqual(deletes, ["https://api.test/v1/desktop/mounts/dmt_old"], "a folder mount is never touched");

  const mount = await mac.openBrowser();
  listed = [{ id: mount.id, root: "browser:", label: "Browser" }];
  mac.link.emit("mounts", new Map());
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(mac.status().browsers.length, 1, "a poll that predates the mount does not end it");
  listed = [];
  mac.link.emit("mounts", new Map());
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(mac.status().browsers, []);
});

pluginTest("without a window factory the reach is refused plainly", async () => {
  const mac = new ThisMac({ api: {}, apiBase: "https://api.test/v1", appVersion: "0", owner: () => "me", confirmWith: async () => false, stateFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tm-")), "s.json"), fetch: async () => ({}) });
  await assert.rejects(mac.openBrowser(), /not available/);
});

pluginTest("Use this Chrome tab asks for the tab's site, lends it as a browser mount, and keeps its pages away from the global login collector", async () => {
  const asked = [];
  let stored = {};
  const chromeSites = new ChromeSites({ read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } });
  const chrome = fakeChrome({ tabId: 9, url: "http://localhost:4173/form", title: "Test form", status: "complete" }, {
    cdp: ({ method }) => method === "Runtime.evaluate" ? { result: { value: "Hello" } } : {},
  });
  const { mac, fetches } = harness({ chrome: chrome.bridge, chromeSites, confirmWith: async (details) => { asked.push(details); return details.root === "chrome:" ? "always" : true; } });
  await mac.openBrowser();
  const mount = await mac.openChromeTab();
  assert.deepEqual(mount, { id: "dmt_b2", root: "browser:", label: "Chrome tab", mcpUrl: MCP_URL });
  assert.deepEqual(fetches.filter((call) => call.method === "POST" && /\/mounts$/.test(call.url)).map((call) => call.body), [{ root: "browser:", label: "Browser" }, { root: "browser:", label: "Chrome tab" }]);
  assert.deepEqual(asked.map(({ root, origin, tool }) => ({ root, origin, tool })), [{ root: "chrome:", origin: "http://localhost:4173", tool: "use_tab" }]);
  assert.deepEqual(chromeSites.list(), ["http://localhost:4173"]);
  assert.deepEqual(mac.browserPages().map((contents) => contents.id), [77], "the Chrome tab is not read by the global collector");
  assert.equal(mac.browserTabUrls("any-chat").includes("http://localhost:4173/form"), false, "a lent Chrome tab is not copied as an unrelated chat page");
  assert.deepEqual(mac.status().browsers.map(({ id, kind, title }) => ({ id, kind, title })), [{ id: "dmt_b1", kind: "window", title: "Shop" }, { id: "dmt_b2", kind: "chrome", title: "Test form" }]);

  const linked = { id: mount.id, root: "browser:", label: "Chrome tab" };
  const read = JSON.parse((await mac.answer(rpc({ method: "tools/call", params: { name: "read_page", arguments: {} } }), linked, { deadlineAt: Date.now() + 180_000, requestActive: async () => true })).body);
  assert.equal(JSON.parse(read.result.content[0].text).text, "Hello");

  chrome.tab.url = "https://bank.example/";
  const moved = JSON.parse((await mac.answer(rpc({ method: "tools/call", params: { name: "read_page", arguments: {} } }), linked, { deadlineAt: Date.now() + 180_000, requestActive: async () => true })).body);
  assert.equal(moved.result.isError, undefined);
  assert.deepEqual(asked.at(-1).root, "chrome:");
  assert.deepEqual(asked.at(-1).origin, "https://bank.example");
  assert.deepEqual(chromeSites.list(), ["http://localhost:4173", "https://bank.example"]);

  await mac.endBrowser(mount.id);
  assert.ok(chrome.sent.some((call) => call.method === "detach" && call.params.tabId === 9));
  assert.ok(fetches.some((call) => call.method === "DELETE" && call.url.endsWith(`/mounts/${mount.id}`)));
});

pluginTest("an agent's ask for the Chrome tab reaches confirmation even on a remembered site and lends under that request", async () => {
  const asked = [];
  let stored = { chromeSites: ["https://crm.example"] };
  const chromeSites = new ChromeSites({ read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } });
  const chrome = fakeChrome({ tabId: 4, url: "https://crm.example/records", title: "Records", status: "complete" }, { cdp: () => ({}) });
  const { mac, fetches } = harness({ chrome: chrome.bridge, chromeSites, confirmWith: async (details) => { asked.push(details); return true; } });
  assert.ok((await mac.reachReport()).kinds.includes("chrome"));
  await mac.ensureRegistered();
  await mac.answerReach({ id: "drr_c1", kind: "chrome", reason: "Update the three customers" });
  assert.equal(asked.length, 1, "a site the person always allows still asks when an agent requests the tab");
  assert.equal(asked[0].root, "chrome:");
  assert.match(asked[0].preview, /Update the three customers/);
  assert.deepEqual(fetches.filter((call) => call.method === "POST" && /\/mounts$/.test(call.url)).map((call) => call.body), [{ root: "browser:", label: "Chrome tab", reach_request_id: "drr_c1" }]);
});

pluginTest("an agent's ask for the Chrome tab offers setup without the extension, and the confirmation result or teammate refusal decides the loan", async () => {
  const responses = (fetches) => fetches.filter((call) => /\/response$/.test(call.url)).map((call) => call.body.outcome);
  const mounts = (fetches) => fetches.filter((call) => call.method === "POST" && /\/mounts$/.test(call.url));

  const offered = [];
  const offline = fakeChrome(null);
  offline.bridge.connected = () => false;
  const setup = harness({ chrome: offline.bridge, chromeSites: new ChromeSites({ read: () => ({}), write: () => {} }) });
  setup.mac.offerChromeSetup = () => offered.push(true);
  await setup.mac.ensureRegistered();
  await setup.mac.answerReach({ id: "drr_c2", kind: "chrome", reason: "x" });
  assert.equal(offered.length, 1);
  assert.deepEqual(responses(setup.fetches), ["reach_unavailable"]);

  const tab = () => fakeChrome({ tabId: 4, url: "https://crm.example/", title: "CRM", status: "complete" }, { cdp: () => ({}) });
  const declined = harness({ chrome: tab().bridge, chromeSites: new ChromeSites({ read: () => ({}), write: () => {} }), confirmWith: async () => false });
  await declined.mac.ensureRegistered();
  await declined.mac.answerReach({ id: "drr_c3", kind: "chrome", reason: "x" });
  assert.deepEqual(responses(declined.fetches), ["denied"]);
  assert.equal(mounts(declined.fetches).length, 0);

  let captured = 0;
  const automated = harness({ chrome: tab().bridge, chromeSites: new ChromeSites({ read: () => ({}), write: () => {} }), confirmWith: async () => false });
  automated.mac.automationPolicy = { capture: () => { captured += 1; return { current: () => true }; } };
  await automated.mac.ensureRegistered();
  await automated.mac.answerReach({ id: "drr_c4", kind: "chrome", reason: "x" });
  assert.equal(captured, 0, "the Chrome confirmation owns the permission-mode decision");
  assert.deepEqual(responses(automated.fetches), ["denied"]);

  const lent = harness({ chrome: tab().bridge, chromeSites: new ChromeSites({ read: () => ({}), write: () => {} }) });
  await lent.mac.ensureRegistered();
  await lent.mac.answerReach({ id: "drr_c5", kind: "chrome", reason: "x", authorization: { actor: { userId: "u2" } } }, { actor: { userId: "u2" } });
  assert.deepEqual(responses(lent.fetches), ["denied"]);
  assert.equal(mounts(lent.fetches).length, 0);
});

pluginTest("Chrome requests compose the stored Mac mode with the actual confirmation and preserve revoked and browser-page refusals", async () => {
  for (const mode of ["bypass", "auto", "manual"]) {
    for (const response of [0, 1]) {
      let stored = { chromeSites: ["https://crm.example"] };
      const settings = { read: () => stored, write: patch => { stored = { ...stored, ...patch }; } };
      const policy = new MacAutomationPolicy({ settings, identity: () => ({ ownerId: "owner", machineId: "mac_1", workspaceId: "workspace", epoch: 1 }) });
      policy.configure({ mode }, { expectedRevision: policy.read().revision });
      const dialogs = [];
      let dialogResponse = response;
      const confirmWith = createConfirmMacChange({
        window: () => null, showWindow() {}, screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:",
        permissionMode: () => policy.read().mode,
        showMessageBox: async (_window, options) => { dialogs.push(options); return { response: dialogResponse }; },
      });
      const sites = new ChromeSites(settings);
      const chrome = fakeChrome({ tabId: 4, url: "https://crm.example/records", title: "Records", status: "complete" });
      const { mac, fetches } = harness({ chrome: chrome.bridge, chromeSites: sites, automationPolicy: policy, confirmWith });
      await mac.ensureRegistered();
      await mac.answerReach({ id: "drr_modes", kind: "chrome", reason: "Read the task fixture" });
      assert.equal(dialogs.length, mode === "bypass" ? 0 : 1, mode);
      if (dialogs.length) {
        assert.match(dialogs[0].detail, /Read the task fixture/);
        assert.equal(dialogs[0].defaultId, 0);
      }
      if (mode !== "bypass" && response === 0) {
        assert.equal(mac.browsers.size, 0);
        assert.equal(fetches.some(call => call.method === "POST" && /\/mounts$/.test(call.url)), false);
        continue;
      }
      const mount = mac.link.mounts.get(mac.status().browsers[0].id);
      assert.equal(mac.browsers.get(mount.id).reach.shell.tabId, 4);
      const request = rpc({ method: "tools/call", params: { name: "read_page", arguments: {} } });
      if (mode !== "bypass") {
        dialogResponse = 0;
        chrome.tab.url = "https://other.example/private";
        const denied = JSON.parse((await mac.answer(request, mount, {})).body);
        assert.equal(denied.result.isError, true, `${mode} cannot read a new site the person declined`);
        assert.match(dialogs.at(-1).message, /https:\/\/other\.example/);
        assert.equal(chrome.sent.some(call => call.method === "cdp"), false);
      }
      chrome.tab.url = "chrome://settings/";
      const refused = JSON.parse((await mac.answer(request, mount, {})).body);
      assert.equal(refused.result.isError, true, `${mode} cannot act on a browser page`);
      assert.equal(chrome.sent.some(call => call.method === "cdp"), false);
      chrome.tab.url = "https://crm.example/records";
      sites.remove("https://crm.example");
      const ended = JSON.parse((await mac.answer(request, mount, {})).body);
      assert.equal(ended.result.isError, true, `${mode} cannot reuse revoked site consent`);
      assert.equal(mac.browsers.size, 0);
    }
  }
});

pluginTest("Chrome initial consent remains revocable while asking, and teammates cannot borrow it in any Mac mode", async () => {
  for (const mode of ["bypass", "auto", "manual"]) {
    let stored = { chromeSites: ["https://crm.example"] };
    const settings = { read: () => stored, write: patch => { stored = { ...stored, ...patch }; } };
    const policy = new MacAutomationPolicy({ settings, identity: () => ({ ownerId: "owner", machineId: "mac_1", workspaceId: "workspace", epoch: 1 }) });
    policy.configure({ mode }, { expectedRevision: policy.read().revision });
    const sites = new ChromeSites(settings);
    let dialogs = 0;
    const confirmWith = createConfirmMacChange({
      window: () => null, showWindow() {}, screenRoot: "screen:", browserRoot: "browser:", chromeRoot: "chrome:", permissionMode: () => policy.read().mode,
      showMessageBox: async () => { dialogs++; sites.remove("https://crm.example"); return { response: 1 }; },
    });
    const chrome = fakeChrome({ tabId: 4, url: "https://crm.example/records", title: "Records", status: "complete" });
    const { mac, fetches } = harness({ chrome: chrome.bridge, chromeSites: sites, automationPolicy: policy, confirmWith });
    await mac.ensureRegistered();
    await mac.answerReach({ id: "drr_teammate", kind: "chrome", reason: "Read fixture" }, { actor: { userId: "teammate" } });
    assert.equal(dialogs, 0);
    assert.equal(mac.browsers.size, 0);
    assert.equal(fetches.find(call => /\/response$/.test(call.url)).body.outcome, "denied");
    if (mode !== "bypass") {
      await mac.answerReach({ id: "drr_removed", kind: "chrome", reason: "Read fixture" });
      assert.equal(dialogs, 1);
      assert.equal(mac.browsers.size, 0);
      assert.equal(fetches.some(call => call.method === "POST" && /\/mounts$/.test(call.url)), false);
    }
  }
});

pluginTest("Use this Chrome tab is refused for setup while the extension is not connected, and when the person cancels", async () => {
  const offline = harness({ chrome: fakeChrome({ tabId: 1, url: "https://a.example/" }, { connected: false }).bridge });
  await assert.rejects(offline.mac.openChromeTab(), (error) => error.code === "chrome_setup");
  const cancelled = harness({ chrome: fakeChrome({ tabId: 1, url: "https://a.example/" }).bridge, confirmWith: async () => false });
  await assert.rejects(cancelled.mac.openChromeTab(), /was not shared/);
  assert.equal(cancelled.fetches.some((call) => /\/mounts$/.test(call.url)), false);
  const browserPage = harness({ chrome: fakeChrome({ tabId: 1, url: "chrome://newtab/" }).bridge });
  await assert.rejects(browserPage.mac.openChromeTab(), /cannot act on Chrome's own pages/);
});


function uploadPage(contents) {
  const uploads = [];
  contents.debugger.sendCommand = async (method, params) => {
    if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
    if (method === "Page.createIsolatedWorld") return { executionContextId: 17 };
    if (method === "DOM.resolveNode") return { object: { objectId: "file-input" } };
    if (method === "Runtime.callFunctionOn") return { result: { value: { accepts: "one", url: "https://shop.example/" } } };
    if (method === "DOM.setFileInputFiles") uploads.push(params);
    return {};
  };
  return uploads;
}

async function uploadCall(mac, mount, file, meta = {}) {
  const response = await mac.answer(rpc({ method: "tools/call", params: { name: "upload_file", arguments: { ref: 1, paths: [file] } } }), mount, {
    deadlineAt: Date.now() + 180_000, requestActive: async () => true, ...meta,
  });
  return JSON.parse(response.body).result;
}

pluginTest("the tabs carried for a chat are its own and the person's free windows, never another chat's", async () => {
  const { mac } = harness();
  const free = await mac.openBrowser();
  assert.deepEqual(mac.browserTabUrls("chat-1"), ["https://shop.example/"]);
  mac.assignBrowser(free.id, "chat-2");
  assert.deepEqual(mac.browserTabUrls("chat-1"), []);
  assert.deepEqual(mac.browserTabUrls("chat-2"), ["https://shop.example/"]);
});

pluginTest("a remembered browser site never authorizes a local file upload or remembers its approval", { skip: HELPER_MISSING }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-upload-owner-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "synthetic.txt"); fs.writeFileSync(file, "synthetic only");
  const asked = [];
  let allowed = false;
  const { mac, shells } = harness({ confirmWith: async (details) => { asked.push(details); return allowed; } });
  const mount = await mac.openBrowser();
  const uploads = uploadPage(shells[0].page);
  mac.remember({ origin: "https://shop.example", tool: "navigate" }, mount, true);
  assert.equal((await uploadCall(mac, mount, file)).isError, true);
  assert.equal(asked.length, 1);
  assert.equal(uploads.length, 0);
  allowed = true;
  assert.equal((await uploadCall(mac, mount, file)).isError, undefined);
  assert.equal((await uploadCall(mac, mount, file)).isError, undefined);
  assert.equal(asked.length, 3, "each unscoped upload is separately approved");
  mac.grants.delete(mount.id);
  mac.remember({ origin: "https://shop.example", tool: "upload_file", args: { paths: [file] } }, mount, "always");
  assert.equal(mac.alreadyAllowed({ origin: "https://shop.example", tool: "navigate" }, mount), false);
  await mac.endBrowser(mount.id);
});

pluginTest("a browser upload requires both the current workspace file roots and destination site grant", { skip: HELPER_MISSING }, async (t) => {
  const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-upload-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "approved"); fs.mkdirSync(root);
  const file = path.join(root, "synthetic.txt"); fs.writeFileSync(file, "synthetic only");
  const outside = path.join(dir, "outside.txt"); fs.writeFileSync(outside, "not authorized");
  const escape = path.join(root, "escape"); fs.symlinkSync(outside, escape);
  let stored = {};
  let identity = { ownerId: "u1", machineId: "mac1", workspaceId: "universe1", epoch: 1 };
  const authorization = { ownerId: "u1", machineId: "mac1", machineWorkspaceId: "universe1", workspaceId: "team1", workspace: "team1" };
  const policy = new MacAutomationPolicy({ settings: { read: () => stored, write: (patch) => { stored = { ...stored, ...patch }; } }, identity: () => identity });
  policy.configure({ enabled: true, workspaces: ["team1"], reachKinds: ["browser"], browserOrigins: ["https://shop.example"], folderRoots: [fs.realpathSync(root)] }, { expectedRevision: 0 });
  let prompts = 0;
  const { mac, shells } = harness({ confirmWith: async () => { prompts++; return true; } });
  mac.automationPolicy = policy;
  const mount = await mac.openBrowser();
  const uploads = uploadPage(shells[0].page);
  mac.automationMounts.set(mount.id, policy.capture({ kind: "browser", authorization }));
  assert.equal(mac.alreadyAllowed({ tool: "upload_file", args: { paths: [file] }, origin: "https://other.example" }, mount, policy.capture({ kind: "browser", authorization })), false, "file roots never imply another destination grant");
  mac.remember({ origin: "https://shop.example", tool: "navigate" }, mount, true);
  assert.equal((await uploadCall(mac, mount, file, { authorization })).isError, undefined);
  assert.equal(uploads.length, 1);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 200_000);
  mac.browsers.get(mount.id).reach.cleanUploads();
  assert.equal(fs.existsSync(uploads[0].files[0]), true, "attached snapshots survive the original RPC deadline");
  t.mock.restoreAll();
  for (const target of [outside, escape]) assert.equal((await uploadCall(mac, mount, target, { authorization })).isError, true);
  assert.equal((await uploadCall(mac, mount, file, { authorization: { ...authorization, workspace: "other" } })).isError, true);
  assert.equal((await uploadCall(mac, mount, file, { authorization: { ...authorization, ownerId: "other" } })).isError, true);
  assert.equal((await uploadCall(mac, mount, file, { authorization, requestActive: async () => { policy.invalidate(); return true; } })).isError, true, "revocation during the relay liveness await fences the effect");
  assert.equal(uploads.length, 1);
  assert.equal(prompts, 0, "authorized automation never opens a question");
  await mac.endBrowser(mount.id);
});

pluginTest("a fresh automated browser navigates only to its explicitly approved sites without inheriting manual choices", async (t) => {
  const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
  let stored = {};
  const identity = { ownerId: "u1", machineId: "mac1", workspaceId: "universe1", epoch: 1 };
  const authorization = { ownerId: "u1", machineId: "mac1", machineWorkspaceId: "universe1", workspaceId: "team1", workspace: "team1" };
  const policy = new MacAutomationPolicy({ settings: { read: () => stored, write: patch => { stored = { ...stored, ...patch }; } }, identity: () => identity });
  policy.configure({ enabled: true, workspaces: ["team1"], reachKinds: ["browser"], browserOrigins: ["https://approved.example", "http://127.0.0.1:3000"] }, { expectedRevision: 0 });
  let prompts = 0;
  const { mac, shells } = harness({ owner: () => identity.ownerId, confirmWith: async () => { prompts++; return true; }, chromeSites: new ChromeSites({ read: () => ({ chromeSites: ["https://unapproved.example"] }) }) });
  mac.automationPolicy = policy;
  const mount = await mac.openBrowser({ permit: policy.capture({ kind: "browser", authorization }) });
  t.after(() => mac.endBrowser(mount.id));
  let currentUrl = "about:blank";
  const commands = [];
  shells[0].page.getURL = () => currentUrl;
  shells[0].page.debugger.sendCommand = async (method, args) => { commands.push(method); if (method === "Page.navigate") currentUrl = args.url; return {}; };
  mac.browsers.get(mount.id).reach.resolveHost = async () => [{ address: "8.8.8.8" }];
  const call = async (name, args = {}, meta = {}) => {
    const answer = await mac.answer(rpc({ method: "tools/call", params: { name, arguments: args } }), mount, { authorization, deadlineAt: Date.now() + 180_000, requestActive: async () => true, ...meta });
    return JSON.parse(answer.body).result;
  };
  assert.equal((await call("navigate", { url: "https://approved.example/start" }, { requestActive: async () => false })).isError, true);
  assert.equal((await call("navigate", { url: "https://approved.example/start" }, { deadlineAt: Date.now() + 39_999 })).isError, true);
  assert.equal(commands.length, 0);
  let active = true;
  const reach = mac.browsers.get(mount.id).reach;
  reach.resolveHost = async () => { active = false; return [{ address: "8.8.8.8" }]; };
  assert.equal((await call("navigate", { url: "https://approved.example/start" }, { requestActive: async () => active })).isError, true, "cancellation during DNS prevents the navigation effect");
  assert.equal(commands.includes("Page.navigate"), false);
  reach.resolveHost = async () => [{ address: "8.8.8.8" }];
  assert.equal((await call("navigate", { url: "https://approved.example/start" })).isError, undefined);
  assert.equal(currentUrl, "https://approved.example/start");
  assert.equal((await call("navigate", { url: "http://127.0.0.1:3000/upload" })).isError, undefined);
  mac.remember({ origin: "https://unapproved.example", tool: "navigate" }, mount, true);
  assert.equal((await call("navigate", { url: "https://unapproved.example" })).isError, true);
  assert.equal((await call("navigate", { url: "file:///tmp/private" })).isError, true);
  assert.equal((await call("navigate", { url: "chrome://settings" })).isError, true);
  assert.equal((await call("navigate", { url: "https://approved.example" }, { authorization: { ...authorization, workspace: "other" } })).isError, true);
  currentUrl = "https://unapproved.example";
  const before = commands.length;
  assert.equal((await call("read_page")).isError, true);
  assert.equal(commands.length, before);
  assert.equal(prompts, 0);
  policy.revoke({ expectedRevision: policy.read().revision });
  assert.equal((await call("navigate", { url: "https://approved.example" })).isError, true);
});

pluginTest("persisted Chrome site consent cannot substitute for uploading a local file", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-upload-consent-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "synthetic.txt"); fs.writeFileSync(file, "synthetic only");
  const chromeSites = new ChromeSites({ read: () => ({ chromeSites: ["https://forms.example"] }) });
  const chrome = fakeChrome({ tabId: 9, url: "https://forms.example/form", title: "Form", status: "complete" }, { cdp: ({ method }) => {
    if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
    if (method === "Page.createIsolatedWorld") return { executionContextId: 17 };
    if (method === "DOM.resolveNode") return { object: { objectId: "input" } };
    if (method === "Runtime.callFunctionOn") return { result: { value: { accepts: "one", url: "https://forms.example/form" } } };
    return {};
  } });
  const asked = [];
  const { mac } = harness({ chrome: chrome.bridge, chromeSites, confirmWith: async (details) => { asked.push(details); return false; } });
  const mount = await mac.openChromeTab();
  assert.equal(asked.length, 0, "persisted site consent still admits the tab");
  assert.equal((await uploadCall(mac, mount, file)).isError, true);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].tool, "upload_file");
  assert.equal(asked[0].root, "chrome:");
  assert.equal(chrome.sent.some((call) => call.params?.method === "DOM.setFileInputFiles"), false);
  await mac.endBrowser(mount.id);
});


pluginTest("a manual upload and its retained snapshots stay bound to the original signed-in owner", { skip: HELPER_MISSING }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-upload-account-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "synthetic.txt"); fs.writeFileSync(file, "synthetic only");
  let owner = "first";
  const { mac, shells } = harness({ owner: () => owner });
  const mount = await mac.openBrowser(); const uploads = uploadPage(shells[0].page);
  assert.equal((await uploadCall(mac, mount, file, { requestActive: async () => { owner = "other"; return true; } })).isError, true);
  assert.equal(uploads.length, 0);
  owner = "first";
  assert.equal((await uploadCall(mac, mount, file)).isError, undefined);
  const snapshot = uploads[0].files[0];
  owner = "other";
  mac.browsers.get(mount.id).reach.cleanUploads();
  assert.equal(fs.existsSync(snapshot), false);
  await mac.endBrowser(mount.id);
});


pluginTest("the browser's private sync receives the server-bound cloud session, never an MCP argument", async () => {
  const { mac, shells } = harness();
  const bindings = [];
  const changes = [];
  mac.on("changed", status => changes.push(status));
  mac.onBrowser = (_reach, sessionId, binding) => bindings.push({ sessionId, binding });
  const mount = await mac.openBrowser();
  const request = { method: "POST", path: "/mcp", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { sessionId: "sess_forged" } }) };
  await mac.answerBrowser(request, mount, {});
  assert.equal(bindings.length, 0);
  assert.equal(mac.status().browsers[0].sessionId, undefined);
  await mac.answerBrowser(request, mount, { authorization: { personalOwner: true, sessionId: "sess_real", workspace: "workspace-b" } });
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].sessionId(), "sess_real");
  assert.equal(bindings[0].binding.workspace, "workspace-b");
  assert.equal(changes.at(-1).browsers[0].sessionId, "sess_real");
  assert.equal(changes.at(-1).browsers[0].chatId, null);
  await mac.answerBrowser(request, mount, { authorization: { personalOwner: true, sessionId: "sess_other", workspace: "workspace-b" } });
  assert.equal(bindings[0].sessionId(), null, "a changed binding invalidates the old observer");
  assert.equal(changes.at(-1).browsers[0].sessionId, undefined);
  await mac.endBrowser(mount.id);
});


pluginTest("only a renewed verified request reattaches an expired login observer for the same session", async () => {
  const { mac } = harness();
  let current = true;
  let attached = 0;
  let stopped = 0;
  mac.onBrowser = () => { attached++; const stop = () => { stopped++; }; stop.current = () => current; return stop; };
  const mount = await mac.openBrowser();
  const request = { method: "POST", path: "/mcp", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) };
  const meta = { authorization: { personalOwner: true, sessionId: "sess_real", workspace: "workspace-b" } };
  await mac.answerBrowser(request, mount, meta);
  await mac.answerBrowser(request, mount, meta);
  assert.equal(attached, 1);
  current = false;
  await mac.answerBrowser(request, mount, {});
  assert.equal(attached, 1);
  await mac.answerBrowser(request, mount, meta);
  assert.equal(attached, 2);
  assert.equal(stopped, 1);
  await mac.endBrowser(mount.id);
});

pluginTest("the actual add-agent caller refuses a session-bound Chrome loan using only the server's thread columns", async t => {
  const chrome = fakeChrome({ tabId: 9, url: "https://shop.example/", title: "Shop", status: "complete" });
  const { mac, dir } = harness({ chrome: chrome.bridge });
  await mac.answerReach({ id: "drr_compare", kind: "chrome", reason: "Read this shop" });
  const mount = [...mac.link.mounts.values()][0];
  assert.ok(mount);
  t.after(async () => { await mac.endBrowser(mount.id); fs.rmSync(dir, { recursive: true, force: true }); });
  await mac.answerBrowser(rpc({ method: "tools/list", params: { sessionId: "sess_forged" } }), mount,
    { authorization: { personalOwner: true, sessionId: "sess_borrower", workspace: null } });
  assert.equal(mac.status().browsers[0].chatId, null);
  assert.equal(mac.status().browsers[0].sessionId, "sess_borrower");

  const handlers = {}, calls = [];
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const binding = source.match(/^  beforeAddAgent: (.+),$/m);
  assert.ok(binding);
  const beforeAddAgent = require("node:vm").runInNewContext(`(${binding[1]})`, { thisMac: mac });
  require("../src/main/threads").register({
    handle: (name, handler) => { handlers[name] = handler; },
    authorized: work => work(), beforeAddAgent, window: () => null,
    streams: { watch: async () => {} },
    threadsApi: {},
    api: { request: async (method, route) => {
      calls.push({ method, route });
      const id = route.split("/")[2];
      return { id, columns: [{ id: "column", sessionId: id === "borrower" ? "sess_borrower" : "sess_other" }] };
    } },
  });
  await assert.rejects(handlers["threads:add-agent"]({ id: "borrower", agentType: "codex", sessionId: "sess_other", sessionIds: ["sess_other"] }), /This chat is using your Mac/);
  assert.deepEqual(calls, [{ method: "GET", route: "/threads/borrower" }]);
  calls.length = 0;
  await handlers["threads:add-agent"]({ id: "unrelated", agentType: "codex", sessionId: "sess_borrower", sessionIds: ["sess_borrower"] });
  assert.equal(calls.filter(call => call.method === "POST").length, 1);
  assert.equal(calls.find(call => call.method === "POST").route, "/threads/unrelated/agents");
  assert.equal(mac.status().browsers[0].sessionId, "sess_borrower");
});

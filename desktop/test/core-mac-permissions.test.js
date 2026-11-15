"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PERMISSION_NAMES, createPermissionRequester, permissionSteps } = require("../src/main/mac-permissions");
const permissionTools = require("../src/main/local-tools/permission-tools");
const { screenServerArgs, startLocalPermissionsServer } = require("../src/main/local-screen-server");

function fakeMac({ accessibility = false, media = {}, fullDisk = false } = {}) {
  const calls = [];
  const state = { accessibility, media: { screen: "denied", microphone: "not-determined", camera: "not-determined", ...media }, fullDisk };
  return {
    calls,
    state,
    systemPreferences: {
      isTrustedAccessibilityClient: (prompt) => { calls.push(["ax", prompt]); return state.accessibility; },
      getMediaAccessStatus: (kind) => state.media[kind],
      askForMediaAccess: async (kind) => { calls.push(["ask", kind]); return false; },
    },
    shell: { openExternal: async (url) => { calls.push(["open", url]); } },
    readable: () => state.fullDisk,
  };
}

function requester(mac) {
  let clock = 0;
  const guides = [];
  const permissions = createPermissionRequester({
    systemPreferences: mac.systemPreferences,
    shell: mac.shell,
    readable: mac.readable,
    showSheet: (kind) => guides.push(kind),
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
  return { permissions, guides };
}

test("every permission is listed with what it is for and whether it is granted", () => {
  const { permissions } = requester(fakeMac({ accessibility: true, media: { screen: "granted" } }));
  const listed = Object.fromEntries(permissions.list().map((entry) => [entry.which, entry.status]));
  assert.deepEqual(Object.keys(listed), PERMISSION_NAMES);
  assert.equal(listed.accessibility, "granted");
  assert.equal(listed.screen, "granted");
  assert.equal(listed.full_disk, "missing");
  assert.equal(listed.automation, "unknown");
});

test("a grant the app's sheet handles shows that sheet, not macOS's prompt or System Settings, and waits until it is on", async () => {
  const mac = fakeMac();
  let polls = 0;
  const origin = mac.systemPreferences.isTrustedAccessibilityClient;
  mac.systemPreferences.isTrustedAccessibilityClient = (prompt) => { if (!prompt && ++polls > 3) mac.state.accessibility = true; return origin(prompt); };
  const { permissions, guides } = requester(mac);
  const answer = await permissions.request("accessibility", { waitMs: 60_000, reason: "to use Notes" });
  assert.equal(answer.status, "granted");
  assert.deepEqual(guides, ["accessibility"]);
  assert.ok(!mac.calls.some(([kind]) => kind === "open"));
  assert.ok(!mac.calls.some(([kind, value]) => kind === "ax" && value === true));
});

test("a grant the sheet does not handle opens its System Settings pane, and still-missing answers the steps", async () => {
  const mac = fakeMac();
  const { permissions, guides } = requester(mac);
  const answer = await permissions.request("full_disk", { waitMs: 3000 });
  assert.equal(answer.status, "missing");
  assert.deepEqual(guides, []);
  assert.ok(mac.calls.some(([kind, value]) => kind === "open" && value.endsWith("Privacy_AllFiles")));
  assert.match(answer.steps.join(" "), /Full Disk Access/);
  const chinese = await requester(fakeMac()).permissions.request("full_disk", { reason: "这样我能读你的微信" });
  assert.match(chinese.steps.join(" "), /完全磁盘访问权限/);
  assert.match(permissionSteps("screen", true).join(" "), /重新打开/);
});

test("a granted permission opens nothing, and an unknown one is refused", async () => {
  const mac = fakeMac({ accessibility: true });
  const { permissions, guides } = requester(mac);
  assert.equal((await permissions.request("accessibility")).status, "granted");
  assert.equal(guides.length, 0);
  await assert.rejects(permissions.request("keychain"), /Unknown permission/);
});

test("the permission tools reach every local turn as their own MCP server", async () => {
  const mac = fakeMac({ accessibility: true });
  const { permissions } = requester(mac);
  const server = await startLocalPermissionsServer({ permissions });
  try {
    const rpc = async (method, params) => (await (await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json());
    const listed = await rpc("tools/list", {});
    assert.deepEqual(listed.result.tools.map((entry) => entry.name), ["mac_permissions", "request_mac_permission"]);
    const called = await rpc("tools/call", { name: "mac_permissions", arguments: {} });
    assert.match(called.result.content[0].text, /"which":"accessibility","name":"Accessibility"/);
  } finally {
    server.close();
  }
  const args = screenServerArgs("claude_code", null, null, null, null, "http://127.0.0.1:1/mcp/x");
  assert.match(args[1], /agentsky-permissions/);
  assert.match(args[3], /mcp__agentsky-permissions/);
  assert.equal(typeof permissionTools.callTool, "function");
});

test("a result the agent made is saved to the Library and answered as the link the app opens in its panel", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const resultTools = require("../src/main/local-tools/result-tools");
  const { startLocalResultsServer } = require("../src/main/local-screen-server");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "result-"));
  const file = path.join(dir, "flows.html");
  fs.writeFileSync(file, "<h1>flows</h1>");
  const saved = [];
  const save = async ({ name, bytes }) => { saved.push({ name, text: Buffer.from(bytes).toString() }); return { id: "art_123" }; };
  const answer = await resultTools.callTool("save_result", { path: file, title: "Tycoon flows" }, { save, appBase: "https://agentsky.dev" });
  assert.deepEqual(JSON.parse(answer.content[0].text), { id: "art_123", url: "https://agentsky.dev/library/results/art_123", markdown: "[Tycoon flows](https://agentsky.dev/library/results/art_123)" });
  assert.deepEqual(saved, [{ name: "flows.html", text: "<h1>flows</h1>" }]);
  assert.equal((await resultTools.callTool("save_result", { path: "flows.html" }, { save, appBase: "x" })).isError, true);
  assert.equal((await resultTools.callTool("save_result", { path: dir }, { save, appBase: "x" })).isError, true);
  assert.match((await resultTools.callTool("save_result", { path: path.join(os.homedir(), ".ssh", "id_rsa") }, { save, appBase: "x" })).content[0].text, /protected/);
  assert.match((await resultTools.callTool("save_result", { path: file }, { appBase: "x" })).content[0].text, /sign in/);
  const server = await startLocalResultsServer({ save, appBase: "https://agentsky.dev" });
  try {
    const listed = await (await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) })).json();
    assert.deepEqual(listed.result.tools.map((entry) => entry.name), ["save_result"]);
  } finally {
    server.close();
  }
  assert.match(screenServerArgs("claude_code", null, null, null, null, null, "http://127.0.0.1:1/mcp/r")[1], /agentsky-results/);
});

test("a permission wait answers before Claude Code's 60 s cut-off for an MCP call", async () => {
  const { callTool } = require("../src/main/local-tools/permission-tools");
  const asked = [];
  const permissions = { request: async (which, options) => { asked.push(options.waitMs); return { which, status: "missing" }; }, list: () => [] };
  await callTool("request_mac_permission", { which: "accessibility" }, { permissions });
  await callTool("request_mac_permission", { which: "accessibility", wait_seconds: 120 }, { permissions });
  assert.deepEqual(asked, [50_000, 50_000]);
});

test("asking for Screen Recording tries one capture first, so macOS lists AgentSky, then opens its switch", async () => {
  const { requestScreenGrants } = require("../src/main/screen-shell");
  const mac = fakeMac();
  const captures = [];
  requestScreenGrants({ systemPreferences: mac.systemPreferences, shell: mac.shell, desktopCapturer: { getSources: async (options) => { captures.push(options); mac.calls.push(["capture"]); return []; } } }, "screen");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(captures.length, 1);
  assert.deepEqual(captures[0].types, ["screen"]);
  const order = mac.calls.map(([kind]) => kind);
  assert.ok(order.indexOf("capture") >= 0 && order.indexOf("capture") < order.indexOf("open"), "the capture comes before System Settings opens");
});

test("a capture that fails does not stop Screen Recording's settings pane from opening", async () => {
  const { requestScreenGrants } = require("../src/main/screen-shell");
  const mac = fakeMac();
  let tried = 0;
  requestScreenGrants({ systemPreferences: mac.systemPreferences, shell: mac.shell, desktopCapturer: { getSources: async () => { tried += 1; throw new Error("no"); } } }, "screen");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tried, 1);
  assert.ok(mac.calls.some(([kind, value]) => kind === "open" && value.endsWith("Privacy_ScreenCapture")));
});

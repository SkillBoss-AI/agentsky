"use strict";

// A local chat's Meetings, WeChat and CRM calls are answered by the Mac app on its loopback route, not through the
// This Mac relay: the route serves only plugin tools, only while that chat's turn runs, and a change still asks.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startLocalPluginServer, PLUGINS_ENV } = require("../src/main/local-screen-server");
const { LocalRun } = require("../src/main/local-runner");
const { HOST_ROOT } = require("../src/main/local-tools/host-tools");

function fakeHost({ on = true, calls = [] } = {}) {
  return {
    pluginOn: async () => on,
    wechat: () => ({
      status: () => { calls.push("status"); return { enabled: true, signedIn: true }; },
      chats: async () => { calls.push("chats"); return { chats: [{ chat: "c1", name: "Alice" }] }; },
    }),
    wechatSweepNow: () => { calls.push("sweep"); return { sent: 2 }; },
    callNotes: { list: (args) => { calls.push(["notes", args]); return [{ file: "a.md" }]; } },
  };
}

async function rpc(url, method, params) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }) });
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
}

const textOf = (body) => body.result.content[0].text;

async function server(t, contextFor) {
  const started = await startLocalPluginServer({ contextFor });
  t.after(() => started.close());
  return started;
}

test("a running chat reads WeChat and call notes on its own route, without asking", async (t) => {
  const calls = [];
  const asked = [];
  const host = fakeHost({ calls });
  const plugins = await server(t, (chatId) => (chatId === "chat-1" ? { host, isActive: () => true, confirm: async (details) => { asked.push(details); return true; } } : null));
  const url = plugins.urlFor("chat-1");
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{48}\/[0-9a-f]{32}$/);
  assert.equal(plugins.urlFor("chat-1"), url, "one chat keeps one route");

  const status = await rpc(url, "tools/call", { name: "wechat_status", arguments: {} });
  assert.deepEqual(JSON.parse(textOf(status.body)), { enabled: true, signedIn: true });
  const chats = await rpc(url, "tools/call", { name: "wechat_chats", arguments: {} });
  assert.equal(JSON.parse(textOf(chats.body)).chats[0].name, "Alice");
  const notes = await rpc(url, "tools/call", { name: "list_call_notes", arguments: {} });
  assert.deepEqual(JSON.parse(textOf(notes.body)), { notes: [{ file: "a.md" }] });
  assert.deepEqual(asked, [], "reads do not ask");

  const listed = await rpc(url, "tools/list");
  const names = listed.body.result.tools.map((tool) => tool.name);
  assert.ok(names.includes("wechat_chats") && names.includes("list_call_notes") && names.includes("crm_status"));
  assert.ok(!names.includes("start_local_chat") && !names.includes("read_local_chat"), "only plugin tools are served");
});

test("the route refuses everything that is not a plugin tool, and any other path", async (t) => {
  const plugins = await server(t, () => ({ host: fakeHost(), isActive: () => true, confirm: async () => true }));
  const url = plugins.urlFor("chat-1");
  const refused = await rpc(url, "tools/call", { name: "start_local_chat", arguments: { prompt: "x", folder: "/tmp" } });
  assert.equal(refused.body.result.isError, true);
  assert.match(textOf(refused.body), /not a Meetings, WeChat, CRM or Mac apps tool/);
  const guessed = await rpc(url.replace(/\/[0-9a-f]{32}$/, "/00000000000000000000000000000000"), "tools/call", { name: "wechat_status", arguments: {} });
  assert.equal(guessed.status, 404);
});

test("a chat with no running turn, or a forgotten route, gets nothing", async (t) => {
  const calls = [];
  let running = true;
  const plugins = await server(t, () => (running ? { host: fakeHost({ calls }), isActive: () => running, confirm: async () => true } : null));
  const url = plugins.urlFor("chat-1");
  running = false;
  const ended = await rpc(url, "tools/call", { name: "wechat_chats", arguments: {} });
  assert.equal(ended.body.result.isError, true);
  assert.match(textOf(ended.body), /turn on this Mac has ended/);
  assert.deepEqual(calls, []);
  plugins.forget("chat-1");
  assert.equal((await rpc(url, "tools/call", { name: "wechat_chats", arguments: {} })).status, 404);
});

test("a plugin switched off on this Mac stays off on the local route", async (t) => {
  const plugins = await server(t, () => ({ host: fakeHost({ on: false }), isActive: () => true, confirm: async () => true }));
  const off = await rpc(plugins.urlFor("chat-1"), "tools/call", { name: "wechat_chats", arguments: {} });
  assert.equal(off.body.result.isError, true);
  assert.match(textOf(off.body), /plugin, which is off on this Mac/);
});

test("a change still asks on this Mac, and a No stops it", async (t) => {
  const calls = [];
  const asked = [];
  let answer = false;
  const plugins = await server(t, () => ({ host: fakeHost({ calls }), isActive: () => true, confirm: async (details) => { asked.push({ ...details, root: HOST_ROOT }); return answer; } }));
  const url = plugins.urlFor("chat-1");
  const declined = await rpc(url, "tools/call", { name: "wechat_sweep_now", arguments: {} });
  assert.equal(declined.body.result.isError, true);
  assert.match(textOf(declined.body), /declined/);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].tool, "wechat_sweep_now");
  assert.ok(!calls.includes("sweep"));
  answer = true;
  const allowed = await rpc(url, "tools/call", { name: "wechat_sweep_now", arguments: {} });
  assert.deepEqual(JSON.parse(textOf(allowed.body)), { sent: 2 });
  assert.ok(calls.includes("sweep"));
});

for (const agent of ["claude_code", "codex"]) {
  test(`a ${agent} turn hands its plugin servers the chat's route, and never an inherited one`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-route-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, agent === "codex" ? "codex" : "claude");
    const done = agent === "codex" ? '{"type":"turn.completed"}' : '{"type":"result","subtype":"success","is_error":false,"result":"ok","session_id":"s1"}';
    fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s' "\${${PLUGINS_ENV}:-none}" > "${dir}/route"\necho '${done}'\n`, { mode: 0o755 });
    const previous = process.env[PLUGINS_ENV];
    process.env[PLUGINS_ENV] = "http://127.0.0.1:1/mcp/inherited";
    t.after(() => { if (previous === undefined) delete process.env[PLUGINS_ENV]; else process.env[PLUGINS_ENV] = previous; });
    for (const [plugins, expected] of [[() => "http://127.0.0.1:9/mcp/secret/chat", "http://127.0.0.1:9/mcp/secret/chat"], [null, "none"]]) {
      const run = new LocalRun({ agent, folder: dir, text: "hi", confirm: async () => true, plugins });
      await new Promise((resolve, reject) => {
        run.on("done", resolve);
        run.on("error", reject);
        run.start({ resolveBinary: async () => bin, signedIn: async () => true });
      });
      assert.equal(fs.readFileSync(path.join(dir, "route"), "utf8"), expected);
    }
  });
}

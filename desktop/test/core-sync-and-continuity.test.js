"use strict";

// The sync-and-continuity journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): local-sync-defaults, local-sync-lineage, local-sync-host-scope, local-sync-open-thread, local-sync-responsiveness, continue-in-cloud, continue-on-mac, cloud-workspace-continuation, cloud-transfer-stop, local-pressure.

const { describe: coreGroup } = require("node:test");

coreGroup("local-sync-defaults", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalSync } = require("../src/main/local-sync");

function make(dir, stored) {
  let saved = stored;
  const writes = [];
  const settings = { read: () => (saved === undefined ? {} : { localSync: saved }), write: (patch) => { writes.push(patch); saved = patch.localSync; } };
  const sync = new LocalSync({ dataDir: dir, api: localThreadsApi({ request: async () => ({}), universe: () => null }, { request: async () => ({}) }), settings, signedIn: () => true });
  return { sync, writes };
}

test("a new install syncs the app's own chats and the Claude Code and Codex runs started in a terminal", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-fresh-"));
  const { sync, writes } = make(dir, undefined);
  assert.deepEqual(writes, [], "nothing is written for the person: the default is on");
  assert.equal(sync.options().terminal, true);
  const off = make(fs.mkdtempSync(path.join(os.tmpdir(), "sync-off-")), { terminal: false });
  assert.equal(off.sync.options().terminal, false, "turning Terminal runs off stays the person's choice");
  fs.rmSync(dir, { recursive: true });
});

test("an install that already synced keeps what it had, and a choice the person made is never overwritten", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-existing-"));
  fs.writeFileSync(path.join(dir, "local-sync.json"), JSON.stringify({ sources: {} }));
  const existing = make(dir, undefined);
  assert.deepEqual(existing.writes, []);
  assert.equal(existing.sync.options().terminal, true);
  const chosenDir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-chosen-"));
  const chosen = make(chosenDir, { terminal: true });
  assert.deepEqual(chosen.writes, []);
  assert.equal(chosen.sync.options().terminal, true);
  fs.rmSync(dir, { recursive: true });
  fs.rmSync(chosenDir, { recursive: true });
});
});

coreGroup("local-sync-lineage", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalSync } = require("../src/main/local-sync");
const { discover } = require("../src/main/local-transcripts");

function fixture(t, excluded = []) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "native-sync-lineage-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (const [relative, sidechain] of [["parent.jsonl", false], ["parent/subagents/agent-child.jsonl", true]]) {
    const file = path.join(home, ".claude/projects/project", relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: relative, cwd: "/fixture/project", isSidechain: sidechain, message: { content: "Owned fixture prompt" } }) + "\n");
  }
  const calls = [];
  const uploads = [];
  const sync = new LocalSync({ home, env: {}, dataDir: path.join(home, "app"), machine: "Fixture Mac", workspace: () => "team-a",
    settings: { read: () => ({ localSync: { terminal: false, excludedChats: excluded } }) },
    localChats: () => [{ cliSessionId: "parent", workspace: "team-a", title: "Owned parent" }],
    
    api: localThreadsApi({ request: async (_method, route, body) => { uploads.push({ route, body }); return { syncedAt: new Date().toISOString() }; } }, { request: async (method, route, body, options) => { if (method === "GET") return { enabled: true }; calls.push({ body, options }); return { sessionId: `sess_${calls.length}`, playgroundId: `thread_${calls.length}` }; } }),
  });
  sync.running = true;
  return { sync, calls, home, uploads };
}

test("a changed native child resolves its older parent first and inherits app workspace with terminal sync off", async (t) => {
  const { sync, calls, home, uploads } = fixture(t);
  const entries = discover({ home, env: {}, includeChildren: true });
  await sync.process(entries.filter((entry) => entry.sourceKind === "subagent"));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.sourceSessionId, "parent");
  assert.equal(calls[1].body.sourceSessionId, "parent/agent-child");
  assert.equal(calls[1].body.parentSourceSessionId, "parent");
  assert.equal(calls[1].body.origin, "app");
  assert.equal(calls[1].body.title, "Owned fixture prompt");
  assert.notEqual(calls[1].body.title, calls[0].body.title);
  assert.equal(calls[1].options.workspace, "team-a");
  assert.equal(sync.state.sources["claude_code:parent/agent-child"].sessionId, "sess_2");
  assert.equal(uploads.filter((upload) => upload.route === "/sessions/sess_2/mirror").length, 1);
  assert.equal(uploads.find((upload) => upload.route === "/sessions/sess_2/mirror").body.messages.length, 1);
  delete sync.state.sources["claude_code:parent/agent-child"].parentKey;
  await sync.process(entries.filter((entry) => entry.sourceKind === "subagent"));
  assert.equal(calls.length, 3, "a pre-lineage child mirror repairs its parent binding even with no new native bytes");
  assert.equal(calls[2].body.parentSourceSessionId, "parent");
});

test("a child opens in the workspace its parent landed in, not the one the parent's setting names", async (t) => {
  const { sync, calls, home } = fixture(t);
  const entries = discover({ home, env: {}, includeChildren: true });
  await sync.process(entries.filter((entry) => entry.sourceKind !== "subagent"));
  assert.equal(calls.length, 1);
  sync.state.sources["claude_code:parent"].workspace = "home-slug";
  await sync.process(entries.filter((entry) => entry.sourceKind === "subagent"));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.parentSourceSessionId, "parent");
  assert.equal(calls[1].options.workspace, "home-slug");
  assert.equal(sync.state.sources["claude_code:parent/agent-child"].syncKey, "team-a");
});

test("excluded parents keep their child records on this Mac", async (t) => {
  const { sync, calls, home } = fixture(t, ["claude_code:parent"]);
  await sync.process(discover({ home, env: {}, includeChildren: true }));
  assert.equal(calls.length, 0);
});


test("app children sync with their old parent regardless of Terminal backfill age", async (t) => {
  const { sync, calls, home } = fixture(t);
  for (const entry of discover({ home, env: {}, includeChildren: true })) fs.utimesSync(entry.file, 1, 1);
  sync.settings.read = () => ({ localSync: { terminal: false, backfillDays: 0 } });
  await sync.sweep(true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.parentSourceSessionId, "parent");
});

test("a chat that just finished syncs during a long first backfill, not after it", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "native-sync-urgent-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const write = (id) => {
    const file = path.join(home, ".claude/projects/project", `${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: id, cwd: "/fixture/project", message: { content: `prompt ${id}` } }) + "\n");
  };
  for (let index = 0; index < 6; index += 1) write(`terminal-${index}`);
  const opened = [];
  let finishApp;
  const sync = new LocalSync({ home, env: {}, dataDir: path.join(home, "app"), machine: "Fixture Mac", workspace: () => "",
    settings: { read: () => ({}) },
    localChats: () => [{ cliSessionId: "app-chat", workspace: "", title: "Just used" }],
    api: localThreadsApi({ request: async () => ({ syncedAt: new Date().toISOString() }) }, { request: async (method, _route, body) => {
      if (method === "GET") return { enabled: true };
      opened.push(body.sourceSessionId);
      if (opened.length === 1) { write("app-chat"); finishApp = sync.chatFinished({ agent: "claude_code", cliSessionId: "app-chat" }); }
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { sessionId: `sess_${opened.length}`, playgroundId: `thread_${opened.length}` };
    } }),
  });
  sync.running = true;
  await sync.process(discover({ home, env: {}, includeChildren: true }).filter((entry) => entry.sessionId !== "app-chat"));
  await finishApp;
  assert.equal(opened.length, 7);
  assert.equal(opened.indexOf("app-chat"), 1, "the chat the person just used goes next, ahead of the rest of the backfill");
});

test("a long first backfill keeps what it already sent on disk while it runs", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "native-sync-progress-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (let index = 0; index < 4; index += 1) {
    const file = path.join(home, ".claude/projects/project", `terminal-${index}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: `u${index}`, cwd: "/fixture/project", message: { content: `prompt ${index}` } }) + "\n");
  }
  let clock = 0;
  let onDisk = null;
  const dataDir = path.join(home, "app");
  const sync = new LocalSync({ home, env: {}, dataDir, machine: "Fixture Mac", workspace: () => "", now: () => clock,
    settings: { read: () => ({}) },
    api: localThreadsApi({ request: async () => ({ syncedAt: new Date().toISOString() }) }, { request: async (method) => {
      if (method === "GET") return { enabled: true };
      clock += 10_000;
      if (clock === 30_000) onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, "local-sync.json"), "utf8"));
      return { sessionId: `sess_${clock}`, playgroundId: `thread_${clock}` };
    } }),
  });
  sync.running = true;
  await sync.process(discover({ home, env: {}, includeChildren: true }));
  assert.ok(onDisk, "the state file exists before the pass ends");
  assert.equal(Object.values(onDisk.sources).filter((source) => source.sessionId).length, 2, "a quit now would keep the two chats already sent");
});

test("an app turn finishing syncs its recorded child immediately", async (t) => {
  const { sync, calls, uploads } = fixture(t);
  await sync.chatFinished({ agent: "claude_code", cliSessionId: "parent" });
  assert.equal(calls.length, 2);
  assert.equal(uploads.find(upload => upload.route === "/sessions/sess_2/mirror").body.messages.length, 1);
});


test("retry restores an evicted native ancestor before syncing a nested Codex child", async (t) => {
  const { sync, calls, home, uploads } = fixture(t);
  sync.localChats = () => [{ cliSessionId: "codex-root", agent: "codex", workspace: "team-a" }];
  for (const [id, parent] of [["codex-root", null], ["codex-child", "codex-root"], ["codex-grandchild", "codex-child"]]) {
    const file = path.join(home, ".codex/sessions", `rollout-${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      { type: "session_meta", payload: { id, cwd: "/fixture/project", ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent } } } } : {}) } },
      { type: "response_item", timestamp: "2026-10-27T00:00:00.000Z", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `Owned ${id}` }] } },
    ].map(record => JSON.stringify(record)).join("\n") + "\n");
  }
  const found = discover({ home, env: {}, includeChildren: true }).filter(entry => entry.harness === "codex");
  await sync.process(found.filter(entry => entry.sessionId === "codex-grandchild"));
  assert.equal(calls.length, 3);
  sync.readers.delete("codex:codex-root");
  sync.readers.delete("codex:codex-child");
  const child = found.find(entry => entry.sessionId === "codex-grandchild");
  fs.appendFileSync(child.file, JSON.stringify({ type: "response_item", timestamp: "2026-10-27T00:00:01.000Z", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Owned retry prompt" }] } }) + "\n");
  await sync.process([], [child.key]);
  assert.ok(sync.readers.has("codex:codex-root"));
  assert.ok(sync.readers.has("codex:codex-child"));
  assert.equal(uploads.filter(upload => upload.route === "/sessions/sess_3/mirror").length, 2);
});

test("excluding a native root during child admission prevents every descendant upload", async (t) => {
  const { sync, home, uploads } = fixture(t);
  sync.localChats = () => [{ cliSessionId: "codex-root", agent: "codex", workspace: "team-a" }];
  for (const [id, parent] of [["codex-root", null], ["codex-child", "codex-root"], ["codex-grandchild", "codex-child"]]) {
    const file = path.join(home, ".codex/sessions", `rollout-${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      { type: "session_meta", payload: { id, cwd: "/fixture/project", ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent } } } } : {}) } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `Owned ${id}` }] } },
    ].map(record => JSON.stringify(record)).join("\n") + "\n");
  }
  const request = sync.api.local.request;
  sync.api.local.request = async (...args) => {
    const answer = await request(...args);
    if (args[2]?.sourceSessionId === "codex-grandchild") sync.settings.read = () => ({ localSync: { terminal: false, excludedChats: ["codex:codex-root"] } });
    return answer;
  };
  await sync.process(discover({ home, env: {}, includeChildren: true }).filter(entry => entry.sessionId === "codex-grandchild"));
  assert.equal(uploads.filter(upload => upload.route === "/sessions/sess_3/mirror").length, 0);
});

test("an account replacement during child admission cannot upload the old account's native messages", async (t) => {
  const { sync, home, uploads } = fixture(t);
  const request = sync.api.local.request;
  sync.api.local.request = async (...args) => {
    const answer = await request(...args);
    if (args[2]?.parentSourceSessionId) { sync.signedOut(); sync.running = true; }
    return answer;
  };
  await sync.process(discover({ home, env: {}, includeChildren: true }));
  assert.equal(uploads.filter(upload => upload.route === "/sessions/sess_2/mirror").length, 0);
  assert.deepEqual(sync.state.sources, {});
});


test("account replacement during mirror upload cannot queue the old account's working folder", async (t) => {
  const { sync, home } = fixture(t);
  const folders = [];
  sync.onTurnSynced = value => folders.push(value);
  sync.api.request = async () => { sync.signedOut(); sync.running = true; return { syncedAt: new Date().toISOString() }; };
  await sync.process(discover({ home, env: {}, includeChildren: true }).filter(entry => entry.sessionId === "parent"));
  assert.deepEqual(folders, []);
  assert.deepEqual(sync.state.sources, {});
});

test("a native terminal receipt arriving after the text syncs even with no changed message", async (t) => {
  const { sync, home, uploads } = fixture(t);
  const entries = discover({ home, env: {}, includeChildren: true }).filter(entry => entry.sourceKind === "subagent");
  await sync.process(entries);
  assert.equal(uploads.at(-1).body.recorded_state, "working");
  const file = entries[0].file;
  fs.appendFileSync(file, JSON.stringify({ type: "result", subtype: "success", is_error: false, isSidechain: true }) + "\n");
  await sync.process(entries);
  assert.equal(uploads.at(-1).body.recorded_state, "completed");
  assert.equal(uploads.at(-1).body.messages.length, 0);
  const count = uploads.length;
  await sync.process(entries);
  assert.equal(uploads.length, count, "an unchanged receipt is not repeatedly uploaded");
});

test("a completed native transcript publishes its receipt only with the last message batch", async (t) => {
  const { sync, home, uploads } = fixture(t);
  const entry = discover({ home, env: {}, includeChildren: true }).find(entry => entry.sourceKind === "subagent");
  const records = [];
  for (let i = 0; i < 205; i++) records.push({ type: i % 2 ? "assistant" : "user", uuid: `batch-${i}`, isSidechain: true, message: { content: i % 2 ? [{ type: "text", text: `Owned answer ${i}` }] : `Owned prompt ${i}` } });
  records.push({ type: "result", subtype: "success", is_error: false, isSidechain: true });
  fs.writeFileSync(entry.file, records.map(record => JSON.stringify(record)).join("\n") + "\n");
  await sync.process([entry]);
  const child = uploads.filter(upload => upload.route === "/sessions/sess_2/mirror");
  assert.equal(child.length, 3);
  assert.deepEqual(child.map(upload => upload.body.recorded_state), ["unknown", "unknown", "completed"]);
  assert.equal(child.reduce((total, upload) => total + upload.body.messages.length, 0), 205);
});
});

coreGroup("local-sync-host-scope", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalSync } = require("../src/main/local-sync");
const { TranscriptReader } = require("../src/main/local-transcripts");

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(t, override = {}, projectAtRepo = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "local-sync-host-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folder = projectAtRepo ? fs.mkdtempSync(path.join(__dirname, ".sync-host-project-")) : path.join(home, "project-a"), other = path.join(home, "project-b");
  if (projectAtRepo) t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  else fs.mkdirSync(folder);
  fs.mkdirSync(other);
  const calls = [], chats = [], settings = { localSync: { terminal: false } };
  let valid = true;
  const opts = { isCurrent: () => valid, authorization: { workspace: "workspace-a" },
    destinationAllowed: value => value === "workspace-a", pathAllowed: value => value === folder,
    folderRoots: [folder], context: { workspace: "workspace-a", bearerToken: "captured-a", generation: 7 } };
  const sync = new LocalSync({ home, env: {}, dataDir: path.join(home, "app"), workspace: () => "sidebar-b", localChats: () => chats,
    settings: { read: () => settings, write: patch => Object.assign(settings, patch) },
    api: localThreadsApi({ request: async (method, route, body, context) => { calls.push({ method, route, body, context }); return { syncedAt: "2026-10-29T00:00:00Z" }; } }, { request: async (method, route, body, context) => { calls.push({ method, route, body, context }); return method === "GET" ? { enabled: true } : { sessionId: `session-${calls.length}`, workspace: context.workspace }; } }),
    
    watch() { throw new Error("Host sync must not start global watchers"); }, log() {}, ...override });
  function add(id, workspace, cwd = folder, count = 1) {
    const file = path.join(home, ".claude/projects/fixture", `${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Array.from({ length: count }, (_, i) => JSON.stringify({ type: "user", uuid: `${id}-${i}`, cwd, message: { content: `prompt ${id} ${i}` } })).join("\n") + "\n");
    if (workspace !== undefined) chats.push({ cliSessionId: id, agent: "claude_code", workspace, title: id });
    return file;
  }
  return { home, folder, other, sync, opts, calls, chats, settings, add, revoke: () => { valid = false; } };
}

test("host sync runs the existing worker only for matching workspace and real authorized project", async t => {
  const f = fixture(t);
  f.add("owned", "workspace-a"); f.add("other-workspace", "workspace-b"); f.add("other-folder", "workspace-a", f.other);
  const status = await f.sync.syncNow(f.opts);
  assert.equal(status.workspace, "workspace-a");
  assert.equal(status.synced, 1);
  assert.equal(f.sync.running, false);
  assert.deepEqual(f.calls.filter(call => call.method === "POST").map(call => call.body.sourceSessionId), ["owned"]);
  assert.equal(f.calls.filter(call => call.method === "PUT").length, 1);
  for (const call of f.calls) assert.deepEqual(call.context, call.method === "GET" ? f.opts.context : { ...f.opts.context, background: true });
  assert.deepEqual(status.folders, ["~/project-a"]);
  assert.equal(Object.hasOwn(status, "cloudCopy"), false);
  assert.equal(Object.hasOwn(status, "off"), false);
});

test("revocation during transcript read blocks thread creation and upload", async t => {
  const f = fixture(t); f.add("owned", "workspace-a");
  const entered = deferred(), release = deferred(), read = TranscriptReader.prototype.readAsync;
  t.mock.method(TranscriptReader.prototype, "readAsync", async function (...args) { entered.resolve(); await release.promise; return read.apply(this, args); });
  const pending = f.sync.syncNow(f.opts);
  await entered.promise; f.revoke(); release.resolve();
  await assert.rejects(pending, error => error.code === "required_action");
  assert.deepEqual(f.calls.map(call => call.method), ["GET"]);
});

test("revocation while a thread is opening prevents the next mirror write", async t => {
  const f = fixture(t); f.add("owned", "workspace-a");
  const entered = deferred(), release = deferred(), request = f.sync.api.local.request;
  f.sync.api.local.request = async (...args) => { const result = await request(...args); if (args[0] === "POST") { entered.resolve(); await release.promise; } return result; };
  const pending = f.sync.syncNow(f.opts);
  await entered.promise; f.revoke(); release.resolve();
  const result = await pending;
  assert.equal(result.committed, true);
  assert.equal(result.receipt.status, "partially_synced");
  assert.equal(result.receipt.operations[0].status, "thread_opened");
  assert.deepEqual(f.calls.map(call => call.method), ["GET", "POST"]);
});

test("a held mirror write cannot trigger another batch after revocation", async t => {
  const f = fixture(t); f.add("owned", "workspace-a", f.folder, 250);
  const entered = deferred(), release = deferred(), request = f.sync.api.request;
  f.sync.api.request = async (...args) => { const result = await request(...args); if (args[0] === "PUT") { entered.resolve(); await release.promise; } return result; };
  const pending = f.sync.syncNow(f.opts);
  await entered.promise; f.revoke(); release.resolve();
  const result = await pending;
  assert.equal(result.committed, true);
  assert.equal(result.syncedNow, false);
  assert.equal(result.receipt.operations.at(-1).status, "messages_synced");
  assert.equal(f.calls.filter(call => call.method === "PUT").length, 1);
});

test("host queued behind the background worker rechecks authorization and never restarts the service", async t => {
  const f = fixture(t); f.add("owned", "workspace-a");
  const hold = deferred(); f.sync.processing = hold.promise;
  const pending = f.sync.syncNow(f.opts);
  f.revoke(); f.sync.processing = null; hold.resolve();
  await assert.rejects(pending, error => error.code === "required_action");
  assert.deepEqual(f.calls, []);
  assert.equal(f.sync.running, false);
});

test("unknown Terminal destination never borrows the sidebar workspace", async t => {
  const f = fixture(t); f.add("terminal", undefined);
  f.settings.localSync.terminal = true;
  await f.sync.syncNow(f.opts);
  assert.equal(f.calls.some(call => call.method === "POST"), false);
  f.settings.localSync.terminalWorkspace = "workspace-a";
  await f.sync.syncNow(f.opts);
  assert.equal(f.calls.filter(call => call.method === "POST").length, 1);
});

test("scoped status excludes other workspaces and folders without leaking global failures", t => {
  const f = fixture(t);
  f.sync.state.sources = {
    a: { workspace: "workspace-a", sessionId: "a", folder: "~/project-a", syncedAt: "2026-10-28", title: "owned" },
    b: { workspace: "workspace-b", sessionId: "b", folder: "~/project-a", title: "secret-other-workspace", lastFailure: { code: "secret" } },
    c: { workspace: "workspace-a", sessionId: "c", folder: "~/project-b", title: "secret-other-folder" },
    missing: { sessionId: "d", folder: "~/project-a", title: "unknown" },
  };
  f.sync.lastError = "global secret";
  const status = f.sync.status(f.opts);
  assert.equal(status.synced, 1);
  assert.equal(JSON.stringify(status).includes("secret"), false);
  f.revoke(); assert.throws(() => f.sync.status(f.opts), error => error.code === "required_action");
});

test("host configuration persists a truthful receipt when subsequent sync is revoked", async t => {
  const f = fixture(t);
  const request = f.sync.api.local.request;
  f.sync.api.local.request = async (...args) => { const result = await request(...args); f.revoke(); return result; };
  const result = await f.sync.configure({ workspace: "workspace-a", enabled: true }, f.opts);
  assert.equal(result.saved, true);
  assert.equal(result.syncedNow, false);
  assert.equal(result.committed, true);
  assert.match(result.error, /authorization changed/i);
  assert.equal(f.sync.running, false);
  assert.equal(f.settings.localSync.off.includes("workspace-a"), false);
});

test("host configuration cannot change another workspace or global sync preferences", t => {
  const f = fixture(t);
  for (const change of [{ workspace: "workspace-b", enabled: true }, { terminalWorkspace: "workspace-b" }, { terminalWorkspace: "workspace-a" }, { terminal: true }, { off: ["workspace-b"] }]) {
    assert.throws(() => f.sync.configure(change, f.opts), error => error.code === "required_action");
  }
  assert.deepEqual(f.settings.localSync, { terminal: false });
});

test("host sync persists its renewal requirement before the first network mutation", async t => {
  const f = fixture(t); f.add("owned", "workspace-a");
  const entered = deferred(), release = deferred(), request = f.sync.api.local.request;
  f.sync.api.local.request = async (...args) => {
    if (args[0] === "POST") { entered.resolve(); await release.promise; }
    return request(...args);
  };
  const pending = f.sync.syncNow(f.opts);
  await entered.promise;
  try {
    const saved = JSON.parse(fs.readFileSync(f.sync.stateFile, "utf8"));
    assert.equal(saved.sources["claude_code:owned"].hostAuthorizationRequired, true);
    assert.equal(fs.statSync(f.sync.stateFile).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(f.sync.stateFile, "utf8").includes("captured-a"), false);
  } finally { release.resolve(); }
  await pending;
});

test("a failed durable authorization marker prevents all host sync mutations", async t => {
  const f = fixture(t); f.add("owned", "workspace-a");
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (source, target) => {
    if (target === f.sync.stateFile) throw new Error("fixture persistence unavailable");
    return rename(source, target);
  });
  await assert.rejects(f.sync.syncNow(f.opts), /fixture persistence unavailable/);
  assert.equal(f.calls.some(call => call.method === "POST" || call.method === "PUT"), false);
});

test("a partially admitted host sync cannot resume as UI-owned after restart without renewed authorization", async t => {
  const f = fixture(t); f.add("owned", "workspace-a");
  const request = f.sync.api.local.request;
  f.sync.api.local.request = async (...args) => { const result = await request(...args); if (args[0] === "POST") f.revoke(); return result; };
  const partial = await f.sync.syncNow(f.opts);
  assert.equal(partial.committed, true);
  assert.equal(f.sync.state.sources["claude_code:owned"].hostAuthorizationRequired, true);
  const calls = [];
  const restarted = new LocalSync({ home: f.home, env: {}, dataDir: path.join(f.home, "app"), workspace: () => "workspace-a", localChats: () => f.chats,
    settings: f.sync.settings, api: localThreadsApi({ request: async (...args) => { calls.push(args); return {}; } }, { request: async (...args) => { calls.push(args); return { enabled: true }; } }),
    log() {} });
  restarted.running = true;
  await restarted.sweep(true);
  assert.equal(calls.some(args => args[0] === "POST" || args[0] === "PUT"), false);
  assert.equal(restarted.state.sources["claude_code:owned"].hostAuthorizationRequired, true);
  const renewed = { ...f.opts, isCurrent: () => true };
  await restarted.syncNow(renewed);
  assert.equal(calls.filter(args => args[0] === "PUT").length, 1);
  assert.equal(restarted.state.sources["claude_code:owned"].hostAuthorizationRequired, undefined);
});


test("LocalSync awaits the real EnvironmentMirror checkpoint and folder writers under the same captured scope", async t => {
  const { EnvironmentMirror } = require("../src/main/environment-mirror");
  const f = fixture(t, {}, true);
  const transcript = f.add("owned", "workspace-a");
  fs.appendFileSync(transcript, JSON.stringify({ type: "result", subtype: "success", is_error: false }) + "\n");
  fs.writeFileSync(path.join(f.folder, "source.txt"), "owned project content");
  const calls = [], chunks = [];
  const api = { request: async (method, route, body, context) => {
    calls.push({ method, route, body, context });
    if (route === "/files/uploads") return { id: `upload-${calls.length}`, upload_url: "https://storage.test/upload", chunk_size: 10000000 };
    if (route.endsWith("/complete")) return { id: `file-${calls.length}` };
    return { syncedAt: "2026-10-29T00:00:00Z", sha256: "stored" };
  } };
  f.sync.api = localThreadsApi(api, f.sync.api.local);
  const mirror = new EnvironmentMirror({ api, home: f.home, env: {}, dataDir: path.join(f.home, "mirror"), tmpdir: f.home,
    collectExtras: async () => ({ entries: [], signature: "" }),
    fetch: async (_url, init) => { chunks.push(init.body.length); return { status: 200, headers: { get: () => null } }; }, log() {} });
  f.sync.onTurnSynced = (turn, options) => mirror.schedule(turn, options);
  const options = { ...f.opts, pathAllowed: file => file === f.folder || file.startsWith(f.folder + path.sep) };
  const result = await f.sync.syncNow(options);
  assert.equal(result.committed, true);
  assert.equal(result.receipt.status, "synced");
  assert.equal(calls.filter(call => call.route.endsWith("/mirror/checkpoint")).length, 1);
  assert.equal(calls.filter(call => call.route.endsWith("/mirror/environment")).length, 1);
  assert.equal(chunks.length, 2);
  for (const call of calls) {
    assert.equal(call.context.bearerToken, "captured-a");
    assert.equal(call.context.workspace, call.route.startsWith("/files/uploads") ? null : "workspace-a");
  }
  assert.deepEqual(result.receipt.operations.map(item => item.status), ["thread_opened", "messages_synced", "checkpoint_stored", "folder_stored"]);
  assert.equal(f.sync.running, false);
});


test("the legacy queue entry cannot discard supplied host authorization and drain global sources", async t => {
  const f = fixture(t);
  f.add("owned", "workspace-a"); f.add("other", "workspace-b");
  await f.sync.queueAll(f.opts);
  assert.deepEqual(f.calls.filter(call => call.method === "POST").map(call => call.body.sourceSessionId), ["owned"]);
  assert.equal(f.sync.running, false);
});

test("owner administration configures global sync through the original worker with actual destinations", async t => {
  const f = fixture(t);
  const effects = [];
  const options = { ...f.opts, ownerAdministration: true,
    authorization: { ...f.opts.authorization, authority: "owner-administration" },
    destinationAllowed: value => ["workspace-a", "sidebar-b"].includes(value) };
  t.mock.method(f.sync, "start", () => { effects.push("start"); });
  t.mock.method(f.sync, "queueAll", async (...args) => { assert.deepEqual(args, []); effects.push("queueAll"); });
  const result = await f.sync.configure({ terminal: true, cloudFolders: false, terminalWorkspace: null,
    excludedFolders: [f.other], excludedChats: ["claude_code:old"], backfillDays: 90 }, options);
  assert.equal(result.committed, true);
  assert.equal(result.saved, true);
  assert.equal(result.syncedNow, true);
  assert.deepEqual(effects, ["start", "queueAll"]);
  assert.deepEqual(f.settings.localSync, { off: [], terminal: true, cloudFolders: false, terminalWorkspace: "workspace-a",
    excludedFolders: [f.other], excludedChats: ["claude_code:old"], backfillDays: 90 });
});

test("task arguments and a delegated envelope cannot promote global sync authority", t => {
  const f = fixture(t);
  for (const [patch, opts] of [
    [{ terminal: true, ownerAdministration: true }, f.opts],
    [{ terminal: true }, { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "delegated" } }],
    [{ terminal: true }, { ...f.opts, authorization: { ...f.opts.authorization, authority: "owner-administration" } }],
  ]) assert.throws(() => f.sync.configure(patch, opts), error => error.code === "required_action");
  assert.deepEqual(f.settings.localSync, { terminal: false });
});

test("global configuration validates fields and explicit or implicit worker destinations before writing", t => {
  const f = fixture(t);
  const opts = { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "owner-administration" } };
  for (const patch of [{ terminal: true }, { terminalWorkspace: "workspace-b" }, { off: ["workspace-b"] }]) {
    assert.throws(() => f.sync.configure(patch, opts), error => error.code === "required_action");
  }
  for (const patch of [{ terminal: "true" }, { excludedChats: [1] }, { backfillDays: -1 }, { arbitrary: true }, []]) {
    assert.throws(() => f.sync.configure(patch, opts), error => error.code === "invalid_request");
  }
  f.sync.state.sources.elsewhere = { workspace: "workspace-b", sessionId: "owned" };
  assert.throws(() => f.sync.configure({ cloudFolders: true }, opts), error => error.code === "required_action");
  assert.deepEqual(f.settings.localSync, { terminal: false });
});

test("owner configuration cannot mutate after revocation and retains receipt after committed effects fail", async t => {
  const f = fixture(t);
  const opts = { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "owner-administration" } };
  f.revoke();
  assert.throws(() => f.sync.configure({ backfillDays: 60 }, opts), error => error.code === "required_action");
  assert.deepEqual(f.settings.localSync, { terminal: false });
  const effects = [];
  const live = { ...opts, isCurrent: () => true };
  t.mock.method(f.sync, "start", () => { effects.push("start"); throw new Error("watch failed"); });
  t.mock.method(f.sync, "queueAll", () => { effects.push("queueAll"); });
  const result = await f.sync.configure({ backfillDays: 60 }, live);
  assert.equal(f.settings.localSync.backfillDays, 60);
  assert.equal(result.committed, true);
  assert.equal(result.saved, true);
  assert.equal(result.syncedNow, false);
  assert.match(result.error, /watch failed/);
  assert.deepEqual(effects, ["start"]);
});

test("owner administration rechecks between effects while UI configuration remains unchanged", async t => {
  const f = fixture(t), effects = [];
  const opts = { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "owner-administration" } };
  t.mock.method(f.sync, "start", () => { effects.push("start"); f.revoke(); });
  t.mock.method(f.sync, "queueAll", () => { effects.push("queueAll"); });
  const result = await f.sync.configure({ cloudFolders: false }, opts);
  assert.equal(result.committed, true);
  assert.equal(result.syncedNow, false);
  assert.deepEqual(effects, ["start"]);
  effects.length = 0;
  const ui = f.sync.configure({ terminal: true, backfillDays: 14 });
  assert.equal(ui.terminal, true);
  assert.deepEqual(effects, ["start", "queueAll"]);
});


test("owner explicit null Terminal destination binds the operation workspace instead of sidebar", async t => {
  const f = fixture(t);
  const opts = { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "owner-administration" } };
  t.mock.method(f.sync, "start", () => {});
  t.mock.method(f.sync, "queueAll", async () => {});
  const result = await f.sync.configure({ terminal: true, terminalWorkspace: null }, opts);
  assert.equal(result.saved, true);
  assert.equal(f.settings.localSync.terminalWorkspace, "workspace-a");
});

test("global worker completion cannot announce success after owner authorization changes", async t => {
  const f = fixture(t), entered = deferred(), release = deferred(), announced = [];
  const opts = { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "owner-administration" } };
  t.mock.method(f.sync, "start", () => {});
  t.mock.method(f.sync, "queueAll", async () => { entered.resolve(); await release.promise; });
  t.mock.method(f.sync, "onChange", value => announced.push(value));
  const pending = f.sync.configure({ backfillDays: 7 }, opts);
  await entered.promise;
  f.revoke(); release.resolve();
  const result = await pending;
  assert.equal(result.committed, true);
  assert.equal(result.syncedNow, false);
  assert.equal(f.settings.localSync.backfillDays, 7);
  assert.deepEqual(announced, []);
});

test("global administration checks legacy app chats' implicit workspace even with Terminal disabled", t => {
  const f = fixture(t);
  f.chats.push({ cliSessionId: "legacy", agent: "claude_code" });
  const opts = { ...f.opts, ownerAdministration: true, authorization: { ...f.opts.authorization, authority: "owner-administration" } };
  assert.throws(() => f.sync.configure({ cloudFolders: false }, opts), error => error.code === "required_action");
  assert.deepEqual(f.settings.localSync, { terminal: false });
});

test("an explicit app chat sync reads only its native transcript and never discovers unrelated traces", async t => {
  const f = fixture(t);
  const selected = f.add('owned', 'workspace-a');
  const canonical = path.join(f.home, '.claude/projects', f.folder.replace(/[^a-zA-Z0-9]/g, '-'), 'owned.jsonl');
  fs.mkdirSync(path.dirname(canonical), { recursive: true }); fs.renameSync(selected, canonical);
  Object.assign(f.chats[0], { chatId: 'selected-chat', folder: f.folder });
  const unrelated = f.add('unrelated', 'workspace-a');
  Object.assign(f.chats[1], { chatId: 'unrelated-chat', folder: f.folder });
  const opened = [], open = fs.openSync, readdir = fs.readdirSync;
  t.mock.method(fs, 'openSync', function (file, ...args) {
    if (String(file).endsWith('.jsonl')) { opened.push(String(file)); assert.equal(file, canonical, 'must never open another transcript'); }
    return open.call(this, file, ...args);
  });
  t.mock.method(fs, 'readdirSync', function (folder, ...args) {
    assert.notEqual(folder, path.join(f.home, '.claude/projects'), 'must not enumerate all Claude projects');
    assert.ok(!String(folder).includes('.codex'), 'must not discover Codex at all');
    return readdir.call(this, folder, ...args);
  });
  const result = await f.sync.syncNow({ ...f.opts, chatId: 'selected-chat' });
  assert.equal(result.synced, 1);
  assert.ok(opened.length >= 2);
  assert.deepEqual(f.calls.filter(call => call.method === 'POST').map(call => call.body.sourceSessionId), ['owned']);
  assert.equal(f.sync.readers.has('claude_code:unrelated'), false);
  assert.ok(fs.existsSync(unrelated));
});

test("explicit chat selection denies wrong identity, missing id, folder and saved workspace before transcript access", async t => {
  const f = fixture(t); f.add('owned', 'workspace-a'); Object.assign(f.chats[0], { chatId: 'selected-chat', folder: f.folder });
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function (file, ...args) { assert.ok(!String(file).endsWith('.jsonl'), 'must deny before reading any native transcript'); return open.call(this, file, ...args); });
  for (const options of [{ ...f.opts, chatId: 'missing' }, { ...f.opts, chatId: '' }, { ...f.opts, chatId: 'selected-chat', pathAllowed: () => false }, { ...f.opts, chatId: 'selected-chat', context: { ...f.opts.context, workspace: 'workspace-b' } }, { ...f.opts, chatId: 'selected-chat', isCurrent: () => false }]) await assert.rejects(f.sync.syncNow(options), error => ['required_action'].includes(error.code));
  f.sync.state.sources['claude_code:owned'] = { sessionId: 'saved-wrong-workspace', workspace: 'workspace-b', sent: {} };
  await assert.rejects(f.sync.syncNow({ ...f.opts, chatId: 'selected-chat' }), { code: 'required_action' });
  assert.equal(f.calls.length, 0);
});

function selectOwnedChat(f) {
  const original = f.add('owned', 'workspace-a');
  const file = path.join(f.home, '.claude/projects', f.folder.replace(/[^a-zA-Z0-9]/g, '-'), 'owned.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.renameSync(original, file);
  Object.assign(f.chats[0], { chatId: 'selected-chat', folder: f.folder });
  return file;
}

test('a selected chat syncs once with background off and leaves all background settings unchanged', async t => {
  const copies = [];
  const f = fixture(t, { onTurnSynced: async (turn, options) => { copies.push({ turn, include: options.includeLocalServices }); if (options.includeLocalServices) options.receipts.push({ status: 'folder_stored', sessionId: turn.sessionId }); } });
  selectOwnedChat(f);
  f.settings.localSync = { offByDefault: true, on: [], off: ['workspace-a'], terminal: false, cloudFolders: true };
  const before = JSON.stringify(f.settings);
  const result = await f.sync.syncNow({ ...f.opts, chatId: 'selected-chat' });
  assert.equal(result.mode, 'once'); assert.equal(result.targetChatId, 'selected-chat');
  assert.equal(result.backgroundSyncEnabled, false); assert.equal(result.receipt.mode, 'once');
  assert.equal(result.synced, 1); assert.equal(JSON.stringify(f.settings), before); assert.equal(f.sync.running, false);
  assert.equal(copies.length, 0);
  const again = await f.sync.syncNow({ ...f.opts, chatId: 'selected-chat', includeLocalServices: true });
  assert.equal(copies.length, 1, 'an explicit export reuses the existing mirror even when messages have not changed');
  assert.equal(copies[0].include, true); assert.ok(again.receipt.operations.some(op => op.status === 'folder_stored'));
  assert.equal(JSON.stringify(f.settings), before); assert.equal(f.calls.filter(c => c.method === 'POST').length, 1);
});

test('selected one-time sync still refuses explicit exclusions, Mac-only mode and signed-out state', async t => {
  for (const kind of ['chat', 'folder', 'mac-only', 'signed-out']) {
    const f = fixture(t, { ...(kind === 'mac-only' ? { macOnly: () => true } : {}), ...(kind === 'signed-out' ? { signedIn: () => false } : {}) });
    selectOwnedChat(f);
    f.settings.localSync = { offByDefault: true, on: [], ...(kind === 'chat' ? { excludedChats: ['claude_code:owned'] } : {}), ...(kind === 'folder' ? { excludedFolders: [f.folder] } : {}) };
    await assert.rejects(f.sync.syncNow({ ...f.opts, chatId: 'selected-chat' }), { code: 'required_action' });
    assert.equal(f.calls.length, 0); assert.equal(f.sync.readers.size, 0);
  }
});

test('selected chat changes and revoked authorization during a held read prevent cloud mutations', async t => {
  for (const kind of ['deleted', 'retargeted', 'revoked']) {
    const f = fixture(t); selectOwnedChat(f);
    const entered = deferred(), release = deferred(), read = TranscriptReader.prototype.readAsync;
    const mock = t.mock.method(TranscriptReader.prototype, 'readAsync', async function (...args) { entered.resolve(); await release.promise; return read.apply(this, args); });
    const pending = f.sync.syncNow({ ...f.opts, chatId: 'selected-chat' });
    await entered.promise;
    if (kind === 'deleted') f.chats.splice(0);
    if (kind === 'retargeted') f.chats[0].cliSessionId = 'another-native-session';
    if (kind === 'revoked') f.revoke();
    release.resolve(); await assert.rejects(pending, { code: 'required_action' });
    assert.deepEqual(f.calls.map(call => call.method), ['GET']);
    mock.mock.restore();
  }
});

test("scoped manual sync discovers and uploads an authorized compressed Codex conversation", async t => {
  const f = fixture(t), id = "11111111-1111-4111-8111-111111111111";
  const file = path.join(f.home, ".codex", "sessions", `rollout-${id}.jsonl.zst`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const records = [{ type: "session_meta", payload: { id, cwd: f.folder } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Synthetic compressed scoped conversation" }] } }];
  fs.writeFileSync(file, require("node:zlib").zstdCompressSync(Buffer.from(records.map(JSON.stringify).join("\n") + "\n")));
  f.chats.push({ cliSessionId: id, agent: "codex", workspace: "workspace-a", title: "Synthetic compressed" });
  const status = await f.sync.syncNow(f.opts);
  assert.equal(status.synced, 1);
  assert.deepEqual(f.calls.filter(call => call.method === "POST").map(call => call.body.sourceSessionId), [id]);
  assert.ok(JSON.stringify(f.calls.filter(call => call.method === "PUT")).includes("Synthetic compressed scoped conversation"));
  assert.equal(f.sync.running, false);
});
});

coreGroup("local-sync-open-thread", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalSync } = require("../src/main/local-sync");

function syncWith(answer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "local-sync-open-"));
  const calls = [];
  const sync = new LocalSync({
    dataDir: dir,
    api: localThreadsApi({ request: async () => ({}), universe: () => null }, { request: async (...args) => { calls.push(args); return answer; } }),
    
    settings: { read: () => ({ localSync: {} }), write: () => {} },
    signedIn: () => true,
    machine: "Studio",
  });
  return { sync, calls, dir };
}

test("a conversation already syncing to another workspace keeps syncing there", async () => {
  const { sync, calls, dir } = syncWith({ sessionId: "sess_original", playgroundId: "pg_original", workspace: "data-business" });
  const source = {};
  await sync.openThread({ harness: "claude_code", sessionId: "cli-1" }, source, { cwd: "/tmp" }, null, "Fix the build", "");
  assert.deepEqual(calls[0].slice(0, 2), ["POST", "/threads/local"]);
  assert.deepEqual(calls[0][3], { workspace: null, background: true });
  assert.deepEqual(source, { sessionId: "sess_original", playgroundId: "pg_original", workspace: "data-business", syncKey: "", origin: "terminal" });
  fs.rmSync(dir, { recursive: true });
});

test("a new copy syncs to the workspace it was opened in", async () => {
  const { sync, dir } = syncWith({ sessionId: "sess_new", playgroundId: "pg_new" });
  const source = {};
  await sync.openThread({ harness: "codex", sessionId: "cli-2" }, source, { cwd: "/tmp" }, { chatId: "c1" }, "Tidy", "agentsky-29b2");
  assert.deepEqual(source, { sessionId: "sess_new", playgroundId: "pg_new", workspace: "agentsky-29b2", syncKey: "agentsky-29b2", origin: "app" });
  fs.rmSync(dir, { recursive: true });
});

test("a chat started from elsewhere names its start request when its copy is first made, and no other create does", async () => {
  const { sync, calls, dir } = syncWith({ sessionId: "sess_new", playgroundId: "pg_new" });
  try {
    const source = {};
    await sync.openThread({ harness: "claude_code", sessionId: "cli-3" }, source, { cwd: "/tmp" }, { chatId: "c3", startRequestId: "req-sky-1" }, "From Sky", "");
    assert.equal(calls[0][2].startRequestId, "req-sky-1");
    await sync.openThread({ harness: "claude_code", sessionId: "cli-3" }, source, { cwd: "/tmp" }, { chatId: "c3", startRequestId: "req-sky-1" }, "From Sky", "");
    assert.equal("startRequestId" in calls[1][2], false, "a later create of the same copy does not repeat it");
    await sync.openThread({ harness: "claude_code", sessionId: "cli-4" }, {}, { cwd: "/tmp" }, { chatId: "c4" }, "Typed here", "");
    assert.equal("startRequestId" in calls[2][2], false);
    await sync.openThread({ harness: "claude_code", sessionId: "cli-5" }, {}, { cwd: "/tmp" }, { chatId: "c5", startRequestId: "r".repeat(300) }, "Long", "");
    assert.equal(calls[3][2].startRequestId.length, 200);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test("native children send their exact parent identity with the same machine and workspace", async () => {
  const { sync, calls, dir } = syncWith({ sessionId: "sess_child", playgroundId: "pg_child" });
  try {
    await sync.openThread({ harness: "claude_code", sessionId: "parent/agent-1", parentCliSessionId: "parent", parentEngine: "claude_code", sourceKind: "subagent" }, {}, {}, null, "Child", "team-a");
    assert.equal(calls[0][2].parentSourceSessionId, "parent");
    assert.equal(calls[0][2].parentHarness, "claude_code");
    assert.equal(calls[0][2].machine, "Studio");
    assert.equal(calls[0][3].workspace, "team-a");
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test("provenance-only corrections change the mirror hash", () => {
  const { hashOf } = require("../src/main/local-sync");
  const message = { role: "user", parts: [{ type: "text", text: "same prompt" }] };
  assert.notEqual(hashOf(message, { n: 1, prompt: "same prompt", agent: "codex", startedAt: "2026-10-27T00:00:00.000Z" }), hashOf(message, { n: 2, prompt: "same prompt", agent: "codex", startedAt: "2026-10-27T00:00:00.000Z" }));
});
});

coreGroup("local-sync-responsiveness", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { LocalSync } = require("../src/main/local-sync");
const { TranscriptReader, discover } = require("../src/main/local-transcripts");

function fixture(t, options = {}, chats = []) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sync-responsive-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const calls = [], reads = [];
  let stored = { terminal: true, ...options }, watches = 0;
  const make = () => new LocalSync({ home, env: {}, dataDir: path.join(home, "app"), localChats: () => chats, workspace: () => "allowed",
    settings: { read: () => ({ localSync: stored }), write: patch => { stored = patch.localSync; } },
    watch: () => { watches++; return { close() { watches--; } }; },
    timers: { setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {} },
    
    api: localThreadsApi({ request: async (method, route, body) => { calls.push({ method, route, body }); return { syncedAt: new Date().toISOString() }; } }, { request: async (method, route, body) => { calls.push({ method, route, body }); return method === "GET" ? { enabled: true } : { sessionId: `sess_${calls.length}` }; } }),
  });
  const sync = make();
  for (const method of ["read", "readAsync"]) {
    const original = TranscriptReader.prototype[method];
    if (!original) continue;
    t.mock.method(TranscriptReader.prototype, method, function (...args) { reads.push(path.basename(this.file)); return original.apply(this, args); });
  }
  const write = (name) => {
    const file = path.join(home, ".claude/projects/owned", `${name}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: name, cwd: "/owned/project", isSidechain: name.includes("subagents"), message: { content: "Owned prompt" } }) + "\n");
    return file;
  };
  return { sync, reads, calls, home, write, relaunch: make, watches: () => watches, set: value => { stored = value; } };
}

test("all sync scopes off prevents watchers, discovery reads and API calls, and can reconnect", async (t) => {
  const f = fixture(t, { enabled: false, terminal: false, cloudFolders: false });
  f.write("external");f.sync.start();
  assert.equal(f.sync.running, false);assert.equal(f.watches(), 0);
  f.sync.running = true;await f.sync.sweep(true);await f.sync.drainFiles();
  assert.deepEqual(f.reads, []);assert.deepEqual(f.calls, []);
  f.set({ terminal: true });f.sync.running = false;f.sync.start();await f.sync.sweep(true);
  assert.equal(f.sync.running, true);assert.ok(f.reads.includes("external.jsonl"));assert.ok(f.calls.some(x => x.method === "PUT"));f.sync.stop();
});

test("resetting a stopped or Mac-only sync clears readers without contacting the platform", async (t) => {
  const f = fixture(t);
  f.sync.macOnly = () => true;
  f.sync.start();
  f.sync.readers.set("owned", {});
  await f.sync.queueAll();
  assert.equal(f.sync.readers.size, 0);
  assert.deepEqual(f.calls, []);
  f.sync.macOnly = () => false;
  f.sync.signedIn = () => false;
  await f.sync.queueAll();
  assert.deepEqual(f.calls, []);
});

test("Terminal off skips external bodies while app parent and child still sync", async (t) => {
  const f = fixture(t, { terminal: false }, [{ cliSessionId: "parent", agent: "claude_code", workspace: "allowed" }]);
  f.write("parent");f.write("parent/subagents/agent-child");f.write("external");f.sync.running = true;await f.sync.sweep(true);
  assert.ok(f.reads.includes("parent.jsonl"));assert.ok(f.reads.includes("agent-child.jsonl"));assert.ok(!f.reads.includes("external.jsonl"));
  assert.equal(f.calls.filter(x => x.method === "PUT").length, 2);
});

test("known excluded, stopped and workspace-off sources do not read their native bodies", async (t) => {
  const f = fixture(t, { terminal: true, off: ["blocked"], excludedChats: ["claude_code:excluded"] });
  for (const id of ["excluded", "stopped", "off"]) f.write(id);
  f.sync.state.sources["claude_code:stopped"] = { sessionId: "sess_stopped", stopped: "archived", sent: {} };
  f.sync.state.sources["claude_code:off"] = { sessionId: "sess_off", workspace: "blocked", sent: {} };
  f.sync.running = true;await f.sync.process(discover({ home: f.home, env: {}, includeChildren: true }));
  assert.deepEqual(f.reads, []);assert.equal(f.calls.filter(x => x.method !== "GET").length, 0);
});

test("cooperative native reads yield while preserving parser state, cursor and cancellation", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "native-cooperative-"));t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "owned.jsonl"), fd = fs.openSync(file, "w");
  fs.writeSync(fd, JSON.stringify({ type: "user", uuid: "owned-user", cwd: "/owned/project", message: { content: "Owned generated prompt" } }) + "\n");
  fs.writeSync(fd, JSON.stringify({ type: "progress", data: "界".repeat(1600000) }) + "\n");
  const line = JSON.stringify({ type: "progress", data: "owned padding ".repeat(100) }) + "\n";
  for (let n = 0; n < 24000; n++) fs.writeSync(fd, line);
  fs.writeSync(fd, JSON.stringify({ type: "result", subtype: "success", is_error: false }) + "\n");fs.closeSync(fd);
  const make = () => {
    const reader = new TranscriptReader({ harness: "claude_code", sessionId: "owned", file });
    reader.lineHash = createHash("sha256");
    const feed = reader.feedLine;
    reader.feedLine = function(line) { this.lineHash.update(line); return feed.call(this, line); };
    return reader;
  };
  const expected = make();expected.read();const reader = make();let ticks = 0;
  const tick = setInterval(() => ticks++, 0);
  try { await reader.readAsync(); } finally { clearInterval(tick); }
  assert.ok(ticks > 1, "main event loop must run before the whole file has been parsed");
  assert.equal(reader.offset, expected.offset);assert.equal(reader.lineNo, expected.lineNo);assert.equal(reader.conversation.recordedState, "completed");assert.deepEqual(reader.conversation.all(), expected.conversation.all());
  const resumed = make();let allowed = true;setImmediate(() => { allowed = false; });await resumed.readAsync(() => allowed);
  assert.ok(resumed.offset > 0 && resumed.offset < expected.offset);allowed = true;await resumed.readAsync(() => allowed);
  assert.equal(resumed.offset, expected.offset);assert.deepEqual(resumed.conversation.all(), expected.conversation.all());assert.equal(resumed.conversation.recordedState, "completed");
  const expectedHash = expected.lineHash.copy().digest("hex");assert.equal(reader.lineHash.copy().digest("hex"), expectedHash);assert.equal(resumed.lineHash.copy().digest("hex"), expectedHash);
  fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: "replacement", message: { content: "Owned replacement after truncation" } }) + "\n");
  await resumed.readAsync();assert.equal(resumed.conversation.recordedState, "working");assert.equal(resumed.offset, fs.statSync(file).size);assert.equal(resumed.conversation.all()[0].id, "replacement");
});

test("waiting native work cannot cross an account replacement", async (t) => {
  const f = fixture(t);f.write("owned");f.sync.running = true;
  let release;
  f.sync.processing = new Promise(resolve => { release = resolve; });
  const waiting = f.sync.process(discover({ home: f.home, env: {}, includeChildren: true }));
  f.sync.signedOut();f.sync.running = true;release();f.sync.processing = null;await waiting;
  assert.deepEqual(f.reads, []);assert.deepEqual(f.calls, []);assert.deepEqual(f.sync.state.sources, {});
});

test("stopping a cooperative sync cancels its upload and a restart resumes the same cursor", async (t) => {
  const f = fixture(t), file = f.write("owned");
  fs.appendFileSync(file, (JSON.stringify({ type: "progress", data: "owned".repeat(1000) }) + "\n").repeat(1900));
  const entries = discover({ home: f.home, env: {}, includeChildren: true });f.sync.running = true;
  const work = f.sync.process(entries);setImmediate(() => f.sync.stop());await work;
  assert.equal(f.calls.filter(x => x.method === "POST" || x.method === "PUT").length, 0);
  const offset = f.sync.readers.get("claude_code:owned").offset;assert.ok(offset > 0 && offset < fs.statSync(file).size);
  f.sync.start();await f.sync.process(entries);assert.ok(f.calls.some(x => x.method === "PUT"));assert.equal(f.sync.readers.get("claude_code:owned").offset, fs.statSync(file).size);f.sync.stop();
});

test("a cooperative parser error closes its file descriptor", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "native-close-"));t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "owned.jsonl");fs.writeFileSync(file, "{}\n");
  const reader = new TranscriptReader({ harness: "claude_code", sessionId: "owned", file });
  const close = fs.closeSync;let closed = 0;t.mock.method(fs, "closeSync", function(fd) { closed++;return close.call(this,fd); });
  reader.feed = () => { throw new Error("owned parser error"); };
  await assert.rejects(reader.readAsync(), /owned parser error/);assert.equal(closed, 1);
});

test("finishing an app parent during cooperative sync does not lose its child's messages", async (t) => {
  const chat = { cliSessionId: "parent", agent: "claude_code", workspace: "allowed" };
  const f = fixture(t, { terminal: false }, [chat]);f.write("parent");f.write("parent/subagents/agent-child");f.sync.running = true;
  const initial = f.sync.process(discover({ home: f.home, env: {}, includeChildren: true }));
  let finished;const entered = new Promise(resolve => setImmediate(() => { finished = f.sync.chatFinished(chat);resolve(); }));
  await initial;await entered;await finished;
  assert.ok(f.calls.some(x => x.method === "PUT" && x.body.messages.some(message => message.id === "parent/subagents/agent-child")), "actual child messages must survive parent reader invalidation");
});

test("resetting sync during a cooperative parent read keeps child messages and serializes resets", async (t) => {
  const f = fixture(t, { terminal: false }, [{ cliSessionId: "parent", agent: "claude_code", workspace: "allowed" }]);
  f.write("parent");f.write("parent/subagents/agent-child");f.sync.running = true;
  const initial = f.sync.process(discover({ home: f.home, env: {}, includeChildren: true }));
  let reset;const entered = new Promise(resolve => setImmediate(() => { reset = f.sync.queueAll();resolve(); }));
  await initial;await entered;await reset;
  assert.ok(f.calls.some(x => x.method === "PUT" && x.body.messages.some(message => message.id === "parent/subagents/agent-child")));
});

test("known deep ancestor exclusions prevent a descendant body read", async (t) => {
  const f = fixture(t, { terminal: true, excludedChats: ["claude_code:root"] });
  const entry = { key: "claude_code:grandchild", harness: "claude_code", sessionId: "grandchild", parentCliSessionId: "child", file: f.write("grandchild") };
  f.sync.state.sources["claude_code:child"] = { sessionId: "sess_child", parentKey: "claude_code:root", sent: {} };
  f.sync.state.sources["claude_code:root"] = { sessionId: "sess_root", sent: {} };
  await f.sync.syncOne(entry);assert.deepEqual(f.reads, []);assert.equal(f.calls.length, 0);
});

test("a cancelled read cannot publish its earlier terminal if the workspace is enabled again before it settles", async (t) => {
  const f = fixture(t), file = f.write("owned");
  fs.appendFileSync(file, JSON.stringify({ type: "result", subtype: "success", is_error: false }) + "\n");
  fs.appendFileSync(file, (JSON.stringify({ type: "progress", data: "owned".repeat(1000) }) + "\n").repeat(1900));
  fs.appendFileSync(file, JSON.stringify({ type: "user", uuid: "new-turn", message: { content: "Owned next turn" } }) + "\n");
  const entry = discover({ home: f.home, env: {} })[0], original = TranscriptReader.prototype.readAsync;
  t.mock.method(TranscriptReader.prototype, "readAsync", async function (allowed) {
    await original.call(this, allowed);
    f.set({ terminal: true });
  });
  const pending = f.sync.syncOne(entry);setImmediate(() => f.set({ terminal: true, off: ["allowed"] }));await pending;
  assert.equal(f.calls.length, 0, "an interrupted read must not publish a stale completed receipt");
  assert.ok(f.sync.readers.get(entry.key).offset < fs.statSync(file).size);
  await f.sync.syncOne(entry);assert.ok(f.calls.some(x => x.method === "PUT" && x.body.recorded_state === "working" && x.body.messages.some(m => m.id === "new-turn")));
});

test("queued parent invalidation cannot delete a new account's reader", async (t) => {
  const chat = { agent: "claude_code", cliSessionId: "parent", workspace: "allowed" }, f = fixture(t, { terminal: false }, [chat]);
  f.write("parent");f.sync.running = true;let release;f.sync.processing = new Promise(resolve => { release = resolve; });
  const finish = f.sync.chatFinished(chat);f.sync.signedOut();const marker = {};
  f.sync.readers.set("claude_code:parent", marker);release();f.sync.processing = null;await finish;
  assert.equal(f.sync.readers.get("claude_code:parent"), marker);assert.deepEqual(f.calls, []);
});

test("a relaunch reads no body of a transcript already synced, and reads it again once it changes", async (t) => {
  const f = fixture(t), file = f.write("owned");
  f.sync.running = true;await f.sync.sweep(true);f.sync.saveState();
  assert.equal(f.reads.length, 1);assert.equal(f.calls.filter(x => x.method === "PUT").length, 1);
  const relaunched = f.relaunch();relaunched.running = true;f.reads.length = 0;f.calls.length = 0;
  await relaunched.sweep(true);
  assert.deepEqual(f.reads, []);assert.equal(f.calls.filter(x => x.method !== "GET").length, 0);
  fs.appendFileSync(file, JSON.stringify({ type: "user", uuid: "next", message: { content: "Owned next prompt" } }) + "\n");
  await relaunched.sweep(true);
  assert.deepEqual(f.reads, ["owned.jsonl"]);
  assert.deepEqual(f.calls.filter(x => x.method === "PUT").flatMap(x => x.body.messages.map(m => m.id)), ["next"]);
});

test("a failed send stays unread-through so the next launch retries it", async (t) => {
  const f = fixture(t);f.write("owned");f.sync.running = true;
  const request = f.sync.api.request;f.sync.api.request = async () => { throw new Error("owned outage"); };
  await f.sync.sweep(true);f.sync.saveState();
  assert.equal(f.sync.state.sources["claude_code:owned"].readThrough, undefined);
  const relaunched = f.relaunch();relaunched.api.request = request;relaunched.running = true;f.reads.length = 0;f.calls.length = 0;
  await relaunched.sweep(true);
  assert.deepEqual(f.reads, ["owned.jsonl"]);assert.ok(f.calls.some(x => x.method === "PUT"));
});

test("renaming an app chat or a new recorded run reads an unchanged transcript again", async (t) => {
  const chat = { cliSessionId: "owned", agent: "claude_code", workspace: "allowed", title: "First" };
  const f = fixture(t, {}, [chat]);f.write("owned");f.sync.running = true;
  await f.sync.sweep(true);f.reads.length = 0;
  await f.sync.sweep(true);assert.deepEqual(f.reads, []);
  chat.title = "Renamed";await f.sync.sweep(true);assert.deepEqual(f.reads, ["owned.jsonl"]);
  assert.equal(f.calls.filter(x => x.method === "PUT").at(-1).body.title, "Renamed");
  f.reads.length = 0;f.sync.runsFor = () => [{ id: "run" }];await f.sync.sweep(true);assert.deepEqual(f.reads, ["owned.jsonl"]);
});

test("Sync again reads every transcript even when nothing changed", async (t) => {
  const f = fixture(t);f.write("owned");f.sync.running = true;
  await f.sync.sweep(true);f.reads.length = 0;
  await f.sync.queueAll();assert.deepEqual(f.reads, ["owned.jsonl"]);
});

test("a sign-out while hashing a read transcript opens no thread for it", async (t) => {
  const f = fixture(t);f.write("owned");f.sync.running = true;
  let clock = 0;t.mock.method(Date, "now", () => (clock += 1000));
  const read = TranscriptReader.prototype.readAsync;
  t.mock.method(TranscriptReader.prototype, "readAsync", async function (...args) {
    const answer = await read.apply(this, args);
    setImmediate(() => f.sync.signedOut());
    return answer;
  });
  await f.sync.process(discover({ home: f.home, env: {}, includeChildren: true }));
  assert.equal(f.calls.filter(x => x.method !== "GET").length, 0);
});

test("a stale discovery entry cannot hide bytes appended after it was listed", async (t) => {
  const f = fixture(t), file = f.write("owned");f.sync.running = true;
  const [entry] = discover({ home: f.home, env: {}, includeChildren: true });
  await f.sync.process([entry]);
  fs.appendFileSync(file, JSON.stringify({ type: "user", uuid: "later", message: { content: "Owned later prompt" } }) + "\n");
  await f.sync.process([entry]);
  assert.ok(f.calls.some(x => x.method === "PUT" && x.body.messages.some(m => m.id === "later")));
});

test("a transcript with no person's turn is not read again on a relaunch", async (t) => {
  const f = fixture(t);
  const file = path.join(f.home, ".claude/projects/owned/quiet.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ type: "progress", data: "owned" }) + "\n");
  f.sync.running = true;await f.sync.sweep(true);f.sync.saveState();
  assert.deepEqual(f.reads, ["quiet.jsonl"]);
  const relaunched = f.relaunch();relaunched.running = true;f.reads.length = 0;
  await relaunched.sweep(true);assert.deepEqual(f.reads, []);
});

test("a changed child reads its unchanged ancestors, and an unchanged tree reads nothing", async (t) => {
  const chat = { cliSessionId: "parent", agent: "claude_code", workspace: "allowed" };
  const f = fixture(t, { terminal: false }, [chat]);
  f.write("parent");const child = f.write("parent/subagents/agent-child");f.sync.running = true;
  await f.sync.sweep(true);f.sync.saveState();
  const relaunched = f.relaunch();relaunched.running = true;f.reads.length = 0;f.calls.length = 0;
  await relaunched.sweep(true);assert.deepEqual(f.reads, []);
  fs.appendFileSync(child, JSON.stringify({ type: "user", uuid: "child-next", isSidechain: true, message: { content: "Owned child prompt" } }) + "\n");
  await relaunched.sweep(true);
  assert.deepEqual(f.reads, ["parent.jsonl", "agent-child.jsonl"]);
  assert.ok(f.calls.some(x => x.method === "PUT" && x.body.messages.some(m => m.id === "child-next")));
});

test("a new conversation pages its long turns; one already synced keeps its way, because a late message would land after later turns", async (t) => {
  const f = fixture(t);f.write("fresh");f.write("old");
  f.sync.state.sources["claude_code:old"] = { sessionId: "sess_old", sent: { earlier: "hash" } };
  f.sync.running = true;await f.sync.sweep(true);await f.sync.drainFiles();
  assert.equal(f.sync.readers.get("claude_code:fresh").pagesLongTurns, true);
  assert.equal(f.sync.state.sources["claude_code:fresh"].pagesLongTurns, true);
  assert.equal(f.sync.readers.get("claude_code:old").pagesLongTurns, false);
  assert.equal(f.sync.state.sources["claude_code:old"].pagesLongTurns, undefined);
  f.sync.readers.clear();
  f.write("fresh");await f.sync.queueAll();await f.sync.drainFiles();
  assert.equal(f.sync.readers.get("claude_code:fresh").pagesLongTurns, true, "a conversation that has sent messages stays paged when it is read again");
});
});

coreGroup("continue-in-cloud", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const localChats = require("../src/main/local-chats");
const { CloudLift, sessionFiles, codexSessionFiles, harnessVersion, buildCheckpoint, carriedTabUrls, liftNote, crc32 } = require("../src/main/continue-in-cloud");

const CLAUDE_ID = "d2e71c8c-eed7-41f0-bd12-e6f0444f43ed";
const CODEX_ID = "01a12ce4-57cf-7a72-8074-22ca6a8e3eaf";

function world() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lift-test-")));
  const home = path.join(base, "home");
  const project = path.join(home, ".claude", "projects", "-Users-me-site");
  fs.mkdirSync(path.join(project, CLAUDE_ID, "subagents"), { recursive: true });
  fs.writeFileSync(path.join(project, `${CLAUDE_ID}.jsonl`), [
    JSON.stringify({ type: "user", cwd: "/Users/me/site", version: "2.1.290", message: { content: "remember PERIWINKLE" } }),
    JSON.stringify({ type: "assistant", version: "2.1.296", message: { model: "claude-sonnet-5-5", content: [{ type: "text", text: "OK" }] } }),
  ].join("\n") + "\n");
  fs.writeFileSync(path.join(project, CLAUDE_ID, "subagents", "agent-1.jsonl"), "{}\n");
  fs.writeFileSync(path.join(project, "other-session.jsonl"), "{}\n");
  const rollouts = path.join(home, ".codex", "sessions", "2026", "10", "11");
  fs.mkdirSync(rollouts, { recursive: true });
  fs.writeFileSync(path.join(rollouts, `rollout-2026-10-11T14-35-24-${CODEX_ID}.jsonl`),
    `${JSON.stringify({ type: "session_meta", payload: { id: CODEX_ID, cwd: "/Users/me/site", cli_version: "0.162.1", model: "gpt-5.5" } })}\n`);
  fs.writeFileSync(path.join(rollouts, "rollout-2026-10-11T14-35-17-other.jsonl"), `${JSON.stringify({ type: "session_meta", payload: { id: "other" } })}\n`);
  const folder = path.join(base, "site");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "notes.txt"), "draft one\n");
  const data = path.join(base, "data");
  return { base, home, folder, data };
}

function unzip(archive, flag, ...members) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lift-zip-")), "a.zip");
  fs.writeFileSync(file, archive);
  return execFileSync("unzip", [flag, file, ...members], { encoding: "utf8" });
}

test("finds a Claude Code session in its Mac project folder with its subagents, and nothing else", () => {
  const { home } = world();
  const found = sessionFiles("claude_code", CLAUDE_ID, { env: {}, home });
  assert.equal(found.root, path.join(home, ".claude"));
  assert.equal(found.transcript, `projects/-Users-me-site/${CLAUDE_ID}.jsonl`);
  assert.deepEqual(found.files, [`projects/-Users-me-site/${CLAUDE_ID}.jsonl`, `projects/-Users-me-site/${CLAUDE_ID}/subagents/agent-1.jsonl`]);
});

test("finds a Codex rollout by the id its first line records, honouring CODEX_HOME", () => {
  const { home } = world();
  const found = sessionFiles("codex", CODEX_ID, { env: { CODEX_HOME: path.join(home, ".codex") }, home: "/nowhere" });
  assert.deepEqual(found.files, [`sessions/2026/10/11/rollout-2026-10-11T14-35-24-${CODEX_ID}.jsonl`]);
});

function paginatedWorld(t) {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const root = path.join(w.home, ".codex");
  const write = (rolloutId, meta, events = [], filenameId = rolloutId) => {
    const relative = `sessions/2026/10/11/rollout-2026-10-11T14-35-30-${filenameId}.jsonl`;
    const bytes = Buffer.from([JSON.stringify({ type: "session_meta", ordinal: 0, payload: { history_mode: "paginated", ...meta } }), ...events.map(event => JSON.stringify(event))].join("\n") + "\n");
    fs.writeFileSync(path.join(root, relative), bytes);
    return { relative, bytes };
  };
  const find = (id, options = {}) => sessionFiles("codex", id, { env: {}, home: w.home, ...options });
  return { ...w, root, write, find };
}

test("copies the native revert/fork lineage and clips ancestor bytes at the engine's boundary", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), reverted = crypto.randomUUID(), fork = crypto.randomUUID();
  const visible = { type: "event_msg", ordinal: 1, payload: { type: "user_message", message: "VISIBLE_BEFORE_FORK" } };
  const prefix = w.write(parent, { id: parent }, [visible]);
  w.write(parent, { id: parent }, [visible, { type: "event_msg", ordinal: 2, payload: { type: "user_message", message: "PRIVATE_AFTER_BOUNDARY" } }]);
  const base = w.write(reverted, { id: parent, history_base: { thread_id: parent, end_ordinal_exclusive: 2, end_byte_offset: prefix.bytes.length } }, [], `${parent}_${reverted}`);
  const main = w.write(fork, { id: fork, history_base: { thread_id: reverted, end_ordinal_exclusive: 3, end_byte_offset: base.bytes.length } });
  const sourceHash = crypto.createHash("sha256").update(fs.readFileSync(path.join(w.root, prefix.relative))).digest("hex");
  const found = w.find(fork);
  assert.deepEqual(new Set(found.files), new Set([prefix.relative, base.relative, main.relative]));
  assert.equal(found.byteLimits[prefix.relative], prefix.bytes.length);
  const { archive, manifest } = buildCheckpoint({ agent: "codex", nativeId: fork, version: "0.160.1", createdAt: 1_791_000_000_000, ...found });
  assert.equal(unzip(archive, "-p", `files/${prefix.relative}`), prefix.bytes.toString());
  assert.equal(manifest.metadata.native_rollout_path, main.relative);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(w.root, prefix.relative))).digest("hex"), sourceHash);
  const entries = new Map(found.files.map(file => [file, fs.readFileSync(path.join(w.root, file))]));
  assert.deepEqual(codexSessionFiles(w.root, fork, { entries }), { files: found.files, transcript: found.transcript, threads: found.threads, byteLimits: found.byteLimits, segments: found.segments });
  assert.deepEqual(found.segments.map(segment => segment.path), [prefix.relative, base.relative, main.relative]);
});

test("a reverted thread uses its native current path instead of choosing by mtime", t => {
  const w = paginatedWorld(t), id = crypto.randomUUID(), rotated = crypto.randomUUID();
  const old = w.write(id, { id });
  const current = w.write(rotated, { id, history_base: { thread_id: id, end_ordinal_exclusive: 1, end_byte_offset: old.bytes.length } }, [], `${id}_${rotated}`);
  const future = new Date(Date.now() + 60000);
  fs.utimesSync(path.join(w.root, old.relative), future, future);
  assert.throws(() => w.find(id), error => error.code === "required_action" && error.resolveNativePath && error.nativeSessionId === id);
  const found = w.find(id, { rolloutPath: path.join(w.root, current.relative) });
  assert.equal(found.transcript, current.relative);
  assert.equal(found.threads[id], current.relative);
  assert.throws(() => w.find(id, { rolloutPath: path.join(w.base, "outside.jsonl") }), { code: "required_action" });
});

test("an inherited child is carried only when its spawn is inside the selected native history", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), child = crypto.randomUUID(), laterChild = crypto.randomUUID(), fork = crypto.randomUUID();
  const spawn = id => ({ type: "event_msg", payload: { type: "collab_agent_spawn_end", sender_thread_id: parent, new_thread_id: id } });
  const prefix = w.write(parent, { id: parent }, [spawn(child)]);
  w.write(parent, { id: parent }, [spawn(child), spawn(laterChild)]);
  const included = w.write(child, { id: child, source: { subagent: { thread_spawn: { parent_thread_id: parent } } } });
  w.write(laterChild, { id: laterChild, parent_thread_id: parent });
  const main = w.write(fork, { id: fork, history_base: { thread_id: parent, end_ordinal_exclusive: 2, end_byte_offset: prefix.bytes.length } });
  const found = w.find(fork);
  assert.deepEqual(new Set(found.files), new Set([main.relative, prefix.relative, included.relative]));
  assert.deepEqual(new Set(Object.keys(found.threads)), new Set([fork, child]));
  const { archive } = buildCheckpoint({ agent: "codex", nativeId: fork, version: "0.160.1", createdAt: 1_791_000_000_000, ...found });
  assert.equal(unzip(archive, "-p", `files/${prefix.relative}`), prefix.bytes.toString());
});

test("legacy tool output binds a child's identity without searching user text", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), child = crypto.randomUUID(), unrelated = crypto.randomUUID();
  w.write(parent, { id: parent, history_mode: "legacy" }, [
    { type: "response_item", payload: { type: "message", role: "user", content: [{ text: JSON.stringify({ agent_id: unrelated }) }] } },
    { type: "response_item", payload: { type: "function_call", call_id: "spawn", namespace: "multi_agent_v1", name: "spawn_agent", arguments: "{}" } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "spawn", output: JSON.stringify({ agent_id: child }) } },
  ]);
  const included = w.write(child, { id: child, parent_thread_id: parent });
  w.write(unrelated, { id: unrelated });
  const found = w.find(parent);
  assert.ok(found.files.includes(included.relative));
  assert.equal(Object.keys(found.threads).length, 2);
});

test("native v2 sub-agent activity binds the child UUID and enforces its parent", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  w.write(parent, { id: parent, history_mode: "legacy" }, [
    { type: "response_item", payload: { type: "function_call", call_id: "spawn", namespace: "collaboration", name: "spawn_agent", arguments: '{"task_name":"child"}' } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "spawn", output: '{"task_name":"/root/child"}' } },
    { type: "event_msg", payload: { type: "sub_agent_activity", event_id: "spawn", kind: "started", agent_thread_id: child, agent_path: "/root/child" } },
  ]);
  const included = w.write(child, { id: child, session_id: parent, parent_thread_id: parent, history_mode: "paginated", multi_agent_version: "v2", source: { subagent: { thread_spawn: { parent_thread_id: parent, agent_path: "/root/child" } } } });
  assert.ok(w.find(parent).files.includes(included.relative));
  w.write(child, { id: child, parent_thread_id: crypto.randomUUID() });
  assert.throws(() => w.find(parent), { code: "required_action" });
});

test("missing, cyclic, and truncated native lineage refuses before packaging", t => {
  const w = paginatedWorld(t), id = crypto.randomUUID(), dependency = crypto.randomUUID();
  w.write(id, { id, history_base: { thread_id: dependency, end_ordinal_exclusive: 1, end_byte_offset: 10 } });
  assert.throws(() => w.find(id), { code: "required_action" });
  w.write(dependency, { id: dependency, history_base: { thread_id: id, end_ordinal_exclusive: 1, end_byte_offset: 10 } });
  assert.throws(() => w.find(id), { code: "required_action" });
  w.write(dependency, { id: dependency });
  w.write(id, { id, history_base: { thread_id: dependency, end_ordinal_exclusive: 1, end_byte_offset: 1000000 } });
  assert.throws(() => w.find(id), { code: "required_action" });
});

test("older native ordinal fork metadata retains only its ancestor prefix", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), fork = crypto.randomUUID();
  const visible = { type: "event_msg", ordinal: 1, payload: { type: "user_message", message: "VISIBLE" } };
  const prefix = w.write(parent, { id: parent }, [visible]);
  w.write(parent, { id: parent }, [visible, { type: "event_msg", ordinal: 2, payload: { type: "user_message", message: "NOT_SHARED" } }]);
  w.write(fork, { id: fork, forked_from_id: parent, forked_from_ordinal_exclusive: 2 });
  const found = w.find(fork);
  assert.equal(found.byteLimits[prefix.relative], prefix.bytes.length);
});

test("nested ordinal forks preserve the most restrictive inherited cutoff", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), intermediate = crypto.randomUUID(), fork = crypto.randomUUID();
  const visible = { type: "event_msg", ordinal: 1, payload: { type: "user_message", message: "VISIBLE" } };
  const prefix = w.write(parent, { id: parent }, [visible]);
  w.write(parent, { id: parent }, [visible, ...[2, 3, 4].map(ordinal => ({ type: "event_msg", ordinal, payload: { type: "user_message", message: "AFTER_NESTED_CUTOFF" } }))]);
  w.write(intermediate, { id: intermediate, forked_from_id: parent, forked_from_ordinal_exclusive: 5 }, [{ type: "event_msg", ordinal: 5, payload: { type: "user_message", message: "MIDDLE" } }]);
  w.write(fork, { id: fork, forked_from_id: intermediate, forked_from_ordinal_exclusive: 2 });
  const found = w.find(fork);
  assert.equal(found.byteLimits[prefix.relative], prefix.bytes.length);
  const { archive } = buildCheckpoint({ agent: "codex", nativeId: fork, version: "0.162.1", createdAt: 1_791_000_000_000, ...found });
  assert.equal(unzip(archive, "-p", `files/${prefix.relative}`), prefix.bytes.toString());
});

test("an inherited ordinal cutoff also clips a newer byte-position lineage", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), intermediate = crypto.randomUUID(), fork = crypto.randomUUID();
  const visible = { type: "event_msg", ordinal: 1, payload: { type: "user_message", message: "VISIBLE" } };
  const prefix = w.write(parent, { id: parent }, [visible]);
  const full = w.write(parent, { id: parent }, [visible, ...[2, 3, 4].map(ordinal => ({ type: "event_msg", ordinal, payload: { type: "user_message", message: "OUTSIDE_MIXED_FORK" } }))]);
  w.write(intermediate, { id: intermediate, history_base: { thread_id: parent, end_ordinal_exclusive: 5, end_byte_offset: full.bytes.length } });
  w.write(fork, { id: fork, forked_from_id: intermediate, forked_from_ordinal_exclusive: 2 });
  const found = w.find(fork);
  assert.equal(found.byteLimits[prefix.relative], prefix.bytes.length);
  const { archive } = buildCheckpoint({ agent: "codex", nativeId: fork, version: "0.162.1", createdAt: 1_791_000_000_000, ...found });
  assert.equal(unzip(archive, "-p", `files/${prefix.relative}`), prefix.bytes.toString());
});

test("a spawn result must bind a native child with the selected parent", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), child = crypto.randomUUID();
  const events = namespace => [
    { type: "response_item", payload: { type: "function_call", call_id: "spawn", namespace, name: "spawn_agent", arguments: "{}" } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "spawn", output: JSON.stringify({ agent_id: child }) } },
  ];
  w.write(child, { id: child, parent_thread_id: crypto.randomUUID() });
  w.write(parent, { id: parent }, events("unrelated_tools"));
  assert.deepEqual(Object.keys(w.find(parent).threads), [parent]);
  w.write(parent, { id: parent }, events("multi_agent_v1"));
  assert.throws(() => w.find(parent), { code: "required_action" });
});

test("checkpoint packing reads the selected ancestor prefix without loading its excluded tail", t => {
  const w = paginatedWorld(t), parent = crypto.randomUUID(), fork = crypto.randomUUID();
  const prefix = w.write(parent, { id: parent });
  w.write(parent, { id: parent }, [{ type: "event_msg", ordinal: 1, payload: { type: "user_message", message: "EXCLUDED_TAIL" } }]);
  w.write(fork, { id: fork, history_base: { thread_id: parent, end_ordinal_exclusive: 1, end_byte_offset: prefix.bytes.length } });
  const found = w.find(fork), read = fs.readFileSync;
  t.mock.method(fs, "readFileSync", function (file, ...args) {
    assert.notEqual(file, path.join(w.root, prefix.relative), "The ancestor must be read using its byte boundary");
    return read.call(this, file, ...args);
  });
  const { archive } = buildCheckpoint({ agent: "codex", nativeId: fork, version: "0.160.1", createdAt: 1_791_000_000_000, ...found });
  assert.equal(unzip(archive, "-p", `files/${prefix.relative}`), prefix.bytes.toString());
});

test("refuses a chat with no session yet, a path-like id, and a session the CLI no longer has", () => {
  const { home } = world();
  assert.throws(() => sessionFiles("claude_code", null, { env: {}, home }), { code: "no_session" });
  assert.throws(() => sessionFiles("claude_code", "../../etc", { env: {}, home }), { code: "no_session" });
  assert.throws(() => sessionFiles("codex", "missing-id", { env: {}, home }), { code: "session_missing" });
  assert.throws(() => sessionFiles("hermes", CLAUDE_ID, { env: {}, home }), { code: "unsupported_agent" });
});

test("reads the CLI version that last wrote the session", () => {
  const { home } = world();
  assert.equal(harnessVersion("claude_code", path.join(home, ".claude", "projects", "-Users-me-site", `${CLAUDE_ID}.jsonl`)), "2.1.296");
  assert.equal(harnessVersion("codex", path.join(home, ".codex", "sessions", "2026", "10", "11", `rollout-2026-10-11T14-35-24-${CODEX_ID}.jsonl`)), "0.162.1");
  assert.equal(harnessVersion("codex", "/nowhere"), null);
});

test("packs the checkpoint as a valid deflated ZIP whose manifest names every file's size and digest", () => {
  const { home } = world();
  const found = sessionFiles("claude_code", CLAUDE_ID, { env: {}, home });
  const { archive, manifest } = buildCheckpoint({ agent: "claude_code", nativeId: CLAUDE_ID, version: "2.1.296", createdAt: Date.parse("2026-10-11T21:35:24.789Z"), root: found.root, files: found.files });
  assert.match(unzip(archive, "-t"), /No errors detected/);
  assert.deepEqual(JSON.parse(unzip(archive, "-p", "manifest.json")), manifest);
  assert.equal(unzip(archive, "-p", `files/${found.files[1]}`), "{}\n");
  assert.deepEqual(Object.keys(manifest), ["format", "format_version", "source_harness", "source_harness_version", "source_session_id", "created_at", "files", "metadata"]);
  assert.equal(manifest.created_at, "2026-10-11T21:35:24Z");
  assert.equal(manifest.source_session_id, `local-${CLAUDE_ID}`);
  assert.deepEqual(manifest.metadata, { native_session_id: CLAUDE_ID });
  const main = fs.readFileSync(path.join(found.root, found.transcript));
  assert.deepEqual(manifest.files[0], { path: found.transcript, size: main.length, sha256: crypto.createHash("sha256").update(main).digest("hex") });
});

test("packs the same request to the same bytes, so a retried request admits the same handoff", () => {
  const { home } = world();
  const found = sessionFiles("codex", CODEX_ID, { env: {}, home });
  const pack = () => buildCheckpoint({ agent: "codex", nativeId: CODEX_ID, version: "0.162.1", createdAt: 1_791_000_000_000, root: found.root, files: found.files });
  assert.ok(pack().archive.equals(pack().archive));
  const { manifest } = pack();
  assert.deepEqual(manifest.files.map((file) => file.path), [found.files[0], "codex-thread.json"]);
});

test("computes the standard CRC-32", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("tells the cloud agent where the Mac's folder and transcript went", () => {
  assert.equal(liftNote({ mode: "native", folder: "/Users/me/site", folderName: "site" }),
    "(Continued from my Mac, where you worked in \"site\". That folder is now copied to /workspace/site; work there, and I'll apply your changes back to my Mac.)");
  assert.match(liftNote({ mode: "transcript", folder: "/Users/me/site", folderName: null }), /not copied here\. Our conversation so far is at \/workspace\/agentsky-local-chat\/transcript\.jsonl; read it first\.\)$/);
});

function lifter({ home, data, responses, imported, syncedCopy, api = null, browserTabs }) {
  const calls = [];
  const threadsApi = {
    request: async (method, route, body) => {
      calls.push({ method, route, body });
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const repos = {
    importFolder: async ({ folder, sessionId }) => {
      imported.push({ folder, sessionId, files: fs.readdirSync(folder) });
      return { name: path.basename(folder), files: 1 };
    },
    pack: async (folder) => ({ name: path.basename(folder), files: 1, size: 120, dispose() {} }),
  };
  const client = api ? { ...api, request: (method, route, body, options) => (/^\/threads\//.test(route) ? threadsApi.request(method, route, body, options) : api.request(method, route, body, options)) } : threadsApi;
  return { calls, lift: new CloudLift({ api: client, browserTabs, repos, chats: localChats, dataDir: () => data, syncedCopy, env: {}, home, now: () => Date.parse("2026-10-11T21:40:00.500Z"), wait: async () => {} }) };
}

const pending = () => Object.assign(new Error("The cloud session is still being set up."), { code: "continue_pending", status: 409 });

test("continues the same agent natively, waits out the restore, copies the folder and leaves the chat read-only", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-1" });
  localChats.updateChat(data, "chat-1", { cliSessionId: CLAUDE_ID, title: "Fix the notes" });
  const imported = [];
  const created = { playgroundId: "thread_1", sessionId: "session_1", mode: "native" };
  const { calls, lift } = lifter({ home, data, imported, responses: [pending(), created] });
  const lifted = await lift.lift("chat-1", { agentType: "claude_code", copyFolder: true, context: { actorId: "test-actor" } });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].body, calls[1].body);
  const body = calls[0].body;
  assert.equal(body.agentType, "claude_code");
  assert.equal(body.requestedAt, "2026-10-11T21:40:00.000Z");
  assert.equal(body.title, "Fix the notes");
  assert.deepEqual(body.source, { harness: "claude_code", nativeSessionId: CLAUDE_ID, harnessVersion: "2.1.296" });
  assert.match(unzip(Buffer.from(body.native.archive, "base64"), "-l"), new RegExp(`files/projects/-Users-me-site/${CLAUDE_ID}\\.jsonl`));
  assert.equal(body.transcript, undefined);
  assert.deepEqual(imported, [{ folder, sessionId: "session_1", files: ["notes.txt"] }]);
  assert.deepEqual(lifted, { threadId: "thread_1", sessionId: "session_1", mode: "native", agentType: "claude_code", at: "2026-10-11T21:40:00.500Z", folder, folderName: "site", notePending: true });
  const entry = localChats.listChats(data).find((candidate) => candidate.chatId === "chat-1");
  assert.deepEqual(entry.lifted, lifted);
  assert.equal(entry.liftRequest, null);
  assert.deepEqual(await lift.lift("chat-1", { agentType: "claude_code", copyFolder: true, context: { actorId: "test-actor" } }), lifted);
  assert.equal(calls.length, 2);
  await assert.rejects(lift.preview("chat-1", { maxArchiveBytes: 1 }), { code: "already_lifted" });
});

test("a chat that came from a cloud session names that session when it continues in the cloud, and a chat that began here names none", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-1" });
  localChats.updateChat(data, "chat-1", { cliSessionId: CLAUDE_ID, title: "Fix the notes", landed: { threadId: "thread_held", sessionId: "sess_held", handoffId: "handoff_1", folder } });
  const { calls, lift } = lifter({ home, data, imported: [], responses: [{ playgroundId: "thread_held", sessionId: "sess_held", mode: "native" }] });
  const lifted = await lift.lift("chat-1", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
  assert.equal(calls[0].body.returnSessionId, "sess_held");
  assert.equal(lifted.sessionId, "sess_held");
  assert.equal(lifted.threadId, "thread_held");

  const other = world();
  localChats.createChat(other.data, { agent: "claude_code", folder: other.folder, chatId: "chat-2" });
  localChats.updateChat(other.data, "chat-2", { cliSessionId: CLAUDE_ID, title: "Began here" });
  const began = lifter({ home: other.home, data: other.data, imported: [], responses: [{ playgroundId: "thread_2", sessionId: "session_2", mode: "native" }] });
  await began.lift.lift("chat-2", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
  assert.equal(Object.hasOwn(began.calls[0].body, "returnSessionId"), false);
});

test("only public pages leave for the cloud, without fragments, each once, at most twenty", () => {
  assert.deepEqual(carriedTabUrls([
    "https://app.example.com/inbox?folder=work#thread-9",
    "https://app.example.com/inbox?folder=work#thread-10",
    "http://blog.example.com/",
    "about:blank", "file:///Users/me/notes.html", "agentsky://chat/1", "not a url",
    "http://localhost:3000/", "http://dev.localhost/", "http://127.0.0.1:8000/", "http://192.168.1.4/", "http://10.0.0.2/", "http://172.20.0.2/", "http://169.254.169.254/latest", "http://printer.local/", "http://[::1]:3000/",
    "https://me:secret@example.com/",
    "https://example.com/callback?code=abc&state=xyz", "https://example.com/reset?token=abc", "https://example.com/?ACCESS_TOKEN=abc", "https://example.com/a?api_key=abc",
  ]), ["https://app.example.com/inbox?folder=work", "http://blog.example.com/"]);
  assert.equal(carriedTabUrls(Array.from({ length: 30 }, (_, index) => `https://example.com/${index}`)).length, 20);
  assert.deepEqual(carriedTabUrls([`https://example.com/${"x".repeat(2100)}`]), []);
});

test("the Mac browser's open pages go to the new cloud session's browser, and the agent is told", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-1" });
  localChats.updateChat(data, "chat-1", { cliSessionId: CLAUDE_ID, title: "Fix the notes" });
  const sent = [];
  const api = { request: async (method, route, body, options) => { sent.push({ method, route, body, options }); return { opened: 0, pending: true }; } };
  const { lift } = lifter({ home, data, imported: [], api, browserTabs: (chatId) => [`https://example.com/${chatId}`, "http://localhost:3000/"], responses: [{ playgroundId: "thread_1", sessionId: "session_1", mode: "native" }] });
  const lifted = await lift.lift("chat-1", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor", workspace: "team", bearerToken: "ast_key" } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].route, "/sessions/session_1/browser-tabs");
  assert.deepEqual(sent[0].body, { urls: ["https://example.com/chat-1"] });
  assert.equal(sent[0].options.workspace, "team");
  assert.equal(sent[0].options.bearerToken, "ast_key");
  assert.equal(lifted.tabsReopened, true);
  assert.match(liftNote(lifted), /pages I had open in my Mac's browser are open in your browser/);
});

test("tabs captured before the local run stopped are the ones carried", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-1" });
  localChats.updateChat(data, "chat-1", { cliSessionId: CLAUDE_ID, title: "Fix the notes" });
  const sent = [];
  const { lift } = lifter({ home, data, imported: [], api: { request: async (_method, _route, body) => { sent.push(body); } }, browserTabs: () => [], responses: [{ playgroundId: "thread_1", sessionId: "session_1", mode: "native" }] });
  await lift.lift("chat-1", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" }, tabs: ["https://example.com/kept"] });
  assert.deepEqual(sent, [{ urls: ["https://example.com/kept"] }]);
});

test("no tabs to carry sends nothing, and a refusal or failure never stops the chat from moving", async () => {
  for (const [tabs, failure] of [[[], null], [["https://example.com/"], Object.assign(new Error("off"), { status: 404 })], [["https://example.com/"], Object.assign(new Error("down"), { status: 0 })]]) {
    const { home, data, folder } = world();
    localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-1" });
    localChats.updateChat(data, "chat-1", { cliSessionId: CLAUDE_ID, title: "Fix the notes" });
    let asked = 0;
    const api = { request: async () => { asked += 1; if (failure) throw failure; } };
    const { lift } = lifter({ home, data, imported: [], api, browserTabs: () => tabs, responses: [{ playgroundId: "thread_1", sessionId: "session_1", mode: "native" }] });
    const lifted = await lift.lift("chat-1", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
    assert.equal(asked, failure ? 1 : 0);
    assert.equal(lifted.threadId, "thread_1");
    assert.equal(lifted.tabsReopened, undefined);
    assert.doesNotMatch(liftNote(lifted), /pages I had open/);
  }
});

test("continues on the other agent from the transcript, which it copies into the workspace", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "codex", folder, chatId: "chat-2" });
  localChats.updateChat(data, "chat-2", { cliSessionId: CODEX_ID });
  const imported = [];
  const { calls, lift } = lifter({ home, data, imported, responses: [{ playgroundId: "thread_2", sessionId: "session_2", mode: "transcript" }] });
  const lifted = await lift.lift("chat-2", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
  const rollout = fs.readFileSync(path.join(home, ".codex", "sessions", "2026", "10", "11", `rollout-2026-10-11T14-35-24-${CODEX_ID}.jsonl`));
  assert.deepEqual(calls[0].body.transcript, {
    path: "/workspace/agentsky-local-chat/transcript.jsonl", sha256: crypto.createHash("sha256").update(rollout).digest("hex"), bytes: rollout.length,
  });
  assert.equal(calls[0].body.native, undefined);
  assert.equal(imported.length, 1);
  assert.equal(path.basename(imported[0].folder), "agentsky-local-chat");
  assert.deepEqual(imported[0].files, ["transcript.jsonl"]);
  assert.equal(lifted.folderName, null);
  assert.equal(lift.pendingNote("thread_2").chatId, "chat-2");
  lift.noteSent("chat-2");
  assert.equal(lift.pendingNote("thread_2"), null);
});

test("asks again under the same request after a failure, so the platform never makes two cloud chats", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-3" });
  localChats.updateChat(data, "chat-3", { cliSessionId: CLAUDE_ID });
  const offline = Object.assign(new Error("AgentSky answered 503."), { code: "unavailable", status: 503 });
  const { calls, lift } = lifter({ home, data, imported: [], responses: [offline, { playgroundId: "t", sessionId: "s", mode: "native" }] });
  await assert.rejects(lift.lift("chat-3", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } }), { code: "unavailable" });
  assert.ok(localChats.listChats(data).find((candidate) => candidate.chatId === "chat-3").liftRequest.requestId);
  await lift.lift("chat-3", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
  assert.deepEqual(calls[1].body, calls[0].body);
});

test("names the chat's synced copy, the same one on every attempt, so the web copy is not continued again", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-5" });
  localChats.updateChat(data, "chat-5", { cliSessionId: CLAUDE_ID });
  let copy = "sess_mirror_1";
  const offline = Object.assign(new Error("AgentSky answered 503."), { code: "unavailable", status: 503 });
  const { calls, lift } = lifter({ home, data, imported: [], syncedCopy: () => copy, responses: [offline, { playgroundId: "t", sessionId: "s", mode: "native" }] });
  await assert.rejects(lift.lift("chat-5", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } }), { code: "unavailable" });
  copy = "sess_mirror_2";
  await lift.lift("chat-5", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
  assert.equal(calls[0].body.mirrorSessionId, "sess_mirror_1");
  assert.deepEqual(calls[1].body, calls[0].body);
});

test("a chat that never synced names no copy", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-6" });
  localChats.updateChat(data, "chat-6", { cliSessionId: CLAUDE_ID });
  const { calls, lift } = lifter({ home, data, imported: [], responses: [{ playgroundId: "t", sessionId: "s", mode: "native" }] });
  await lift.lift("chat-6", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } });
  assert.equal("mirrorSessionId" in calls[0].body, false);
});

test("measures what would leave before anything is sent", async () => {
  const { home, data, folder } = world();
  localChats.createChat(data, { agent: "claude_code", folder, chatId: "chat-4" });
  localChats.updateChat(data, "chat-4", { cliSessionId: CLAUDE_ID });
  const { calls, lift } = lifter({ home, data, imported: [], responses: [] });
  const plan = await lift.preview("chat-4", { maxArchiveBytes: 16 * 1024 * 1024 });
  assert.equal(calls.length, 0);
  assert.equal(plan.sessionFiles.length, 2);
  assert.ok(plan.archiveBytes > 0 && plan.fitsNatively);
  assert.deepEqual(plan.folder, { path: folder, name: "site", files: 1, bytes: 120, workspaces: [{ path: folder, name: "site", files: 1, bytes: 120 }] });
  assert.equal((await lift.preview("chat-4", { maxArchiveBytes: 10 })).fitsNatively, false);
});

test("reads availability from the platform and treats any refusal as off", async () => {
  const { data } = world();
  const ask = (answer) => new CloudLift({ api: { request: async () => { if (answer instanceof Error) throw answer; return answer; } }, repos: {}, chats: localChats, dataDir: () => data });
  assert.deepEqual(await ask({ available: true, maxArchiveBytes: 1024 }).available(), { maxArchiveBytes: 1024 });
  assert.equal(await ask(Object.assign(new Error("off"), { status: 404 })).available(), null);
  assert.equal(await ask(Object.assign(new Error("down"), { status: 503 })).available(), null);
});

test("does not hold the chat menu on a platform that never answers", { timeout: 10_000 }, async () => {
  const { data } = world();
  const silent = new CloudLift({ api: { request: () => new Promise(() => {}) }, repos: {}, chats: localChats, dataDir: () => data });
  const started = Date.now();
  assert.equal(await silent.available(), null);
  assert.ok(Date.now() - started < 5000);
});


test("preview measures a real project archive and removes its scratch file", async (t) => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const { LocalRepos, commandRunner } = require("../src/main/pull-request");
  const scratch = path.join(w.base, "scratch");
  fs.mkdirSync(scratch);
  const repos = new LocalRepos({ api: {}, run: commandRunner(() => ""), tmpdir: scratch });
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "real-project" });
  localChats.updateChat(w.data, "real-project", { cliSessionId: CODEX_ID });
  const lift = new CloudLift({ api: {}, repos, chats: localChats, dataDir: () => w.data, env: {}, home: w.home });
  const plan = await lift.preview("real-project", { maxArchiveBytes: 16 * 1024 * 1024 });
  assert.equal(plan.folder.error, undefined);
  assert.equal(plan.folder.name, "site");
  assert.ok(plan.folder.files > 1);
  assert.ok(plan.folder.bytes > 0);
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(fs.readFileSync(path.join(w.folder, "notes.txt"), "utf8"), "draft one\n");
});

for (const stage of ["created", "import"]) test(`a stopped handoff after ${stage} keeps the cloud target without marking or reviving the source chat`, async (t) => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "stoppable" });
  localChats.updateChat(w.data, "stoppable", { cliSessionId: CODEX_ID });
  let cancelled = false, imports = 0, created;
  const lift = new CloudLift({ api: { request: async () => ({ playgroundId: "branch_target", sessionId: "sess_target", mode: "native" }) },
    repos: { importFolder: async () => { imports += 1; cancelled = true; localChats.deleteChat(w.data, "stoppable"); return { name: "site" }; } },
    chats: localChats, dataDir: () => w.data, home: w.home, env: {},
  });
  const answer = await lift.lift("stoppable", {
    agentType: "codex", copyFolder: true, context: { actorId: "test-actor" }, cancelled: () => cancelled,
    onCreated: (target) => { created = target; if (stage === "created") cancelled = true; },
  });
  assert.equal(answer, null);
  assert.deepEqual(created, { threadId: "branch_target", sessionId: "sess_target" });
  assert.equal(imports, stage === "created" ? 0 : 1);
  const entry = localChats.listChats(w.data).find((chat) => chat.chatId === "stoppable");
  if (stage === "import") assert.equal(entry, undefined, "a delayed upload cannot revive a deleted chat");
  else { assert.equal(entry.lifted, undefined); assert.ok(entry.liftRequest.requestId, "a retry keeps its existing idempotent handoff"); }
});

for (const agent of ["claude_code", "codex"]) test(`${agent} carries its explicit local model and effort into a stable cloud handoff request`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const model = agent === "claude_code" ? "sonnet" : "gpt-local-exact";
  localChats.createChat(w.data, { agent, folder: w.folder, chatId: "chosen-engine" });
  localChats.updateChat(w.data, "chosen-engine", { cliSessionId: agent === "claude_code" ? CLAUDE_ID : CODEX_ID, model, effort: "low" });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("temporarily offline"), { playgroundId: "thread_chosen", sessionId: "session_chosen", mode: "native" }] });
  await assert.rejects(lift.lift("chosen-engine", { agentType: agent, copyFolder: false, context: { actorId: "test-actor" } }), /offline/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.equal(saved.model, model); assert.equal(saved.effort, "low");
  await lift.lift("chosen-engine", { agentType: agent, copyFolder: false, context: { actorId: "test-actor" } });
  assert.equal(calls[0].body.llm, model); assert.equal(calls[0].body.reasoningEffort, "low");
  assert.deepEqual(calls[1].body, calls[0].body);
});

test("a deliberate local model change creates a new immutable handoff request instead of changing its previous payload", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "claude_code", folder: w.folder, chatId: "changed-engine" });
  localChats.updateChat(w.data, "changed-engine", { cliSessionId: CLAUDE_ID, model: "sonnet", effort: "low" });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline"), { playgroundId: "old_target", sessionId: "old_session" }, {}, new Error("offline")] });
  await assert.rejects(lift.lift("changed-engine", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } }), /offline/);
  localChats.updateChat(w.data, "changed-engine", { model: "haiku" });
  await assert.rejects(lift.lift("changed-engine", { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } }), /offline/);
  assert.deepEqual(calls[0].body, calls[1].body, "recover the previous target using its original payload");
  assert.equal(calls[2].route, "/threads/old_target/interrupt");
  assert.notEqual(calls[0].body.requestId, calls[3].body.requestId);
  assert.equal(calls[0].body.llm, "sonnet"); assert.equal(calls[3].body.llm, "haiku");
});

for (const mode of ["native", "transcript"]) test(`${mode} retries unchanged Codex bytes exactly but retires the old target before continuing changed history`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "immutable" });
  localChats.updateChat(w.data, "immutable", { cliSessionId: CODEX_ID, title: "Keep working" });
  const agentType = mode === "native" ? "codex" : "claude_code";
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline"), new Error("offline"), { playgroundId: "old", sessionId: "old_session" }, {}, new Error("offline")] });
  const options = { agentType, copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("immutable", options), /offline/);
  await assert.rejects(lift.lift("immutable", options), /offline/);
  assert.deepEqual(calls[0].body, calls[1].body);
  const file = sessionFiles("codex", CODEX_ID, { home: w.home, env: {} });
  fs.appendFileSync(path.join(file.root, file.transcript), `${JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "Another completed turn" } })}\n`);
  await assert.rejects(lift.lift("immutable", options), /offline/);
  assert.deepEqual(calls[2].body, calls[0].body);
  assert.equal(calls[3].route, "/threads/old/interrupt");
  assert.notEqual(calls[4].body.requestId, calls[0].body.requestId);
  if (mode === "native") assert.notEqual(calls[4].body.native.archive, calls[0].body.native.archive);
  else assert.notEqual(calls[4].body.transcript.sha256, calls[0].body.transcript.sha256);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.equal(saved.snapshot.length, 64);
  assert.equal("native" in saved && typeof saved.native === "object", false);
  const snapshot = lift.requestFile(saved.requestId);
  assert.equal(fs.statSync(snapshot).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(snapshot, "utf8")), calls[4].body);
});

test("renaming beyond the transmitted title prefix retains the request, while a changed prefix gets a new request", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "rename" });
  localChats.updateChat(w.data, "rename", { cliSessionId: CODEX_ID, title: "a".repeat(120) + " old suffix" });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline"), new Error("offline"), { playgroundId: "old", sessionId: "old_s" }, {}, new Error("offline")] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("rename", options), /offline/);
  localChats.renameChat(w.data, "rename", "a".repeat(120) + " new suffix");
  await assert.rejects(lift.lift("rename", options), /offline/);
  assert.deepEqual(calls[0].body, calls[1].body);
  localChats.renameChat(w.data, "rename", "Different title");
  await assert.rejects(lift.lift("rename", options), /offline/);
  assert.deepEqual(calls[2].body, calls[0].body);
  assert.notEqual(calls[4].body.requestId, calls[0].body.requestId);
  assert.equal(calls[4].body.title, "Different title");
});

test("a new native session id cannot reuse the previous session's request", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const nextId = "another-native-session";
  const found = sessionFiles("codex", CODEX_ID, { home: w.home, env: {} });
  fs.writeFileSync(path.join(path.dirname(path.join(found.root, found.transcript)), `rollout-next-${nextId}.jsonl`), `${JSON.stringify({ type: "session_meta", payload: { id: nextId, cli_version: "0.162.1", model: "gpt-5.5" } })}\n`);
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "new-native" });
  localChats.updateChat(w.data, "new-native", { cliSessionId: CODEX_ID });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline"), { playgroundId: "old", sessionId: "old_s" }, {}, new Error("offline")] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("new-native", options), /offline/);
  localChats.updateChat(w.data, "new-native", { cliSessionId: nextId });
  await assert.rejects(lift.lift("new-native", options), /offline/);
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.notEqual(calls[3].body.requestId, calls[0].body.requestId);
  assert.equal(calls[3].body.source.nativeSessionId, nextId);
});

test("a target stopped during upload is recovered by exact identity before replacing its snapshot", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "upload-stop" });
  localChats.updateChat(w.data, "upload-stop", { cliSessionId: CODEX_ID, title: "Original" });
  let cancelled = false;
  const calls = [], seen = [];
  const lift = new CloudLift({ api: { request: async (method, route, body) => { calls.push({ method, route, body }); return route === "/threads/continue" ? { playgroundId: "old_target", sessionId: "old_session", mode: "native" } : {}; } },
    repos: { importFolder: async () => { cancelled = true; return { name: "site" }; } },
    chats: localChats, dataDir: () => w.data, home: w.home, env: {},
  });
  assert.equal(await lift.lift("upload-stop", { agentType: "codex", copyFolder: true, context: { actorId: "test-actor" }, cancelled: () => cancelled, onCreated: (target) => seen.push(target) }), null);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.deepEqual(saved.target, { threadId: "old_target", sessionId: "old_session" });
  localChats.renameChat(w.data, "upload-stop", "New title");
  cancelled = false;
  lift.api.request = async (method, route, body) => { calls.push({ method, route, body }); return route === "/threads/continue" ? { playgroundId: "new_target", sessionId: "new_session", mode: "native" } : {}; };
  await lift.lift("upload-stop", { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" }, onCreated: (target) => seen.push(target) });
  assert.equal(calls[1].route, "/threads/old_target/interrupt");
  assert.equal(calls.filter((call) => call.route === "/threads/continue").length, 2, "known target needs no extra admission replay");
  assert.deepEqual(seen.map((target) => target.threadId), ["old_target", "new_target"]);
  assert.equal(calls.some((call) => call.route === "/threads/new_target/interrupt"), false);
  assert.equal(fs.existsSync(lift.requestFile(saved.requestId)), false);
  assert.deepEqual(fs.readdirSync(path.dirname(lift.requestFile(saved.requestId))), []);
});

for (const changed of ["owner", "workspace"]) test(`a changed ${changed} cannot replay a previous transfer under different authority`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "authority" });
  localChats.updateChat(w.data, "authority", { cliSessionId: CODEX_ID });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline")] });
  const context = { actorId: "original-subject", workspace: "original", bearerToken: "not-persisted" };
  await assert.rejects(lift.lift("authority", { agentType: "codex", copyFolder: false, context }), /offline/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.equal(fs.readFileSync(lift.requestFile(saved.requestId), "utf8").includes("not-persisted"), false);
  await assert.rejects(lift.lift("authority", { agentType: "codex", copyFolder: false, context: { ...context, ...(changed === "owner" ? { actorId: "different-subject" } : { workspace: "other" }) } }), { code: "transfer_owner_changed" });
  assert.equal(calls.length, 1);
});

test("a failed old-target interrupt preserves recovery and does not allocate a replacement", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "retirement" });
  localChats.updateChat(w.data, "retirement", { cliSessionId: CODEX_ID, title: "Before" });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline"), { playgroundId: "old", sessionId: "old_s" }, new Error("interrupt unavailable")] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("retirement", options), /offline/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  localChats.renameChat(w.data, "retirement", "After");
  await assert.rejects(lift.lift("retirement", options), /interrupt unavailable/);
  assert.equal(calls.length, 3);
  assert.equal(localChats.listChats(w.data)[0].liftRequest.requestId, saved.requestId);
  assert.ok(fs.existsSync(lift.requestFile(saved.requestId)));
});

test("an ownerless legacy pending request is refused without replay or a replacement target", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "legacy" });
  localChats.updateChat(w.data, "legacy", { cliSessionId: CODEX_ID, liftRequest: { requestId: "legacy-pending-request", requestedAt: "2026-10-11T21:40:00.000Z", agentType: "codex", native: true } });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [] });
  await assert.rejects(lift.lift("legacy", { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } }), { code: "transfer_owner_changed" });
  assert.equal(calls.length, 0);
});

for (const native of [true, false]) test(`a changed synced chat reuses its admitted ${native ? "native" : "transcript"} child and supplies the latest local context`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "synced-changed" });
  localChats.updateChat(w.data, "synced-changed", { cliSessionId: CODEX_ID, title: "Original title" });
  const calls = [], uploads = [];
  let responses = [new Error("offline"), { playgroundId: "same_thread", sessionId: "same_session", mode: native ? "native" : "transcript" }];
  const lift = new CloudLift({ api: { request: async (method, route, body) => { calls.push({ method, route, body }); const response = responses.shift(); if (response instanceof Error) throw response; return response; } },
    repos: { importFolder: async ({ folder, sessionId }) => { uploads.push({ sessionId, transcript: fs.readFileSync(path.join(folder, "transcript.jsonl"), "utf8") }); return { name: "agentsky-local-chat" }; } },
    chats: localChats, dataDir: () => w.data, home: w.home, env: {}, syncedCopy: () => "original_mirror",
  });
  const options = { agentType: native ? "codex" : "claude_code", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("synced-changed", options), /offline/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  const found = sessionFiles("codex", CODEX_ID, { home: w.home, env: {} });
  fs.appendFileSync(path.join(found.root, found.transcript), `${JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "Latest LOCAL_CONTEXT_MARKER" } })}\n`);
  localChats.renameChat(w.data, "synced-changed", "Current title");
  const lifted = await lift.lift("synced-changed", options);
  assert.equal(calls.length, 2, "recover the already admitted continuation without another clone");
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.equal(calls[1].body.requestId, saved.requestId);
  assert.equal(lifted.threadId, "same_thread");
  assert.equal(lifted.reusedContinuation, true);
  assert.equal(lifted.continuationReason, "local_context_updated");
  assert.equal(lifted.contextUpdated, true);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].sessionId, "same_session");
  assert.match(uploads[0].transcript, /LOCAL_CONTEXT_MARKER/);
  const pending = lift.pendingNote("same_thread");
  assert.match(pending.note, /latest local conversation.*\/workspace\/agentsky-local-chat\/transcript.jsonl; read it first before continuing/);
  lift.noteSent("synced-changed");
  assert.equal(lift.pendingNote("same_thread"), null);
  assert.equal(fs.existsSync(lift.requestFile(saved.requestId)), false);
});

for (const change of [{ model: "different-model" }, { effort: "high" }, { agentType: "claude_code" }]) test(`a synced continuation refuses a different ${Object.keys(change)[0]} and identifies its existing child`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "synced-selection" });
  localChats.updateChat(w.data, "synced-selection", { cliSessionId: CODEX_ID, model: "original-model", effort: "low" });
  const { calls, lift } = lifter({ ...w, imported: [], syncedCopy: () => "original_mirror", responses: [new Error("offline"), { playgroundId: "existing_thread", sessionId: "existing_session" }, {}] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("synced-selection", options), /offline/);
  if (!change.agentType) localChats.updateChat(w.data, "synced-selection", change);
  await assert.rejects(lift.lift("synced-selection", { ...options, ...(change.agentType ? { agentType: change.agentType } : {}) }), (error) => {
    assert.equal(error.code, "transfer_selection_changed");
    assert.match(error.message, /already continues in the cloud/);
    assert.deepEqual(error.existingContinuation, { threadId: "existing_thread", sessionId: "existing_session" });
    return true;
  });
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.equal(calls.length, 2, "selection refusal must not leave an independent interrupt able to stop a later retry");
  assert.deepEqual(localChats.listChats(w.data)[0].liftRequest.target, { threadId: "existing_thread", sessionId: "existing_session" });
});

test("source deletion can remove its inactive private request payload through the existing request owner", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "discarded" });
  localChats.updateChat(w.data, "discarded", { cliSessionId: CODEX_ID });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline")] });
  await assert.rejects(lift.lift("discarded", { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } }), /offline/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.ok(fs.existsSync(lift.requestFile(saved.requestId)));
  await lift.cleanupRequest("discarded");
  localChats.deleteChat(w.data, "discarded");
  await lift.cleanupRequest("discarded");
  assert.equal(fs.existsSync(lift.requestFile(saved.requestId)), false);
  assert.equal(calls.length, 1, "cleanup does not replay or allocate a cloud target");
});

const parserRefusal = () => Object.assign(new Error("llm must name an offered model"), { status: 400, code: "invalid_request" });

test("an explicit pre-admission parser refusal releases the immutable request so a corrected model is actually sent", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "corrected-parser" });
  localChats.updateChat(w.data, "corrected-parser", { cliSessionId: CODEX_ID, model: "invalid-model" });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [parserRefusal(), { playgroundId: "valid_thread", sessionId: "valid_session", mode: "native" }] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("corrected-parser", options), { code: "invalid_request", status: 400 });
  assert.equal(localChats.listChats(w.data)[0].liftRequest, null);
  assert.equal(fs.existsSync(lift.requestFile(calls[0].body.requestId)), false);
  localChats.updateChat(w.data, "corrected-parser", { model: "valid-model" });
  const result = await lift.lift("corrected-parser", options);
  assert.equal(result.threadId, "valid_thread");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.llm, "valid-model");
  assert.notEqual(calls[1].body.requestId, calls[0].body.requestId);
});

for (const mirrored of [false, true]) test(`a pre-admission refusal while recovering an ambiguous ${mirrored ? "synced" : "local"} request sends the corrected payload in the same attempt`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "corrected-recovery" });
  localChats.updateChat(w.data, "corrected-recovery", { cliSessionId: CODEX_ID, model: "invalid-model" });
  const ambiguous = Object.assign(new Error("unavailable"), { status: 503, code: "unavailable" });
  const { calls, lift } = lifter({ ...w, imported: [], syncedCopy: () => mirrored ? "mirror_id" : null, responses: [ambiguous, parserRefusal(), { playgroundId: "valid_thread", sessionId: "valid_session", mode: "native" }] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("corrected-recovery", options), { status: 503 });
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.ok(fs.existsSync(lift.requestFile(saved.requestId)), "ambiguous refusal retains recovery payload");
  localChats.updateChat(w.data, "corrected-recovery", { model: "valid-model" });
  const result = await lift.lift("corrected-recovery", options);
  assert.equal(result.threadId, "valid_thread");
  assert.equal(calls.length, 3, "no interrupt or extra clone is needed when the old request never admitted");
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.equal(calls[2].body.llm, "valid-model");
  assert.notEqual(calls[2].body.requestId, saved.requestId);
  assert.equal(fs.existsSync(lift.requestFile(saved.requestId)), false);
});

for (const failure of [{ status: 422, code: "invalid_request" }, { status: 503, code: "invalid_request" }, { status: 400, code: "unknown" }, { code: "invalid_request" }]) test(`a refusal without the exact pre-admission boundary preserves request recovery: ${JSON.stringify(failure)}`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "ambiguous-preserved" });
  localChats.updateChat(w.data, "ambiguous-preserved", { cliSessionId: CODEX_ID });
  const { lift } = lifter({ ...w, imported: [], responses: [Object.assign(new Error("refused"), failure)] });
  await assert.rejects(lift.lift("ambiguous-preserved", { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } }), /refused/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  assert.ok(saved.requestId);
  assert.ok(fs.existsSync(lift.requestFile(saved.requestId)));
});

test("an interrupt refusal with the same error tuple cannot erase an admitted request", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "interrupt-boundary" });
  localChats.updateChat(w.data, "interrupt-boundary", { cliSessionId: CODEX_ID, title: "Old" });
  const { calls, lift } = lifter({ ...w, imported: [], responses: [new Error("offline"), { playgroundId: "admitted", sessionId: "admitted_session" }, parserRefusal()] });
  const options = { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("interrupt-boundary", options), /offline/);
  const saved = localChats.listChats(w.data)[0].liftRequest;
  localChats.renameChat(w.data, "interrupt-boundary", "New");
  await assert.rejects(lift.lift("interrupt-boundary", options), { status: 400, code: "invalid_request" });
  assert.equal(calls.length, 3);
  assert.equal(calls[2].route, "/threads/admitted/interrupt");
  assert.equal(localChats.listChats(w.data)[0].liftRequest.requestId, saved.requestId);
  assert.ok(fs.existsSync(lift.requestFile(saved.requestId)));
});

for (const agent of ["claude_code", "codex"]) test(`${agent} Default inherits the latest main native model and effective effort without pinning the picker`, async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const id = agent === "codex" ? CODEX_ID : CLAUDE_ID;
  const found = sessionFiles(agent, id, { env: {}, home: w.home });
  const records = agent === "claude_code" ? [
    { type: "assistant", effort: "high", message: { model: "claude-opus-5-5", content: [] } },
    { type: "assistant", effort: "low", message: { model: "claude-sonnet-5-5", content: [] } },
    { type: "assistant", isSidechain: true, effort: "high", message: { model: "claude-haiku-4-5", content: [] } },
    { type: "assistant", isMeta: true, effort: "high", message: { model: "claude-opus-5-5", content: [] } },
    { type: "assistant", effort: "high", message: { model: "<synthetic>", content: [] } },
  ] : [
    { type: "turn_context", payload: { model: "gpt-old", effort: "high" } },
    { type: "turn_context", payload: { model: "gpt-5.5", reasoning_effort: "low" } },
  ];
  fs.appendFileSync(path.join(found.root, found.transcript), records.map(JSON.stringify).join("\n") + "\n");
  localChats.createChat(w.data, { agent, folder: w.folder, chatId: "default" });
  localChats.updateChat(w.data, "default", { cliSessionId: id, model: null, effort: null });
  const { lift, calls } = lifter({ ...w, imported: [], responses: [{ playgroundId: "target", sessionId: "session", mode: "native" }] });
  const plan = await lift.preview("default", {});
  const expected = agent === "claude_code" ? "claude-sonnet-5-5" : "gpt-5.5";
  assert.deepEqual(plan.selection, { model: expected, effort: "low" });
  await lift.lift("default", { agentType: agent, copyFolder: false, context: { actorId: "test-actor" }, selection: plan.selection });
  assert.equal(calls[0].body.llm, expected);
  assert.equal(calls[0].body.reasoningEffort, "low");
  assert.equal(localChats.listChats(w.data)[0].model, null);
  assert.equal(localChats.listChats(w.data)[0].effort, null);
});

test("an explicit picker choice wins over the recorded default and a measured selection is frozen through admission", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "claude_code", chatId: "explicit" });
  localChats.updateChat(w.data, "explicit", { cliSessionId: CLAUDE_ID, model: "haiku", effort: "medium" });
  const { lift, calls } = lifter({ ...w, imported: [], responses: [new Error("offline"), { playgroundId: "old", sessionId: "old_session" }, {}, new Error("offline")] });
  const plan = await lift.preview("explicit", {});
  assert.deepEqual(plan.selection, { model: "haiku", effort: "medium" });
  const found = sessionFiles("claude_code", CLAUDE_ID, { env: {}, home: w.home });
  fs.appendFileSync(path.join(found.root, found.transcript), JSON.stringify({ type: "assistant", effort: "high", message: { model: "claude-opus-5-5", content: [] } }) + "\n");
  const options = { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" }, selection: plan.selection };
  await assert.rejects(lift.lift("explicit", options), /offline/);
  localChats.updateChat(w.data, "explicit", { model: "sonnet", effort: "low" });
  await assert.rejects(lift.lift("explicit", { ...options, selection: undefined }), /offline/);
  assert.deepEqual(calls[1].body, calls[0].body, "recover admitted identity using its exact original payload");
  assert.equal(calls[1].body.llm, "haiku");
  assert.equal(calls[3].body.llm, "sonnet");
});

test("an unknown Default model refuses preview and admission before any upload or HTTP", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const found = sessionFiles("claude_code", CLAUDE_ID, { env: {}, home: w.home });
  fs.writeFileSync(path.join(found.root, found.transcript), JSON.stringify({ type: "user", message: { content: "No assistant model yet" } }) + "\n");
  localChats.createChat(w.data, { agent: "claude_code", chatId: "unknown", folder: w.folder });
  localChats.updateChat(w.data, "unknown", { cliSessionId: CLAUDE_ID, model: null });
  const { lift, calls } = lifter({ ...w, imported: [], responses: [] });
  lift.repos.pack = () => { throw new Error("must not pack an unknown-model transfer"); };
  await assert.rejects(lift.preview("unknown", {}), { code: "transfer_model_unknown" });
  await assert.rejects(lift.lift("unknown", { agentType: "claude_code", copyFolder: true, context: { actorId: "test-actor" } }), { code: "transfer_model_unknown" });
  assert.deepEqual(calls, []);
  assert.equal(localChats.listChats(w.data)[0].liftRequest, undefined);
});

test("a changed Default transcript recovers the old admitted model exactly before creating its new snapshot", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "claude_code", chatId: "default-retry" });
  localChats.updateChat(w.data, "default-retry", { cliSessionId: CLAUDE_ID, model: null });
  const { lift, calls } = lifter({ ...w, imported: [], responses: [new Error("offline"), { playgroundId: "old", sessionId: "old_session" }, {}, new Error("offline")] });
  const options = { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("default-retry", options), /offline/);
  const found = sessionFiles("claude_code", CLAUDE_ID, { env: {}, home: w.home });
  fs.appendFileSync(path.join(found.root, found.transcript), JSON.stringify({ type: "assistant", effort: "high", message: { model: "claude-opus-5-5", content: [] } }) + "\n");
  await assert.rejects(lift.lift("default-retry", options), /offline/);
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.equal(calls[1].body.llm, "claude-sonnet-5-5");
  assert.equal(calls[3].body.llm, "claude-opus-5-5");
  assert.notEqual(calls[3].body.requestId, calls[0].body.requestId);
});

test("an intentional other-harness transcript conversion retains target model defaults instead of sending the incompatible source model", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "claude_code", chatId: "other" });
  localChats.updateChat(w.data, "other", { cliSessionId: CLAUDE_ID, model: "sonnet", effort: "high" });
  const { lift, calls } = lifter({ ...w, imported: [], responses: [{ playgroundId: "codex_target", sessionId: "codex_session", mode: "transcript" }] });
  const result = await lift.lift("other", { agentType: "codex", copyFolder: false, context: { actorId: "test-actor" } });
  assert.equal(result.agentType, "codex"); assert.equal(result.mode, "transcript");
  assert.equal("llm" in calls[0].body, false);
  assert.equal("reasoningEffort" in calls[0].body, false);
});

test("pre-admission recovery keeps the measured model even if the picker changes during the old request", async (t) => {
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "claude_code", chatId: "measured-recovery" });
  localChats.updateChat(w.data, "measured-recovery", { cliSessionId: CLAUDE_ID, model: "retired-model" });
  const rejected = Object.assign(new Error("invalid model"), { status: 400, code: "invalid_request" });
  const { lift, calls } = lifter({ ...w, imported: [], responses: [new Error("offline"), rejected, { playgroundId: "target", sessionId: "session", mode: "native" }] });
  const options = { agentType: "claude_code", copyFolder: false, context: { actorId: "test-actor" } };
  await assert.rejects(lift.lift("measured-recovery", options), /offline/);
  localChats.updateChat(w.data, "measured-recovery", { model: "sonnet" });
  const plan = await lift.preview("measured-recovery", {});
  const request = lift.api.request;
  lift.api.request = (...args) => {
    if (calls.length === 1) localChats.updateChat(w.data, "measured-recovery", { model: "opus" });
    return request(...args);
  };
  await lift.lift("measured-recovery", { ...options, selection: plan.selection });
  assert.deepEqual(calls.map((call) => call.body.llm), ["retired-model", "retired-model", "sonnet"]);
});

test("an archived Codex rollout restores under the existing sessions layout with unchanged bytes", async (t) => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const active = sessionFiles("codex", CODEX_ID, { env: {}, home: w.home });
  const original = fs.readFileSync(path.join(active.root, active.transcript));
  const archived = `archived_sessions/${path.basename(active.transcript)}`;
  fs.mkdirSync(path.join(active.root, "archived_sessions"));
  fs.renameSync(path.join(active.root, active.transcript), path.join(active.root, archived));
  const found = sessionFiles("codex", CODEX_ID, { env: { CODEX_HOME: active.root }, home: "/unused" });
  assert.deepEqual(found.files, [archived]);
  assert.equal(found.transcript, archived);
  const { archive, manifest } = buildCheckpoint({ agent: "codex", nativeId: CODEX_ID, version: "0.162.1", createdAt: 1_791_000_000_000, root: found.root, files: found.files });
  const restored = `sessions/${path.basename(archived)}`;
  assert.deepEqual(manifest.files.map((file) => file.path), [restored, "codex-thread.json"]);
  assert.equal(manifest.files[0].sha256, crypto.createHash("sha256").update(original).digest("hex"));
  assert.equal(unzip(archive, "-p", `files/${restored}`), original.toString());
  assert.equal(JSON.parse(unzip(archive, "-p", "files/codex-thread.json")).threadId, CODEX_ID);
  assert.ok(fs.readFileSync(path.join(found.root, archived)).equals(original));
  assert.equal(fs.existsSync(path.join(found.root, active.transcript)), false);
  localChats.createChat(w.data, { agent: "codex", folder: w.folder, chatId: "archived-fixture" });
  localChats.updateChat(w.data, "archived-fixture", { cliSessionId: CODEX_ID });
  const { LocalRepos, commandRunner } = require("../src/main/pull-request");
  const scratch = path.join(w.base, "archive-scratch");
  fs.mkdirSync(scratch);
  const calls = [];
  const lift = new CloudLift({ api: { request: async (...args) => { calls.push(args); throw new Error("Preview must not use HTTP"); } },
    repos: new LocalRepos({ api: {}, run: commandRunner(() => ""), tmpdir: scratch }),
    chats: localChats, dataDir: () => w.data, env: {}, home: w.home,
  });
  const plan = await lift.preview("archived-fixture", { maxArchiveBytes: 16 * 1024 * 1024 });
  assert.deepEqual(plan.sessionFiles.map((file) => file.path), [path.join(found.root, archived)]);
  assert.equal(plan.selection.model, "gpt-5.5");
  assert.equal(plan.folder.path, w.folder);
  assert.ok(plan.folder.files > 1);
  assert.ok(plan.folder.bytes > 0);
  assert.equal(plan.fitsNatively, true);
  assert.equal((await lift.preview("archived-fixture", { maxArchiveBytes: 10 })).fitsNatively, false);
  assert.equal(calls.length, 0);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test("Codex active identity wins over an archive, and mismatched headers and symlinks cannot supply it", (t) => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const active = sessionFiles("codex", CODEX_ID, { env: {}, home: w.home });
  const directory = path.join(active.root, "archived_sessions");
  fs.mkdirSync(directory);
  const archive = path.join(directory, `rollout-new-${CODEX_ID}.jsonl`);
  fs.writeFileSync(archive, JSON.stringify({ type: "session_meta", payload: { id: CODEX_ID, model: "wrong-copy" } }) + "\n");
  fs.utimesSync(archive, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
  assert.deepEqual(sessionFiles("codex", CODEX_ID, { env: {}, home: w.home }).files, active.files);
  fs.rmSync(path.join(active.root, active.transcript));
  fs.writeFileSync(archive, JSON.stringify({ type: "session_meta", payload: { id: "someone-else" } }) + "\n");
  assert.throws(() => sessionFiles("codex", CODEX_ID, { env: {}, home: w.home }), { code: "session_missing" });
  fs.rmSync(archive);
  fs.symlinkSync(path.join(w.folder, "notes.txt"), archive);
  assert.throws(() => sessionFiles("codex", CODEX_ID, { env: {}, home: w.home }), { code: "session_missing" });
  assert.throws(() => sessionFiles("claude_code", `${CLAUDE_ID}/agent-child`, { env: {}, home: w.home }), { code: "no_session" });
});

for (const directory of ["sessions", "archived_sessions"]) test(`Codex checkpoint discovery refuses a linked ${directory} root`, (t) => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const root = path.join(w.home, ".codex");
  fs.rmSync(path.join(root, "sessions"), { recursive: true, force: true });
  const outside = path.join(w.base, "outside-native-store");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, `rollout-matching-${CODEX_ID}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id: CODEX_ID } }) + "\n");
  fs.symlinkSync(outside, path.join(root, directory));
  assert.throws(() => sessionFiles("codex", CODEX_ID, { env: { CODEX_HOME: root }, home: "/unused" }), { code: "session_missing" });
});

test("folder preview and continuation pass the same captured host permit to the canonical pack and import owners", async t => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  localChats.createChat(w.data, { agent: "claude_code", folder: w.folder, chatId: "host-pack" });
  localChats.updateChat(w.data, "host-pack", { cliSessionId: CLAUDE_ID });
  const context = { actorId: "test-actor", workspace: "team-a", bearerToken: "test-only-token", generation: 9 };
  let active = true;
  const options = { context, isCurrent: () => active, pathAllowed: file => file === w.folder || file.startsWith(`${w.folder}/`), authorization: { workspace: "team-a" } };
  let previewOptions, importOptions;
  const lift = new CloudLift({ api: { request: async (_method, _route, _body, received) => {
    assert.equal(received, context);
    return { playgroundId: "thread_host", sessionId: "session_host", mode: "native" };
  } }, repos: {
    pack: async (_folder, received) => { previewOptions = received; return { name: "site", files: 1, size: 10, dispose() {} }; },
    importFolder: async (payload, received) => { assert.equal(payload.context, context); importOptions = received; return { name: "site" }; },
  }, chats: localChats, dataDir: () => w.data, home: w.home, env: {} });
  await lift.preview("host-pack", { maxArchiveBytes: 16 * 1024 * 1024 }, undefined, options);
  assert.equal(previewOptions.pathAllowed, options.pathAllowed);
  assert.equal(previewOptions.context, options.context);
  assert.equal(previewOptions.isCurrent, options.isCurrent);
  await lift.lift("host-pack", { agentType: "claude_code", copyFolder: true, context, options });
  assert.equal(importOptions.pathAllowed, options.pathAllowed);
  assert.equal(importOptions.context, context);
  assert.equal(importOptions.isCurrent(), true);
  active = false;
  assert.equal(importOptions.isCurrent(), false);
});

test("generated transcript imports retain the host cancellation predicate without claiming its scratch folder was user-granted", async t => {
  const w = world();
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const context = { actorId: "test-actor", workspace: "team-a", bearerToken: "test-only-token" };
  const isCurrent = () => false;
  let received;
  const lift = new CloudLift({ api: {}, repos: { importFolder: async (payload, options) => { received = options; assert.equal(payload.context, context); } }, chats: localChats, dataDir: () => w.data, tmpdir: w.base });
  await lift.importFile("session-a", Buffer.from("transcript"), context, { isCurrent, pathAllowed: () => false });
  assert.equal(received.isCurrent, isCurrent);
  assert.equal(received.pathAllowed, undefined);
  assert.equal(fs.readdirSync(w.base).some(name => name.startsWith("agentsky-lift-")), false);
});

test('bounded main-session lookup reads no unrelated Codex records and supports non-v7 native ids', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'selected-native-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const folder = path.join(base, 'project'); fs.mkdirSync(folder);
  const sessions = path.join(base, '.codex/sessions/2024/01/03'); fs.mkdirSync(sessions, { recursive: true });
  const selected = path.join(sessions, `rollout-2024-01-03T00-00-00-${CLAUDE_ID}.jsonl`);
  fs.writeFileSync(selected, JSON.stringify({ type: 'session_meta', payload: { id: CLAUDE_ID, cwd: folder } })+'\n');
  fs.writeFileSync(path.join(sessions, 'rollout-unrelated.jsonl'), 'DO NOT READ\n');
  const opened = [], open = fs.openSync;
  t.mock.method(fs, 'openSync', function (file, ...args) { if (String(file).endsWith('.jsonl')) { opened.push(file); assert.equal(file, selected); } return open.call(this, file, ...args); });
  const found = sessionFiles('codex', CLAUDE_ID, { home: base, env: {}, folder, onlyMain: true, bounded: true });
  assert.deepEqual(found.files, [path.relative(found.root, selected)]);
  assert.equal(opened.length, 2);
  assert.throws(() => sessionFiles('codex', '../escape', { home: base, env: {}, folder, onlyMain: true, bounded: true }), { code: 'no_session' });
});

test('selected native lookup refuses folder mismatch, symlink and bounded traversal exhaustion', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'selected-native-deny-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const folder = path.join(base, 'project'), other = path.join(base, 'other'); fs.mkdirSync(folder); fs.mkdirSync(other);
  const project = path.join(base, '.claude/projects', folder.replace(/[^a-zA-Z0-9]/g, '-')); fs.mkdirSync(project, { recursive: true });
  const selected = path.join(project, `${CLAUDE_ID}.jsonl`); fs.writeFileSync(selected, JSON.stringify({ type: 'user', cwd: other, message: { content: 'wrong project' } })+'\n');
  assert.throws(() => sessionFiles('claude_code', CLAUDE_ID, { home: base, env: {}, folder, onlyMain: true, bounded: true }), { code: 'required_action' });
  fs.unlinkSync(selected); fs.symlinkSync(path.join(base, 'outside.jsonl'), selected); fs.writeFileSync(path.join(base, 'outside.jsonl'), '{}');
  assert.throws(() => sessionFiles('claude_code', CLAUDE_ID, { home: base, env: {}, folder, onlyMain: true, bounded: true }), { code: 'session_missing' });
  const sessions = path.join(base, '.codex/sessions'); fs.mkdirSync(sessions, { recursive: true });
  const opendir = fs.opendirSync;
  let visited = 0, closed = false;
  t.mock.method(fs, 'opendirSync', function (directory, ...args) { return directory === sessions ? { readSync() { return visited++ < 100001 ? { name: `unrelated-${visited}.jsonl`, isDirectory: () => false, isFile: () => true } : null; }, closeSync() { closed = true; } } : opendir.call(this, directory, ...args); });
  assert.throws(() => sessionFiles('codex', CODEX_ID, { home: base, env: {}, folder, onlyMain: true, bounded: true }), { code: 'required_action' });
  assert.equal(closed, true);
});

test("a meeting follow-up chat takes its meeting's name, never \"Local chat\"", () => {
  const { followUpTitle } = require("./support/meetings-plugin").meetingsModule("meeting-follow-up");
  assert.equal(followUpTitle({ title: null, app: "WeChat", structured: { title: "与maomao915讨论楚航谈判" } }), "与maomao915讨论楚航谈判");
  assert.equal(followUpTitle({ title: "Weekly sync", app: "Zoom" }), "Weekly sync");
  assert.equal(followUpTitle({ title: "  ", app: "WeChat" }), "WeChat call");
  assert.equal(followUpTitle({}), null);
  const index = fs.readFileSync(path.join(__dirname, "../../device-plugins/meetings/src/index.js"), "utf8");
  assert.match(index, /entry\.title === "Local chat"[\s\S]{0,120}followUp\.title\(entry\.chatId\)/, "follow-ups named before this are renamed from their meeting");
});

test("a meeting's actual input owner persists one-file bytes before admission and recovers after the lifted-to-sidecar crash window", async t => {
  const { MeetingFollowUp } = require("./support/meetings-plugin").meetingsModule("meeting-follow-up");
  const { LocalRepos, commandRunner } = require("../src/main/pull-request");
  const w = world(); t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  const note = path.join(w.folder, "selected.md"), sidecar = note.replace(/\.md$/, ".json"), context = { account: "owner", workspace: "alpha" };
  fs.writeFileSync(note, "# Selected original\n"); fs.writeFileSync(sidecar, JSON.stringify({ _context: context }));
  fs.writeFileSync(path.join(w.folder, "other-account.md"), "unrelated private meeting");
  fs.writeFileSync(path.join(w.folder, "other-account.json"), JSON.stringify({ _context: { account: "other" }, voices: [{ vector: [1, 2] }] }));
  const follow = new MeetingFollowUp({ directory: w.folder, context: () => context, agent: () => "codex", running: () => false,
    chat: id => localChats.listChats(w.data).find(entry => entry.chatId === id),
    start: async input => { localChats.createChat(w.data, input); localChats.updateChat(w.data, input.chatId, { cliSessionId: CODEX_ID }); } });
  const { chatId } = await follow.dispatch({ note });
  const entry = () => localChats.listChats(w.data).find(entry => entry.chatId === chatId);
  const archived = [], realRun = commandRunner(() => "");
  const repos = new LocalRepos({ api: {}, tmpdir: w.base, run: async (command, args, options) => command === "git" ? { code: 1, stdout: "", stderr: "" } : realRun(command, args, options) });
  repos.uploadInParts = async (_sessionId, packed) => {
    assert.equal(entry().liftRequest.target.sessionId, "sess_child");
    archived.push(execFileSync("tar", ["-tf", packed.archive], { encoding: "utf8" }).trim());
    assert.equal(execFileSync("tar", ["-xOf", packed.archive, "selected.md"], { encoding: "utf8" }), "# Selected original\n");
    return { name: packed.name, files: packed.files };
  };
  const lift = new CloudLift({ api: { request: async () => {
    const stored = entry().liftRequest;
    assert.deepEqual(stored.input.files, ["selected.md"]);
    assert.equal(stored.input.sha, crypto.createHash("sha256").update(fs.readFileSync(note)).digest("hex"));
    assert.deepEqual(stored.input.context, context);
    return { playgroundId: "thread_child", sessionId: "sess_child", mode: "native" };
  } }, repos, chats: localChats, dataDir: () => w.data, env: {}, home: w.home, selectedInput: (chat, options) => follow.cloudInput(chat, options) });
  assert.equal((await lift.preview(chatId, {})).folder.files, 1);
  await assert.rejects(lift.lift(chatId, { agentType: "codex", copyFolder: false, context: { actorId: "owner", workspace: "alpha" } }), { code: "transfer_input_required" });
  const target = await lift.lift(chatId, { agentType: "codex", copyFolder: true, context: { actorId: "owner", workspace: "alpha" } });
  assert.deepEqual(archived, ["selected.md"]);
  assert.equal(entry().liftRequest, null);
  assert.equal(JSON.parse(fs.readFileSync(sidecar)).followUp.cloud, undefined);
  fs.appendFileSync(note, "Human edit while app was closed\n");
  const restarted = new MeetingFollowUp({ ...follow, start: async () => assert.fail("No restart of the model"), cloudTurn: async () => null });
  await restarted.recoverCloud(chatId);
  const recovered = JSON.parse(fs.readFileSync(sidecar)).followUp.cloud;
  assert.equal(recovered.sessionId, target.sessionId); assert.equal(recovered.sha, target.input.sha);
  assert.notEqual(recovered.sha, crypto.createHash("sha256").update(fs.readFileSync(note)).digest("hex"));
  assert.match(fs.readFileSync(note, "utf8"), /Human edit/);
});

test("a native legacy full-copy fork keeps provenance without requiring or exporting its parent", t => {
  const w = paginatedWorld(t), id = crypto.randomUUID(), parent = crypto.randomUUID();
  const fork = w.write(id, { id, history_mode: "legacy", forked_from_id: parent }, [{ type: "response_item", ordinal: 1, payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Full copied native history" }] } }]);
  const found = w.find(id, { rolloutPath: path.join(w.root, fork.relative) });
  assert.deepEqual(found.files, [fork.relative]);
  assert.equal(found.byteLimits[fork.relative], fork.bytes.length);
});
});

coreGroup("continue-on-mac", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const localChats = require("../src/main/local-chats");
const { zip } = require("../src/main/continue-in-cloud");
const { MacContinue, leftTheList, checkpointFiles, landingNote } = require("../src/main/continue-on-mac");
const { nativeEnvironment } = require("../src/main/local-native-state");

const NATIVE = "7b0e2c4a-1f5d-4a8e-9c3b-2d6f8e1a4b7c";
const CODEX = "019a2b3c-4d5e-7f60-8192-a3b4c5d6e7f8";

function checkpoint(agent, files, nativeId = agent === "codex" ? CODEX : NATIVE, bodies = files) {
  const manifest = {
    format: "asteroids.native-checkpoint", format_version: 1, source_harness: agent, source_harness_version: "2.1.296",
    source_session_id: "sess-cloud", created_at: "2026-10-28T20:00:00Z",
    files: Object.entries(files).map(([relative, text]) => ({ path: relative, size: Buffer.byteLength(text), sha256: crypto.createHash("sha256").update(text).digest("hex") })),
    metadata: { native_session_id: nativeId },
  };
  return zip([{ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) }, ...Object.entries(bodies).map(([relative, text]) => ({ name: `files/${relative}`, data: Buffer.from(text) }))]);
}

const CLAUDE_TRANSCRIPT = [
  JSON.stringify({ type: "user", sessionId: NATIVE, cwd: "/workspace", message: { role: "user", content: "remember the word TANGERINE <app_context>\nSender's connected apps snapshot: none.\n</app_context>\n<agentsky-input-scope>[\"s\",\"m\"]</agentsky-input-scope>" } }),
  JSON.stringify({ type: "assistant", sessionId: NATIVE, message: { model: "claude-sonnet-5-5", content: [{ type: "text", text: "Noted: TANGERINE." }] } }),
].join("\n") + "\n";

function world({ files = { [`projects/-workspace/${NATIVE}.jsonl`]: CLAUDE_TRANSCRIPT, [`projects/-workspace/${NATIVE}/subagents/a.jsonl`]: "{}\n", "projects/-workspace/someone-else.jsonl": "{}\n" }, agent = "claude_code", workspaceCarried = false, statuses = ["checkpointing", "completed"], workspaceFiles = null } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "land-test-")));
  const home = path.join(base, "home");
  const data = path.join(base, "data");
  fs.mkdirSync(home, { recursive: true });
  const archive = checkpoint(agent, files);
  const calls = [];
  const queue = [...statuses];
  const handoff = (status) => ({ id: "handoff_1", status, workspace_carried: workspaceCarried, error: status === "failed" ? { code: "source_busy" } : null });
  const tree = workspaceFiles ?? { "": [{ name: "app.js", type: "file", size: 12 }, { name: "src", type: "directory" }, { name: "node_modules", type: "directory" }, { name: "big.bin", type: "file", size: 5 * 1024 * 1024 }], src: [{ name: "lib.js", type: "file", size: 9 }] };
  const bodies = { "app.js": "console.log(1)", "src/lib.js": "export {}" };
  const api = {
    apiBase: "https://api.test/api/v1",
    headers: () => ({}),
    async request(method, route, body, options) {
      calls.push({ method, route, body, options });
      if (method === "POST") return { handoff: handoff(queue.shift() ?? "completed") };
      if (route.startsWith("/session-handoffs/")) return { handoff: handoff(queue.shift() ?? "completed") };
      const listed = new URL(`https://x${route}`).searchParams.get("path");
      return { entries: tree[listed] ?? [], truncated: false };
    },
    async send(url) {
      calls.push({ method: "GET", route: url });
      const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
      const reply = (bytes) => ({ ok: true, headers: new Map([["x-content-sha256", sha(bytes)]]), arrayBuffer: async () => bytes });
      if (url.endsWith("/checkpoint")) return reply(archive);
      if (url.endsWith("/workspace")) return reply(Buffer.from("tarball"));
      const file = new URL(url).searchParams.get("path");
      return { ok: true, headers: new Map(), arrayBuffer: async () => Buffer.from(bodies[file]) };
    },
  };
  const untarred = [];
  const land = new MacContinue({ api, chats: localChats, dataDir: () => data, installed: () => true, env: {}, home, machine: "studio", now: () => 1_760_000_000_000, wait: async () => {}, untar: async (file, folder) => { untarred.push({ bytes: fs.readFileSync(file, "utf8"), folder }); } });
  return { base, home, data, api, calls, land, untarred };
}

test("restores the cloud conversation into its app profile and continues the same local session", async () => {
  const { home, data, calls, land } = world();
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix the build" }, { context: { workspace: "team" } });
  const post = calls.find((call) => call.method === "POST");
  assert.equal(post.route, "/sessions/sess_1/local-handoff");
  assert.deepEqual(post.body, { machine: "studio" });
  assert.match(post.options.idempotencyKey, /^[0-9a-f-]{36}$/);
  const native = nativeEnvironment(data).CLAUDE_CONFIG_DIR;
  assert.equal(fs.readFileSync(path.join(native, "projects", "-workspace", `${NATIVE}.jsonl`), "utf8"), CLAUDE_TRANSCRIPT);
  assert.ok(fs.existsSync(path.join(native, "projects", "-workspace", NATIVE, "subagents", "a.jsonl")));
  assert.ok(!fs.existsSync(path.join(native, "projects", "-workspace", "someone-else.jsonl")));
  assert.equal(fs.existsSync(path.join(home, ".claude", "projects")), false);
  assert.equal(entry.nativeState, true);
  assert.equal(entry.agent, "claude_code");
  assert.equal(entry.cliSessionId, NATIVE);
  assert.equal(entry.title, "Fix the build");
  assert.equal(entry.folder, path.join(home, "AgentSky", "Fix the build"));
  assert.equal(entry.workspace, "team");
  assert.equal(entry.model, "claude-sonnet-5-5");
  assert.deepEqual({ threadId: entry.landed.threadId, sessionId: entry.landed.sessionId, handoffId: entry.landed.handoffId, notePending: entry.landed.notePending }, { threadId: "pg_1", sessionId: "sess_1", handoffId: "handoff_1", notePending: true });
  const history = localChats.readHistory(data, entry.chatId).map(({ event }) => event);
  assert.deepEqual(history.map((event) => event.type), ["user.message", "agent.message"]);
  assert.equal(history[0].content[0].text, "remember the word TANGERINE");
  assert.equal(history[1].text, "Noted: TANGERINE.");
});

for (const agent of ["claude_code", "codex"]) test(`${agent}: a restored cloud checkpoint syncs only through its authorized landing folder`, async t => {
  const codex = [
    { type: "session_meta", payload: { id: CODEX, cwd: "/workspace" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Synthetic cloud history" }] } },
  ].map(record => JSON.stringify(record)).join("\n") + "\n";
  const f = world(agent === "codex" ? { agent, files: { [`sessions/rollout-${CODEX}.jsonl`]: codex } } : {});
  t.after(() => fs.rmSync(f.base, { recursive: true, force: true }));
  const entry = await f.land.continueHere({ threadId: "pg_return", sessionId: "sess_return", agentType: agent, title: "Synthetic returned chat" }, { context: { workspace: "team" } });
  assert.equal(entry.landed.nativeFolder, "/workspace");
  const { LocalSync } = require("../src/main/local-sync");
  const uploads = [];
  const sync = new LocalSync({ dataDir: f.data, home: f.home, env: {}, localChats: () => localChats.listChats(f.data), settings: { read: () => ({ localSync: { terminal: false } }) },
    api: localThreadsApi({ request: async (_method, _route, body) => { uploads.push(body); return {}; } }, { request: async method => method === "GET" ? { enabled: true } : { sessionId: "mirror-return" } }),
  });
  const options = { chatId: entry.chatId, context: { workspace: "team", bearerToken: "synthetic-transfer" }, authorization: { workspace: "team" }, isCurrent: () => true, destinationAllowed: value => value === "team", pathAllowed: value => value === entry.folder };
  await sync.syncNow(options);
  assert.equal(uploads.length, 1);
  assert.ok(uploads[0].messages.length > 0);
  localChats.updateChat(f.data, entry.chatId, { folder: path.join(f.home, "different-project") });
  await assert.rejects(sync.syncNow(options), { code: "required_action" });
  assert.equal(uploads.length, 1);
});

test("hears that the cloud session went on without a landed chat, and takes no more turns here", async () => {
  const { land, api, data } = world();
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  const request = api.request;
  let mark = { handoffId: "handoff_1" };
  api.request = async (method, route, body, options) => (method === "GET" && route === "/sessions/sess_1" ? { session: { continuedOnMac: mark } } : request(method, route, body, options));
  assert.equal(await land.wentBack(entry), false);
  assert.deepEqual(await land.sweepReturned(), []);
  mark = null;
  assert.equal(await land.wentBack(entry), true);
  const [changed] = await land.sweepReturned();
  assert.equal(changed.lifted.threadId, "pg_1");
  assert.equal(changed.lifted.mode, "returned");
  assert.equal(land.landedFrom("pg_1"), null);
  assert.equal(leftTheList(changed), true, "a chat with no turn of its own here gives way to the cloud row");
  localChats.updateChat(data, changed.chatId, { landed: { ...changed.landed, notePending: false } });
  assert.equal(leftTheList(localChats.listChats(data).find((row) => row.chatId === changed.chatId)), false, "turns taken here stay readable");
});

test("says nothing about a session it cannot reach", async () => {
  const { land, api } = world();
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  api.request = async () => { throw new Error("offline"); };
  assert.equal(await land.wentBack(entry), false);
});

test("brings a session back to the cloud and closes its landed chat", async () => {
  const { land, calls } = world();
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  const closed = await land.returnToCloud({ sessionId: "sess_1" });
  assert.ok(calls.some((call) => call.method === "POST" && call.route === "/sessions/sess_1/return-to-cloud"));
  assert.equal(closed.chatId, entry.chatId);
  assert.equal(closed.lifted.mode, "returned");
  assert.equal(await land.returnToCloud({ sessionId: "sess_other" }), null);
});

test("forgets the request when the chat went on in the cloud before this Mac took it", async () => {
  const { land, api, data } = world();
  const send = api.send;
  api.send = async (url) => (url.endsWith("/checkpoint") ? { ok: false, status: 409, json: async () => ({ error: { code: "handoff_returned", message: "went on" } }) } : send(url));
  await assert.rejects(land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" }), (error) => error.code === "handoff_returned");
  assert.ok(!fs.existsSync(path.join(data, "local-chats", "landings", "pg_1.json")));
});

for (const machineId of ["mac_1", null]) test(`a restore that fails ${machineId ? "on a connected Mac brings the chat back to the cloud" : "on a Mac with no machine id leaves the move as it is"}`, async () => {
  const { api, calls, data, home } = world({ workspaceCarried: true });
  const send = api.send;
  const sent = [];
  api.headers = (extra) => extra;
  api.send = async (url, options) => { sent.push(options.headers); return send(url); };
  const land = new MacContinue({ api, chats: localChats, dataDir: () => data, installed: () => true, machineId: () => machineId, env: {}, home, machine: "studio", now: () => 1_760_000_000_000, wait: async () => {}, untar: async () => { throw Object.assign(new Error("could not unpack"), { code: "workspace_unpack_failed" }); } });
  await assert.rejects(land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" }), { code: "workspace_unpack_failed" });
  assert.deepEqual(sent, machineId ? [{ "x-agentsky-machine": "mac_1" }, { "x-agentsky-machine": "mac_1" }] : [{}, {}]);
  assert.equal(calls.filter((call) => call.method === "POST" && call.route === "/sessions/sess_1/return-to-cloud").length, machineId ? 1 : 0);
  assert.equal(land.landedFrom("pg_1"), null);
  assert.ok(fs.existsSync(path.join(data, "local-chats", "landings", "pg_1.json")), "the retry keeps its request");
});

test("copies the cloud folder file by file when the archive was not carried, leaving rebuildable and large files", async () => {
  const { land } = world();
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix the build" });
  assert.equal(fs.readFileSync(path.join(entry.folder, "app.js"), "utf8"), "console.log(1)");
  assert.equal(fs.readFileSync(path.join(entry.folder, "src", "lib.js"), "utf8"), "export {}");
  assert.ok(!fs.existsSync(path.join(entry.folder, "node_modules")));
  assert.deepEqual({ copied: entry.landed.folderCopied, skipped: entry.landed.skipped }, { copied: true, skipped: 2 });
  assert.match(landingNote(entry.landed), /copied to .*Fix the build.*2 files were left in the cloud \(node_modules folders, too large\)/);
});

test("unpacks a carried workspace archive into the new folder", async () => {
  const { land, untarred, calls } = world({ workspaceCarried: true });
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  assert.deepEqual(untarred, [{ bytes: "tarball", folder: entry.folder }]);
  assert.ok(!calls.some((call) => call.route.includes("/workspace/files")));
  assert.equal(entry.landed.folderCopied, true);
});

test("restores only the Codex rollout of the moved thread", async () => {
  const rollout = `sessions/2026/10/28/rollout-2026-10-28T20-00-00-${CODEX}.jsonl`;
  const { home, data, land } = world({ agent: "codex", files: { [rollout]: `${JSON.stringify({ type: "session_meta", payload: { id: CODEX, cwd: "/workspace" } })}\n`, "codex-thread.json": "{}" } });
  const entry = await land.continueHere({ threadId: "pg_2", sessionId: "sess_2", agentType: "codex", title: "Codex chat" });
  assert.ok(fs.existsSync(path.join(nativeEnvironment(data).CODEX_HOME, rollout)));
  assert.ok(!fs.existsSync(path.join(nativeEnvironment(data).CODEX_HOME, "codex-thread.json")));
  assert.equal(fs.existsSync(path.join(home, ".codex", rollout)), false);
  assert.equal(entry.cliSessionId, CODEX);
});

test("keeps a different local file of the same session beside the restored one", async () => {
  const { data, land } = world();
  const file = path.join(nativeEnvironment(data).CLAUDE_CONFIG_DIR, "projects", "-workspace", `${NATIVE}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "older local copy\n");
  await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  assert.equal(fs.readFileSync(file, "utf8"), CLAUDE_TRANSCRIPT);
  assert.equal(fs.readFileSync(`${file}.before-agentsky-1760000000000`, "utf8"), "older local copy\n");
});

test("answers the same local chat when asked again, and retries under the same request id", async () => {
  const first = world({ statuses: ["failed"] });
  await assert.rejects(first.land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" }), { code: "source_busy" });
  assert.equal(localChats.listChats(first.data).length, 0);
  const { land, calls } = world();
  const entry = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  const again = await land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" });
  assert.equal(again.chatId, entry.chatId);
  assert.equal(calls.filter((call) => call.method === "POST").length, 1);
});

test("a second request while the thread is moving answers the same move, never a second chat", async () => {
  const { land, data, calls } = world();
  const thread = { threadId: "pg_1", sessionId: "sess_1", agentType: "claude_code", title: "Fix" };
  const [first, second] = await Promise.all([land.continueHere(thread), land.continueHere(thread)]);
  assert.equal(first.chatId, second.chatId);
  assert.equal(localChats.listChats(data).length, 1);
  assert.equal(calls.filter((call) => call.method === "POST").length, 1);
});

test("refuses another agent, a missing CLI, and a tampered archive", async () => {
  const { land, data, api } = world();
  await assert.rejects(land.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "hermes" }), { code: "unsupported_agent" });
  const missing = new MacContinue({ api, chats: localChats, dataDir: () => data, installed: () => false });
  await assert.rejects(missing.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "codex" }), { code: "agent_missing" });
  const lookedUp = new MacContinue({ api, chats: localChats, dataDir: () => data, installed: async () => false });
  await assert.rejects(lookedUp.continueHere({ threadId: "pg_1", sessionId: "sess_1", agentType: "codex" }), { code: "agent_missing" }, "the lookup is awaited, so a CLI not found is not taken as found");
  const archive = checkpoint("claude_code", { [`projects/-workspace/${NATIVE}.jsonl`]: CLAUDE_TRANSCRIPT });
  const relative = `projects/-workspace/${NATIVE}.jsonl`;
  const tampered = checkpoint("claude_code", { [relative]: CLAUDE_TRANSCRIPT }, NATIVE, { [relative]: CLAUDE_TRANSCRIPT.replace("TANGERINE", "TANGERINX") });
  assert.throws(() => checkpointFiles(tampered, "claude_code"), { code: "checkpoint_invalid" });
  assert.throws(() => checkpointFiles(archive, "codex"), { code: "checkpoint_invalid" });
});

test("cloud return refuses a linked private project directory before writing any global transcript", async t => {
  const w = world({ statuses: ["completed"] });
  t.after(() => fs.rmSync(w.base, { recursive: true, force: true }));
  require("../src/main/local-native-state").prepareNativeState("claude_code", { dataDir: w.data, home: w.home, env: {} });
  const shared = path.join(w.home, ".claude", "projects");
  fs.mkdirSync(shared, { recursive: true });
  const canonical = require("../src/main/local-native-state").nativeEnvironment(w.data, {}).CLAUDE_CONFIG_DIR;
  fs.rmdirSync(path.join(canonical, "projects"));
  fs.symlinkSync(shared, path.join(canonical, "projects"));
  await assert.rejects(w.land.move({ threadId: "thread_1", sessionId: "sess-cloud", agentType: "claude_code", title: "Synthetic return" }), /native.*(directory|history)/i);
  assert.deepEqual(fs.readdirSync(shared), []);
  assert.equal(localChats.listChats(w.data).length, 0);
});

test("Codex checkpoint child mapping must be connected to the selected thread", () => {
  const child = crypto.randomUUID();
  const files = {
    [`sessions/rollout-${CODEX}.jsonl`]: JSON.stringify({ type: "session_meta", payload: { id: CODEX } }) + "\n",
    [`sessions/rollout-${child}.jsonl`]: JSON.stringify({ type: "session_meta", payload: { id: child } }) + "\n",
  };
  const { unzip } = require("../src/main/continue-on-mac");
  const entries = unzip(checkpoint("codex", files));
  const manifest = entries.find(entry => entry.name === "manifest.json");
  const value = JSON.parse(manifest.data.toString("utf8"));
  value.metadata.native_rollout_paths = Object.fromEntries(Object.keys(files).map(relative => [relative.includes(CODEX) ? CODEX : child, relative]));
  manifest.data = Buffer.from(JSON.stringify(value));
  assert.throws(() => checkpointFiles(zip(entries), "codex"), { code: "checkpoint_invalid" });
});
});

coreGroup("cloud-workspace-continuation", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { CloudLift, liftNote } = require("../src/main/continue-in-cloud");
const { LocalRepos, commandRunner } = require("../src/main/pull-request");
const chats = require("../src/main/local-chats");

function fixture(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cloud-workspace-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, "home"), folder = path.join(home, "cache", "proof"), project = path.join(home, "guild");
  fs.mkdirSync(folder, { recursive: true }); fs.mkdirSync(project, { recursive: true });
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-C", project, ...args], { stdio: "pipe", encoding: "utf8" });
  git("init", "--quiet");
  fs.writeFileSync(path.join(project, "main.ts"), "export const value = 1;\n");
  git("add", "main.ts"); git("commit", "--quiet", "-m", "Seed");
  git("remote", "add", "origin", "https://github.com/example/guild.git");
  fs.writeFileSync(path.join(project, "main.ts"), "export const value = 2;\n");
  fs.writeFileSync(path.join(project, "new.ts"), "export const added = true;\n");
  fs.writeFileSync(path.join(project, ".env"), "PASSWORD=private-test-value\n");
  fs.writeFileSync(path.join(project, "AGENTS.md"), "Use this project's existing components.\n");
  fs.writeFileSync(path.join(folder, "browser-final-page.txt"), "Only the scratch page.\n");
  fs.writeFileSync(path.join(home, "AGENTS.md"), "Read the shared rules for this task.\n");
  const skill = path.join(home, ".agents", "skills", "test-skill");
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, "SKILL.md"), "Use the verified project workflow.\n");
  const nativeId = "f7e812b0-349a-4d16-b3c9-5a0eb353363f";
  const native = path.join(home, ".claude", "projects", folder.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(native, { recursive: true });
  fs.writeFileSync(path.join(native, `${nativeId}.jsonl`), [
    { type: "user", sessionId: nativeId, cwd: folder, version: "2.1.318", message: { content: "Continue the model picker change." } },
    { type: "assistant", cwd: folder, message: { model: "claude-opus-5-5", content: [{ type: "tool_use", name: "Bash", input: { command: String.raw`cd ~/guild && rg 'sample\.value' . | head -n 20` } }] } },
    { type: "assistant", cwd: folder, message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "test-skill" } }] } },
  ].map(JSON.stringify).join("\n") + "\n");
  const data = path.join(base, "data");
  chats.createChat(data, { chatId: "transfer", agent: "claude_code", folder });
  chats.updateChat(data, "transfer", { cliSessionId: nativeId });
  return { base, home, folder, project, data };
}

test("the real continuation packs a repository reached from a scratch cwd and restores its working files before completion", async t => {
  const w = fixture(t), cloud = path.join(w.base, "cloud");
  fs.mkdirSync(cloud);
  const imports = [];
  let admissions = 0;
  const repos = new LocalRepos({ api: {}, run: commandRunner(() => ""), tmpdir: w.base });
  repos.uploadInParts = async (sessionId, packed) => {
    assert.equal(sessionId, "sess_same_child");
    const destination = path.join(cloud, packed.name);
    fs.mkdirSync(destination, { recursive: true });
    execFileSync("tar", ["-xzf", packed.archive, "-C", destination]);
    imports.push(packed.name);
    return { name: packed.name, files: packed.files };
  };
  const lift = new CloudLift({ chats, dataDir: () => w.data, home: w.home, env: {}, repos,
    api: { request: async () => { admissions++; return { playgroundId: "thread_same", sessionId: "sess_same_child", mode: "native" }; } } });
  const preview = await lift.preview("transfer", {});
  assert.equal(admissions, 0);
  assert.deepEqual(preview.folder.workspaces.map(item => item.name), ["proof", "guild"]);
  const result = await lift.lift("transfer", { agentType: "claude_code", copyFolder: true, context: { actorId: "owner", workspace: null } });
  assert.equal(admissions, 1);
  assert.deepEqual(imports, ["proof", "guild"]);
  assert.equal(fs.readFileSync(path.join(cloud, "guild", "main.ts"), "utf8"), "export const value = 2;\n");
  assert.equal(fs.readFileSync(path.join(cloud, "guild", "new.ts"), "utf8"), "export const added = true;\n");
  assert.equal(fs.existsSync(path.join(cloud, "guild", ".env")), false);
  assert.equal(fs.readFileSync(path.join(w.project, ".env"), "utf8"), "PASSWORD=private-test-value\n");
  const manifest = JSON.parse(fs.readFileSync(path.join(cloud, "guild", ".agentsky-import", "workspace.json")));
  assert.equal(manifest.git.remote, "https://github.com/example/guild.git");
  assert.match(manifest.git.commit, /^[a-f0-9]{40}$/);
  assert.equal(fs.readFileSync(path.join(cloud, "guild", ".agents", "skills", "test-skill", "SKILL.md"), "utf8"), "Use the verified project workflow.\n");
  assert.equal(fs.readFileSync(path.join(cloud, "guild", ".agentsky-import", "files", "home", "AGENTS.md"), "utf8"), "Read the shared rules for this task.\n");
  assert.match(liftNote(result), /\/workspace\/guild/);
  assert.match(liftNote(result), /corresponding project/);
});

test("an additional project outside the captured folder grant refuses preview before stopping or admitting a child", async t => {
  const w = fixture(t);
  let calls = 0;
  const lift = new CloudLift({ chats, dataDir: () => w.data, home: w.home, env: {},
    repos: { pack: async () => { calls++; throw new Error("must not pack"); } },
    api: { request: async () => { calls++; throw new Error("must not admit"); } } });
  const plan = await lift.preview("transfer", {}, undefined, { pathAllowed: candidate => candidate === w.folder || candidate.startsWith(`${w.folder}/`) });
  assert.match(plan.folder.error, /outside its current Mac authorization/);
  assert.equal(calls, 0);
});

test("an empty starting folder does not prevent the actual repository from being measured", async t => {
  const w = fixture(t);
  fs.rmSync(path.join(w.folder, "browser-final-page.txt"));
  const lift = new CloudLift({ chats, dataDir: () => w.data, home: w.home, env: {}, api: {},
    repos: new LocalRepos({ api: {}, run: commandRunner(() => ""), tmpdir: w.base }) });
  const plan = await lift.preview("transfer", {});
  assert.equal(plan.folder.error, undefined);
  assert.deepEqual(plan.folder.workspaces.map(item => item.name), ["proof", "guild"]);
});

test("portable imports rebuild MCP credentials, redact large text and produce a stable archive for recovery", async t => {
  const w = fixture(t);
  fs.writeFileSync(path.join(w.project, ".mcp.json"), JSON.stringify({ mcpServers: { example: { command: "server", env: { API_KEY: "arbitrary-secret-value" } } } }));
  const token = `ghp_${"t".repeat(30)}`;
  const large = `${("safe text ".repeat(7000) + "\n").repeat(160)}${token}\n`;
  fs.writeFileSync(path.join(w.project, "large.txt"), large);
  const repos = new LocalRepos({ api: {}, run: commandRunner(() => ""), tmpdir: w.base });
  const options = { portableContext: { harness: "claude_code", home: w.home, records: [] } };
  const packed = await repos.pack(w.project, options);
  try {
    const mcp = execFileSync("tar", ["-xOf", packed.archive, ".mcp.json"], { encoding: "utf8" });
    assert.equal(mcp.includes("arbitrary-secret-value"), false);
    assert.match(mcp, /\$\{API_KEY:-\}/);
    const restored = execFileSync("tar", ["-xOf", packed.archive, "large.txt"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    assert.equal(restored.includes(token), false);
    assert.equal(restored, large.replace(token, "ghp_●●●●●"));
    assert.equal(fs.readFileSync(path.join(w.project, "large.txt"), "utf8"), large);
    const retried = await repos.pack(w.project, options);
    try { assert.equal(retried.sha256, packed.sha256); } finally { retried.dispose(); }
  } finally { packed.dispose(); }
});

test("a failed second root resumes the same uploads and never reimports a completed first root", async t => {
  const w = fixture(t), uploads = new Map(), creates = [], requests = [];
  let fail = true;
  const response = (status, body) => new Response(JSON.stringify(body), { status });
  const api = { apiBase: "https://test/v1", headers: extra => extra, fetch: async (url, init) => {
    const route = new URL(url).pathname, method = init.method ?? "GET";
    if (method === "POST" && route.endsWith("/imports")) {
      const body = JSON.parse(init.body), id = `upload_${uploads.size + 1}`;
      assert.equal(creates.includes(body.name), false, "a recovered import must retain its existing upload identity");
      creates.push(body.name);
      const upload = { ...body, id, parts: Math.ceil(body.size / body.part_size), received: [], state: "uploading" };
      uploads.set(id, upload); return response(201, upload);
    }
    const match = /\/imports\/([^/]+)(?:\/parts\/(\d+)|\/(complete))?$/.exec(route);
    assert.ok(match, route);
    const upload = uploads.get(match[1]);
    if (method === "PUT") { upload.received.push(Number(match[2])); return response(200, {}); }
    if (method === "POST") {
      if (upload.name === "guild" && fail) { fail = false; return response(409, { error: { code: "test_retry", message: "Retry this transfer" } }); }
      upload.state = "imported"; upload.path = `/workspace/${upload.name}`;
    }
    return response(200, upload);
  } };
  const repos = new LocalRepos({ api, run: commandRunner(() => ""), tmpdir: w.base, retryMs: 1 });
  const lift = new CloudLift({ chats, dataDir: () => w.data, home: w.home, env: {}, repos,
    api: { request: async (_method, _route, body) => { requests.push(body.requestId); return { playgroundId: "thread_same", sessionId: "sess_same_child", mode: "native" }; } } });
  const input = { agentType: "claude_code", copyFolder: true, context: { actorId: "owner", workspace: null } };
  await assert.rejects(lift.lift("transfer", input), { code: "test_retry" });
  const result = await lift.lift("transfer", input);
  assert.equal(result.sessionId, "sess_same_child");
  assert.deepEqual(creates, ["proof", "guild"]);
  assert.equal(new Set(requests).size, 1);
  assert.equal([...uploads.values()].every(upload => upload.state === "imported"), true);
});
});

coreGroup("cloud-transfer-stop", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { LocalRunRegistry } = require("../src/main/local-run-registry");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { moveOrResume } = require("../src/main/local-pressure");
const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
const move = source.slice(source.indexOf("async function moveToCloud("), source.indexOf("const startedFromElsewhere"));
const contextFor = (world) => { world.staysOnThisMac ??= require("../src/main/local-pressure").staysOnThisMac; world.macBrowserTabs ??= () => []; world.cloudLift.selection ??= () => ({ model: "synthetic-model", effort: null }); return vm.createContext(Object.assign(world, { api: world.api ?? world.threadsApi, meetings: { followUpLifted() {} }, localRepos: { currentIdentity: async (context) => ({ ...context, actorId: "synthetic-user" }) }, authGeneration: 0, authStore: { read: () => ({ token: "synthetic-authority" }) }, threadActions: { selectedWorkspace: () => "alpha" }, AbortController, AbortSignal })); };
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

test("the Mac browser's tabs are read before the local run stops, because stopping can close its window", async () => {
  const calls = [];
  const target = { threadId: "thread_target", sessionId: "sess_target" };
  const world = {
    pendingCloudLifts: new Map(), app: { getPath: () => "/acceptance" },
    activeLocalRuns: LocalRunRegistry.from([["local", { stop() { calls.push("local-stop"); }, removeAllListeners() {}, on() {} }]]),
    pendingLocalStarts: new Map(), localChats: { listChats: () => [{ chatId: "local", cliSessionId: "native" }] },
    macBrowserTabs: (chatId) => { calls.push(`tabs:${chatId}`); return ["https://example.com/open"]; },
    cloudLift: {
      preview: async () => ({ fitsNatively: true, agent: "codex", folder: { path: "/acceptance" } }),
      lift: async (_id, options) => { calls.push(`lift:${options.tabs}`); options.onCreated(target); return target; },
    },
    liftAvailability: async () => ({}), threadsApi: { request: async () => {} }, threadPath: (id) => `/threads/${id}`, streams: { watch: async () => {} },
    threadSessions: new Map(), localSync: null, MOVE_REASONS: { pressure: "test pressure" }, sendToPage: () => {}, sendThreadMessage: async () => {},
    resumeHere: async () => {}, moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  await world.moveToCloud("local", "pressure");
  assert.deepEqual(calls.filter((call) => /^(tabs|lift|local-stop)/.test(call)), ["tabs:local", "local-stop", "lift:https://example.com/open"]);
});

test("a person's own move says so, and a move forced by pressure names its cause", async () => {
  const sent = [];
  const target = { threadId: "thread_target", sessionId: "sess_target" };
  const world = {
    pendingCloudLifts: new Map(), app: { getPath: () => "/acceptance" },
    activeLocalRuns: new LocalRunRegistry(), pendingLocalStarts: new Map(), localChats: { listChats: () => [{ chatId: "local", cliSessionId: "native" }] },
    cloudLift: {
      preview: async () => ({ fitsNatively: true, agent: "codex", folder: { path: "/acceptance" } }),
      lift: async (_id, options) => { options.onCreated(target); return target; },
    },
    liftAvailability: async () => ({}), threadsApi: { request: async () => {} }, threadPath: (id) => `/threads/${id}`, streams: { watch: async () => {} },
    threadSessions: new Map(), localSync: null, MOVE_REASONS: { disk: "My Mac ran out of disk space" }, sendToPage: () => {}, sendThreadMessage: async (message) => { sent.push(message.text); },
    resumeHere: async () => {}, moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  await world.moveToCloud("local", "manual");
  await world.moveToCloud("local", "disk");
  assert.deepEqual(sent, [
    "Keep going with what you were doing. I moved this chat here from my Mac.",
    "Keep going with what you were doing. My Mac ran out of disk space in the middle of it, so it moved here.",
  ]);
});

for (const stage of ["availability", "preview", "continue", "upload", "watch", "send"]) test(`Stop during cloud transfer ${stage} settles immediately and cannot start or resume more work`, async () => {
  const held = deferred(), reached = deferred();
  const events = [], calls = [], pendingCloudLifts = new Map();
  const pause = async (at) => { if (at === stage) { reached.resolve(); await held.promise; } };
  const target = { threadId: "thread_target", sessionId: "sess_target" };
  const world = {
    pendingCloudLifts, app: { getPath: () => "/acceptance" },
    activeLocalRuns: LocalRunRegistry.from([["local", { stop() { calls.push("local-stop"); }, removeAllListeners() {}, on() {} }]]),
    pendingLocalStarts: new Map(), localChats: { listChats: () => [{ chatId: "local", cliSessionId: "native" }] },
    cloudLift: {
      preview: async () => { await pause("preview"); return { fitsNatively: true, agent: "codex", folder: { path: "/acceptance" } }; },
      lift: async (_id, options) => {
        await pause("continue"); options.onCreated(target);
        if (options.cancelled()) return null;
        await pause("upload");
        return options.cancelled() ? null : target;
      },
    },
    liftAvailability: async () => { await pause("availability"); return {}; },
    threadsApi: { request: async (_method, endpoint) => { calls.push(endpoint); } },
    threadPath: (id) => `/threads/${id}`, streams: { watch: async () => pause("watch") },
    threadSessions: new Map(), localSync: null, MOVE_REASONS: { pressure: "test pressure" },
    sendToPage: (type, payload) => events.push({ type, payload }),
    sendThreadMessage: async () => { calls.push("send"); await pause("send"); },
    resumeHere: async () => { calls.push("resume"); }, moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  const transfer = world.moveToCloud("local", "pressure");
  await reached.promise;
  pendingCloudLifts.get("local").cancel();
  assert.ok(events.some(({ type, payload }) => type === "local:done" && payload.stopped), "feedback precedes the pending remote response");
  held.resolve();
  assert.equal(await transfer, null);
  assert.equal(pendingCloudLifts.size, 0);
  assert.ok(!calls.includes("resume"), "Stop is never an instruction to resume the local agent");
  if (stage === "send") {
    assert.equal(calls.filter((entry) => entry === "send").length, 1);
    assert.equal(calls.at(-1), "/threads/thread_target/interrupt", "interrupt again after the in-flight message is acknowledged");
  } else assert.ok(!calls.includes("send"), "no new billable turn after Stop");
});

for (const stage of ["continue", "upload"]) test(`an explicit retry replaces a stopped ${stage} without a late old callback interrupting its target`, async () => {
  const oldResponse = deferred(), entered = deferred();
  const pendingCloudLifts = new Map(), calls = [], events = [];
  let lifts = 0;
  const target = { threadId: "thread_same_idempotent_target", sessionId: "sess_same" };
  const world = {
    pendingCloudLifts, app: { getPath: () => "/acceptance" }, activeLocalRuns: new LocalRunRegistry(), pendingLocalStarts: new Map(),
    localChats: { listChats: () => [{ chatId: "local", cliSessionId: "native" }] },
    cloudLift: {
      preview: async () => ({ fitsNatively: true, agent: "codex", folder: { path: "/acceptance" } }),
      lift: async (_id, options) => {
        const first = ++lifts === 1;
        if (stage === "continue" && first) { entered.resolve(); await oldResponse.promise; }
        options.onCreated(target);
        if (stage === "upload" && first) { entered.resolve(); await oldResponse.promise; }
        return options.cancelled() ? null : target;
      },
    },
    liftAvailability: async () => ({}), threadsApi: { request: async (_method, endpoint) => { calls.push(endpoint); } },
    threadPath: (id) => `/threads/${id}`, streams: { watch: async () => {} }, threadSessions: new Map(), localSync: null,
    MOVE_REASONS: { pressure: "test" }, sendToPage: (type, payload) => events.push({ type, payload }),
    sendThreadMessage: async () => calls.push("send"), resumeHere: async () => calls.push("resume"), moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  const old = world.moveToCloud("local", "pressure"); await entered.promise;
  pendingCloudLifts.get("local").cancel();
  const retried = await world.moveToCloud("local", "pressure");
  assert.equal(retried, target, "retry does not wait for the stopped remote response");
  const beforeOldResponse = calls.slice();
  oldResponse.resolve(); assert.equal(await old, null);
  assert.deepEqual(calls, beforeOldResponse, "the stale target response cannot interrupt or send on the replacement attempt");
  assert.equal(calls.filter((entry) => entry === "send").length, 1);
  assert.equal(pendingCloudLifts.size, 0);
});


test("a resumed existing cloud target remains stoppable without a new checkpoint callback", async () => {
  const held = deferred(), entered = deferred(), calls = [], pendingCloudLifts = new Map();
  const target = { threadId: "existing", sessionId: "sess_existing" };
  const world = {
    pendingCloudLifts, app: { getPath: () => "/acceptance" }, activeLocalRuns: new LocalRunRegistry(), pendingLocalStarts: new Map(),
    localChats: { listChats: () => [] }, cloudLift: { preview: async () => ({ fitsNatively: true }), lift: async () => target },
    liftAvailability: async () => ({}), threadsApi: { request: async (_method, endpoint) => calls.push(endpoint) },
    threadPath: (id) => `/threads/${id}`, streams: { watch: async () => { entered.resolve(); await held.promise; } },
    threadSessions: new Map(), localSync: null, MOVE_REASONS: { pressure: "test" }, sendToPage() {},
    sendThreadMessage: async () => calls.push("send"), resumeHere() {}, moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  const transfer = world.moveToCloud("local", "pressure"); await entered.promise;
  pendingCloudLifts.get("local").cancel(); held.resolve();
  assert.equal(await transfer, null);
  assert.ok(calls.includes("/threads/existing/interrupt"));
  assert.ok(!calls.includes("send"));
});

test("a project that cannot be copied leaves the local run going and allocates no cloud target", async () => {
  const calls = [], pendingCloudLifts = new Map();
  const world = {
    pendingCloudLifts, app: { getPath: () => "/acceptance" }, activeLocalRuns: LocalRunRegistry.from([["local", { stop: () => calls.push("stop") }]]), pendingLocalStarts: new Map(),
    localChats: { listChats: () => [{ chatId: "local", cliSessionId: "native" }] },
    cloudLift: { preview: async () => ({ fitsNatively: true, folder: { error: "This folder has too many files." } }), lift: async () => calls.push("allocate") },
    liftAvailability: async () => ({}), threadsApi: { request: async () => calls.push("request") },
    threadPath: (id) => id, streams: {}, threadSessions: new Map(), localSync: null, MOVE_REASONS: {}, sendToPage() {},
    sendThreadMessage: async () => calls.push("send"), resumeHere: async () => calls.push("resume"), moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  await assert.rejects(world.moveToCloud("local", "pressure"), /folder could not be copied.*too many files/);
  assert.deepEqual(calls, []);
  assert.equal(pendingCloudLifts.size, 0);
});

test("an unknown actual model fails through the real main owner before local stop or any HTTP", async (t) => {
  const os = require("node:os"), { CloudLift } = require("../src/main/continue-in-cloud"), chats = require("../src/main/local-chats");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "unknown-lift-model-")); t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const state = path.join(base, "codex"); fs.mkdirSync(path.join(state, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(state, "sessions", "rollout-native.jsonl"), JSON.stringify({ type: "session_meta", payload: { id: "native" } }) + "\n");
  chats.createChat(base, { chatId: "local", agent: "codex" }); chats.updateChat(base, "local", { cliSessionId: "native", model: null });
  const calls = [], api = { request: async () => calls.push("http") };
  const world = { pendingCloudLifts: new Map(), app: { getPath: () => base }, activeLocalRuns: LocalRunRegistry.from([["local", { stop: () => calls.push("stop") }]]),
    pendingLocalStarts: new Map(), localChats: chats, cloudLift: new CloudLift({ api: api, chats, dataDir: () => base, env: { CODEX_HOME: state } }),
    liftAvailability: async () => { calls.push("availability-http"); return {}; }, threadsApi: api, threadPath: (id) => id, streams: {}, threadSessions: new Map(),
    localSync: null, MOVE_REASONS: {}, sendToPage() {}, sendThreadMessage: async () => calls.push("send"), resumeHere: async () => calls.push("resume"), moveOrResume, console };
  contextFor(world); world.localRepos.currentIdentity = async () => { calls.push("identity-http"); return { actorId: "synthetic-user" }; };
  vm.runInContext(move, world);
  await assert.rejects(world.moveToCloud("local", "pressure"), { code: "transfer_model_unknown" });
  assert.deepEqual(calls, []);
});

for (const explicit of [null, { agentType: "codex", copyFolder: false }]) test(`an oversized same-agent checkpoint does not stop locally or silently change harness (${explicit ? "explicit" : "automatic"})`, async () => {
  const calls = [];
  const world = { pendingCloudLifts: new Map(), app: { getPath: () => "/acceptance" }, activeLocalRuns: LocalRunRegistry.from([["local", { stop: () => calls.push("stop") }]]), pendingLocalStarts: new Map(),
    localChats: { listChats: () => [{ chatId: "local", agent: "codex", cliSessionId: "native" }] },
    cloudLift: { preview: async () => ({ agent: "codex", other: "claude_code", fitsNatively: false }), lift: async () => calls.push("allocate") },
    liftAvailability: async () => ({}), threadsApi: { request: async () => calls.push("request") }, threadPath: (id) => id, streams: {}, threadSessions: new Map(), localSync: null,
    MOVE_REASONS: {}, sendToPage() {}, sendThreadMessage: async () => calls.push("send"), resumeHere: async () => calls.push("resume"), moveOrResume, console };
  contextFor(world); vm.runInContext(move, world);
  await assert.rejects(world.moveToCloud("local", "pressure", explicit), { code: "transfer_checkpoint_too_large" });
  assert.deepEqual(calls, []);
});

for (const failed of [false, true]) test(`actual cloud transfer ${failed ? "refuses failed" : "awaits and saves"} stopped native metadata`, async () => {
  const held = deferred(), reached = deferred(), calls = [];
  const entry = { chatId: "local", cliSessionId: "native", agent: "codex", nativeRolloutPaths: { native: "/old/head" } };
  const target = { threadId: "thread_target", sessionId: "sess_target" };
  const world = {
    pendingCloudLifts: new Map(), app: { getPath: () => "/acceptance" },
    activeLocalRuns: LocalRunRegistry.from([["local", { async stop() { reached.resolve(); await held.promise; if (failed) throw Object.assign(new Error("Native metadata unavailable"), { code: "required_action" }); return { stopped: true, nativeRolloutPath: "/current/head", nativeRolloutPaths: { native: "/current/head", child: "/current/child" } }; }, removeAllListeners() {}, on() {} }]]),
    pendingLocalStarts: new Map(), localChats: { listChats: () => [entry], updateChat: (_data, _chat, patch) => Object.assign(entry, patch) },
    cloudLift: { preview: async () => ({ fitsNatively: true, agent: "codex" }), lift: async (_id, options) => { calls.push("lift"); assert.equal(entry.nativeRolloutPaths.child, "/current/child"); options.onCreated(target); return target; } },
    liftAvailability: async () => ({}), threadsApi: { request: async () => {} }, threadPath: id => `/threads/${id}`, streams: { watch: async () => {} },
    threadSessions: new Map(), localSync: null, MOVE_REASONS: { pressure: "test pressure" }, sendToPage() {}, sendThreadMessage: async () => {},
    resumeHere: async () => calls.push("resume"), moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  const moving = world.moveToCloud("local", "pressure");
  const rejected = failed ? assert.rejects(moving, { code: "required_action" }) : null;
  await reached.promise;
  assert.deepEqual(calls, []);
  held.resolve();
  if (failed) { await rejected; assert.equal(entry.nativeRolloutPaths, null); assert.deepEqual(calls, []); }
  else { await moving; assert.deepEqual(calls, ["lift"]); }
});
test("an automatic move refuses a chat that needs this Mac, for every trigger, and the person's own move still takes it", async () => {
  const target = { threadId: "thread_target", sessionId: "sess_target" };
  const lifted = [];
  const world = {
    pendingCloudLifts: new Map(), app: { getPath: () => "/acceptance" },
    activeLocalRuns: LocalRunRegistry.from([["local", { staysOnMac: true, stop() {}, removeAllListeners() {}, on() {} }]]),
    pendingLocalStarts: new Map(), localChats: { listChats: () => [{ chatId: "local", cliSessionId: "native" }] },
    cloudLift: {
      preview: async () => ({ fitsNatively: true, agent: "codex", folder: { path: "/acceptance" } }),
      lift: async (_id, options) => { lifted.push(_id); options.onCreated(target); return target; },
    },
    liftAvailability: async () => ({}), threadsApi: { request: async () => {} }, threadPath: (id) => `/threads/${id}`, streams: { watch: async () => {} },
    threadSessions: new Map(), localSync: null, MOVE_REASONS: {}, sendToPage: () => {}, sendThreadMessage: async () => {},
    resumeHere: async () => {}, moveOrResume, console,
  };
  contextFor(world); vm.runInContext(move, world);
  for (const reason of ["disk", "memory", "battery", "sleep", "plan"]) await assert.rejects(world.moveToCloud("local", reason), { code: "stays_on_mac" }, reason);
  assert.deepEqual(lifted, []);
  await world.moveToCloud("local", "manual");
  assert.deepEqual(lifted, ["local"]);
});

test("a batch move for any reason counts a chat that needs this Mac as one that stays", () => {
  const leave = source.slice(source.indexOf("async function leave("), source.indexOf("async function stopMoved"));
  assert.match(leave, /!staysOnThisMac\(activeLocalRuns\.get\(chatId\)\) && await canContinueInCloud/);
  const check = source.slice(source.indexOf("async function checkPressure"), source.indexOf("setInterval(() => void checkPressure"));
  assert.match(check, /untriedMoves\("disk", movableAutomatically\(\[\.\.\.activeLocalRuns\], "disk"\)\)/);
  assert.match(check, /untriedMoves\("memory", movableAutomatically\(\[\.\.\.activeLocalRuns\], "memory"\)\)/);
});
});

coreGroup("local-pressure", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { diskLevel, staysOnThisMac, movableAutomatically, memoryLevel, battery, planLevel, cloudPlanName, pressureNotice, leaveAction, leaveNotice, moveOrResume, PressureMonitor, QUIET_MS, TOLD_QUIET_MS, sameLimitInCloud } = require("../src/main/local-pressure");

const GB = 1024 ** 3;
const disk = (freeGb, totalGb = 500) => () => ({ bavail: (freeGb * GB) / 4096, bsize: 4096, blocks: (totalGb * GB) / 4096 });
const exec = (stdout) => (_cmd, _args, _opts, done) => done(null, stdout);
const failing = (_cmd, _args, _opts, done) => done(new Error("no"));

test("a disk over 90% full moves chats, and only running out of space raises the level", () => {
  assert.equal(diskLevel({ statfs: disk(100) }).level, "ok");
  assert.equal(diskLevel({ statfs: disk(50.5) }).full, false);
  assert.deepEqual([diskLevel({ statfs: disk(49.5) }).full, diskLevel({ statfs: disk(49.5) }).level], [true, "ok"], "40 GB free is nothing to warn about");
  assert.deepEqual([diskLevel({ statfs: disk(9) }).full, diskLevel({ statfs: disk(9) }).level], [true, "warn"]);
  assert.deepEqual([diskLevel({ statfs: disk(2.5) }).full, diskLevel({ statfs: disk(2.5) }).level], [true, "critical"]);
  assert.deepEqual([diskLevel({ statfs: disk(9, 80) }).full, diskLevel({ statfs: disk(9, 80) }).level], [false, "warn"]);
  assert.equal(diskLevel({ statfs: disk(10.5, 80) }).level, "ok");
  const unknownSize = (freeGb) => () => ({ bavail: (freeGb * GB) / 4096, bsize: 4096 });
  assert.equal(diskLevel({ statfs: unknownSize(2.5) }).level, "critical");
  assert.equal(diskLevel({ statfs: unknownSize(9) }).level, "warn");
  assert.deepEqual(diskLevel({ statfs: () => { throw new Error("gone"); } }), { level: "ok", full: false }, "an unreadable disk never raises an alarm");
});

test("memory follows macOS's own pressure level, and a failed read is ok", async () => {
  assert.equal((await memoryLevel({ exec: exec("1\n") })).level, "ok");
  assert.equal((await memoryLevel({ exec: exec("2\n") })).level, "warn");
  assert.equal((await memoryLevel({ exec: exec("4\n") })).level, "critical");
  assert.equal((await memoryLevel({ exec: failing })).level, "ok");
});

test("a pressure level counts only while free memory is low: half free is never a warning, let alone a move", async () => {
  assert.deepEqual(await memoryLevel({ exec: exec("4\n50\n") }), { level: "ok", freePercent: 50 }, "the reading that moved every chat");
  assert.equal((await memoryLevel({ exec: exec("2\n35\n") })).level, "ok");
  assert.equal((await memoryLevel({ exec: exec("2\n15\n") })).level, "warn");
  assert.equal((await memoryLevel({ exec: exec("4\n15\n") })).level, "warn", "critical needs under 10% free");
  assert.equal((await memoryLevel({ exec: exec("4\n6\n") })).level, "critical");
  assert.equal((await memoryLevel({ exec: exec("1\n3\n") })).level, "ok", "a low share without pressure is macOS caching");
});

test("the battery is read from pmset; a Mac without one answers null", async () => {
  assert.deepEqual(await battery({ exec: exec("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t9%; discharging; 0:20 remaining present: true\n") }), { percent: 9, charging: false });
  assert.deepEqual(await battery({ exec: exec(" -InternalBattery-0 (id=1)\t80%; charging; 1:00 remaining\n") }), { percent: 80, charging: true });
  assert.equal(await battery({ exec: exec("Now drawing from 'AC Power'\n") }), null);
});

test("a plan signal warns at 90% used and is critical at the limit", () => {
  assert.equal(planLevel({ type: "local.plan_limit", status: "allowed_warning" }).level, "warn");
  assert.equal(planLevel({ type: "local.plan_limit", status: "allowed", utilization: 0.95 }).level, "warn");
  assert.equal(planLevel({ type: "local.plan_limit", status: "rejected" }).level, "critical");
  assert.equal(planLevel({ type: "agent.message" }), null);
});

test("the disk notice talks only about this Mac and offers the cloud, never credits", () => {
  const lift = pressureNotice({ kind: "disk", level: "critical", detail: { freeBytes: 1.8 * GB }, agentName: "Codex", canLift: true });
  assert.deepEqual(lift, { kind: "disk", level: "critical", title: "This Mac is almost out of disk space", body: "1.8 GB left. Codex stops if the disk fills up.", note: "In the cloud it uses AgentSky credits.", action: "lift", actionLabel: "Continue in the cloud" });
  const empty = pressureNotice({ kind: "disk", level: "critical", detail: { freeBytes: 1.8 * GB }, agentName: "Codex", canLift: true, cloudEmpty: true });
  assert.equal(empty.actionLabel, "Continue in the cloud", "a $0 balance does not turn the action into a purchase");
  assert.equal(empty.note, "Your cloud balance is $0 — you'll be asked to add credits to continue there.");
  const stuck = pressureNotice({ kind: "disk", level: "warn", detail: { freeBytes: 8 * GB }, agentName: "Claude Code", canLift: false, cloudEmpty: true });
  assert.equal(stuck.title, "This Mac is running low on disk space");
  assert.equal(stuck.body, "8.0 GB left. Claude Code may stop if the disk fills up.");
  assert.deepEqual([stuck.action, stuck.actionLabel, stuck.note], ["storage", "Free up space", undefined], "without the cloud: free up space, and no word about money");
});

test("when a connected plan pays for the agent in the cloud, the cost line names the plan instead of credits", () => {
  const claude = { payer: "account", plan: "anthropic", name: "Claude", account_id: "a1", account_label: "me@example.com", reason: "auto_default" };
  const chatGpt = { ...claude, plan: "openai", name: "ChatGPT" };
  const credits = { payer: "wallet", plan: null, name: null, account_id: null, account_label: null, reason: "fallback_wallet" };
  const agents = [
    { agentType: "claude_code", defaultModel: "claude-sonnet-4-6", paid_by: claude, models: [{ id: "glm-5.3", plan: null, paid_by: credits }, { id: "claude-sonnet-4-6", plan: "anthropic", paid_by: claude }] },
    { agentType: "codex", paid_by: credits, models: [{ id: "gpt-5.5", plan: "openai", paid_by: credits }] },
    { agentType: "hermes", paid_by: credits, models: [{ id: "glm-5.3", plan: null, paid_by: credits }] },
  ];
  assert.equal(cloudPlanName("claude_code", agents), "Claude", "the server's answer for the agent decides");
  assert.equal(cloudPlanName("codex", agents), null, "a plan the server says does not pay (spent, say) is credits, though the model's plan is ChatGPT");
  assert.equal(cloudPlanName("hermes", agents), null);
  assert.equal(cloudPlanName("claude_code", undefined), null);
  assert.equal(cloudPlanName("claude_code", [{ agentType: "claude_code", models: [] }]), null, "a server too old to send paid_by reads as credits");
  const crossed = [{ agentType: "claude_code", defaultModel: "claude-sonnet-4-6", paid_by: claude, models: [{ id: "claude-sonnet-4-6", plan: "anthropic", paid_by: claude }, { id: "gpt-6.1-sol", plan: "openai", paid_by: chatGpt }] }];
  assert.equal(cloudPlanName("claude_code", crossed, "gpt-6.1-sol"), "ChatGPT", "the chat's own model decides");
  assert.equal(cloudPlanName("claude_code", crossed, "not-listed"), "Claude", "a model the cloud does not list falls back to the agent's answer");
  const stopped = pressureNotice({ kind: "plan", level: "critical", detail: { harness: "claude_code", model: "gpt-6.1-sol", plan: "ChatGPT" }, agentName: "Claude Code", canLift: true, cloudPlan: cloudPlanName("claude_code", crossed, "gpt-6.1-sol") });
  assert.equal(stopped.action, null, "a chat out of ChatGPT is not offered the same ChatGPT plan in the cloud");

  const notice = pressureNotice({ kind: "disk", level: "critical", detail: { freeBytes: GB }, agentName: "Claude Code", canLift: true, cloudPlan: "Claude" });
  assert.equal(notice.note, "In the cloud it uses your Claude plan.");
  assert.equal(pressureNotice({ kind: "disk", level: "critical", detail: { freeBytes: GB }, canLift: true, cloudEmpty: true, cloudPlan: "ChatGPT" }).note, "In the cloud it uses your ChatGPT plan.", "a $0 balance is not the cost when a plan pays");
  assert.equal(pressureNotice({ kind: "disk", level: "critical", detail: { freeBytes: GB }, canLift: false, cloudPlan: "Claude" }).note, undefined);

  assert.deepEqual(leaveNotice({ reason: "sleep", moved: 1, plan: "ChatGPT" }), { title: "Moved 1 chat to the cloud", body: "This Mac is going to sleep. It keeps going in the cloud on your ChatGPT plan.", action: null, stop: "Stop it" });
});

test("no pressure notice ever asks for credits, whatever the cloud can take", () => {
  for (const kind of ["disk", "memory", "plan", "battery"]) {
    for (const level of ["warn", "critical"]) {
      for (const canLift of [true, false]) {
        for (const cloudEmpty of [true, false]) {
          const notice = pressureNotice({ kind, level, detail: { freeBytes: GB, percent: 18, harness: "codex" }, agentName: "Codex", canLift, cloudEmpty });
          const words = [notice.title, notice.body, notice.actionLabel].join(" ");
          assert.doesNotMatch(words, /credit/i, `${kind}/${level}/${canLift}/${cloudEmpty}`);
          assert.notEqual(notice.action, "credits");
          assert.match(`${notice.title} ${notice.body}`, /this Mac/i, `${kind} says the chat is on this Mac`);
          assert.equal(notice.action === "lift", canLift);
          assert.equal(Boolean(notice.note), canLift, "the cost line only, and always, beside Continue in the cloud");
          if (canLift) assert.match(notice.note, cloudEmpty ? /balance is \$0/ : /In the cloud it uses AgentSky credits\./);
        }
      }
    }
  }
});

test("memory, plan and battery notices say this Mac and offer the cloud only where the chat can continue there", () => {
  const memory = pressureNotice({ kind: "memory", level: "critical", agentName: "Codex", canLift: false });
  assert.deepEqual([memory.title, memory.body, memory.action], ["This Mac is out of memory", "Close other apps, or macOS may close Codex.", null]);
  const plan = pressureNotice({ kind: "plan", level: "warn", detail: { harness: "claude_code", utilization: 0.92, window: "five_hour" }, agentName: "Claude Code", canLift: true });
  assert.equal(plan.title, "Your Claude plan is almost at its 5-hour limit");
  assert.equal(plan.body, "92% used. Claude Code stops on this Mac when it runs out.");
  assert.equal(plan.actionLabel, "Continue in the cloud");
  assert.equal(pressureNotice({ kind: "disk", level: "ok", canLift: true }), null);
  const battery = pressureNotice({ kind: "battery", level: "warn", detail: { percent: 18 }, canLift: true });
  assert.deepEqual([battery.title, battery.body], ["This Mac's battery is at 18%", "At 10%, chats running on this Mac move to the cloud so they keep going."]);
  assert.equal(pressureNotice({ kind: "battery", level: "warn", detail: { percent: 18 }, canLift: true, cloudEmpty: true }).body, "Plug in this Mac to keep chats running.", "with $0 nothing moves at 10%");
  assert.equal(pressureNotice({ kind: "battery", level: "warn", detail: { percent: 18 }, canLift: false }).action, null);
});

test("leaving moves chats that can continue in the cloud, and asks for credit only when the cloud needs it", () => {
  assert.equal(leaveAction({ unfinished: 2, canLift: true, macOnly: false }), "move");
  assert.equal(leaveAction({ unfinished: 2, canLift: true, cloudEmpty: true, macOnly: false }), "tell");
  assert.equal(leaveAction({ unfinished: 2, canLift: false, macOnly: false }), "tell");
  assert.equal(leaveAction({ unfinished: 2, canLift: true, macOnly: true }), "none");
  assert.equal(leaveAction({ unfinished: 0, canLift: true, macOnly: false }), "none");
  assert.equal(leaveAction({ unfinished: 2, canLift: true, macOnly: false, autoMove: false }), "tell", "with the move turned off the person only hears what will happen");
  assert.deepEqual(leaveNotice({ reason: "battery", moved: 2, percent: 9 }), { title: "Moved 2 chats to the cloud", body: "This Mac's battery is at 9%. They keep going in the cloud, using credits.", action: null, stop: "Stop them" });
  assert.equal(leaveNotice({ reason: "sleep", left: 1 }), null, "sleep with nothing to do says nothing");
  assert.deepEqual(leaveNotice({ reason: "sleep", left: 2, credit: true }), { title: "2 chats pause while this Mac sleeps", body: "Your cloud balance is $0, so they can't continue in the cloud.", action: "credits" });
  assert.deepEqual(leaveNotice({ reason: "battery", left: 1, percent: 9, name: "“Fix login”" }), { title: "Plug in this Mac to keep “Fix login” running", body: "This Mac's battery is at 9%.", action: null });
  assert.equal(leaveNotice({ reason: "battery", left: 3, percent: 9 }).title, "Plug in this Mac to keep 3 chats running");
  assert.equal(leaveNotice({ reason: "battery", moved: 1, left: 1, percent: 8 }).body, "This Mac's battery is at 8%. It keeps going in the cloud, using credits. 1 could not move and stayed on this Mac.");
});

test("a pressure is told when it rises or changes, and not again at the same level for six hours", () => {
  let now = 0;
  const monitor = new PressureMonitor({ now: () => now });
  assert.equal(monitor.observe("disk", "ok"), false);
  assert.equal(monitor.observe("disk", "warn"), true);
  assert.equal(monitor.observe("disk", "warn"), false);
  assert.equal(monitor.observe("disk", "critical"), true);
  now += 60_000;
  assert.equal(monitor.observe("disk", "warn"), false, "easing from critical to warn is not news");
  now += QUIET_MS;
  assert.equal(monitor.observe("disk", "warn"), true, "six hours later it is said again");
  assert.equal(monitor.observe("disk", "ok"), false);
  assert.equal(monitor.observe("disk", "warn"), true, "back after recovering");
});

test("manual continuation uses the existing transfer action, and pressure notices never open billing", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  assert.doesNotMatch(source, /Continue in the Cloud…|Continue Unfinished Chats in the Cloud|local:leave/);
  const menu = section('handle("local:menu"', "const cloudLift");
  assert.match(menu, /canLift.*cliSessionId.*!entry\.lifted.*!macOnly\(\).*authStore/);
  assert.match(menu, /label: "Continue in the Cloud", sublabel: "Uses AgentSky credits"/);
  const lift = section('handle("local:lift"', "// ── This Mac under pressure");
  assert.match(lift, /moveToCloud\(chatId, "manual"\)/);
  assert.doesNotMatch(lift, /showMessageBox/);
  const tell = section("async function tellPressure", "async function checkPressure");
  assert.match(tell, /canContinueInCloud\(entry\)/);
  assert.doesNotMatch(tell, /billing"|credits"/, "a pressure notice never sends the person to billing");
  assert.match(tell, /STORAGE_SETTINGS/);
});

test("a move measures before it stops the run, and a refused move starts the run again here", async () => {
  const steps = [];
  const move = (lift) => moveOrResume({
    measure: async () => { steps.push("measure"); return { agent: "claude_code" }; },
    stop: () => { steps.push("stop"); return true; },
    lift: async (plan) => { steps.push(`lift ${plan.agent}`); return lift(); },
    resume: async () => { steps.push("resume"); },
  });
  assert.deepEqual(await move(() => ({ threadId: "pg_1" })), { threadId: "pg_1" });
  assert.deepEqual(steps.splice(0), ["measure", "stop", "lift claude_code"]);

  await assert.rejects(move(() => { throw Object.assign(new Error("Add credits"), { code: "insufficient_credits" }); }), { code: "insufficient_credits" });
  assert.deepEqual(steps.splice(0), ["measure", "stop", "lift claude_code", "resume"]);

  await assert.rejects(move(() => { throw Object.assign(new Error("setting up"), { code: "continue_pending" }); }), { code: "continue_pending" });
  assert.deepEqual(steps.splice(0), ["measure", "stop", "lift claude_code"], "a move still being set up may yet go on in the cloud");
});

test("a move that cannot be measured leaves the run going", async () => {
  const steps = [];
  await assert.rejects(moveOrResume({
    measure: async () => { throw new Error("session files are gone"); },
    stop: () => { steps.push("stop"); return true; },
    lift: async () => { steps.push("lift"); },
    resume: async () => { steps.push("resume"); },
  }));
  assert.deepEqual(steps, []);
});

test("nothing is resumed when no run was going", async () => {
  const steps = [];
  await assert.rejects(moveOrResume({
    measure: async () => ({}),
    stop: () => false,
    lift: async () => { throw new Error("offline"); },
    resume: async () => { steps.push("resume"); },
  }));
  assert.deepEqual(steps, []);
});

test("a chat this Mac cannot keep going moves for disk, memory and plan limits too, and the notice can stop it there", () => {
  assert.deepEqual(leaveNotice({ reason: "disk", moved: 1 }), { title: "Moved 1 chat to the cloud", body: "This Mac's disk is over 90% full. It keeps going in the cloud, using credits.", action: null, stop: "Stop it" });
  assert.match(leaveNotice({ reason: "memory", moved: 1 }).body, /^This Mac is out of memory\. /);
  assert.match(leaveNotice({ reason: "plan", moved: 1 }).body, /^Your plan on this Mac hit its limit\. /);
  assert.equal(leaveNotice({ reason: "disk", moved: 1, name: "“Fix login”" }).title, "Moved “Fix login” to the cloud");
  for (const reason of ["disk", "memory", "plan"]) assert.equal(leaveNotice({ reason, left: 1 }), null, "a chat that did not move keeps running here, so no notice says it stops");
});

test("a chat moved to the cloud in its own synced thread is learned as continued there, so that thread lists and opens", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  const move = source.slice(source.indexOf("async function moveToCloud"), source.indexOf("const startedFromElsewhere"));
  const asked = move.indexOf("localSync?.continuedElsewhere(moved");
  assert.ok(asked > move.indexOf("cloudLift.lift("), "asked after the lift");
  assert.ok(asked < move.indexOf('continuedIn: lifted.threadId'), "asked before the page hears the run ended");
});


test("API-key local runs are never called free, and moved notices mention credits once", () => {
  for (const cloudPlan of [null, "Claude"]) {
    const notice = pressureNotice({ kind: "disk", level: "warn", canLift: true, localCredits: true, cloudPlan });
    assert.match(notice.note, /AgentSky credits/);
    assert.doesNotMatch(notice.note, /free/);
  }
  const moved = leaveNotice({ reason: "disk", moved: 2 });
  assert.equal(`${moved.title} ${moved.body}`.match(/credits/g).length, 1);
});

test("shell notices use the interface Chinese dictionary and preserve action identifiers", () => {
  const { shellTranslator } = require("../src/main/shell-text");
  const dist = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "shell-text-"));
  try {
    require("node:fs").mkdirSync(require("node:path").join(dist, "messages"));
    require("node:fs").copyFileSync(require("node:path").join(__dirname, "../ui/src/web-messages-zh.json"), require("node:path").join(dist, "messages/zh.json"));
    const t = shellTranslator("zh", dist);
    const notice = pressureNotice({ kind: "disk", level: "warn", canLift: true, localCredits: true, agentName: "Codex", t });
    assert.match(notice.title, /[\u3400-\u9fff]/);
    assert.match(notice.note, /AgentSky/);
    assert.doesNotMatch(notice.note, /free|credits/);
    assert.equal(notice.action, "lift");
    assert.match(leaveNotice({ reason: "sleep", moved: 2, t }).body, /[\u3400-\u9fff]/);
    assert.equal(shellTranslator("en", dist)("Hello {name}", { name: "Sky" }), "Hello Sky");
    assert.equal(shellTranslator("missing", dist)("Hello {name}", { name: "Sky" }), "Hello Sky");
  } finally { require("node:fs").rmSync(dist, { recursive: true, force: true }); }
});

test("every automatic move leaves work that needs this Mac alone; disk and memory also wait out a chat's first minutes", () => {
  const now = 1_000_000;
  const old = now - 3 * 60_000;
  const runs = [
    ["typed", { startedAt: old }],
    ["agent-started", { startedAt: old, staysOnMac: true }],
    ["using-the-screen", { startedAt: old, computerUse: { actions: 1 } }],
    ["just-started", { startedAt: now - 30_000 }],
  ];
  for (const reason of ["disk", "memory"]) assert.deepEqual(movableAutomatically(runs, reason, now), ["typed"], reason);
  for (const reason of ["battery", "sleep", "plan"]) assert.deepEqual(movableAutomatically(runs, reason, now), ["typed", "just-started"], reason);
  assert.equal(staysOnThisMac(undefined), false);
});

test("a run's screen use counts while it runs, not only once it ends", () => {
  const { LocalRun } = require("../src/main/local-runner");
  const run = new LocalRun({ agent: "claude_code", folder: "/acceptance", text: "hello" });
  assert.equal(staysOnThisMac(run), false);
  run._screenServer = { summary: () => null };
  assert.equal(staysOnThisMac(run), false, "a screen server no tool has called yet");
  run._screenServer = { summary: () => ({ screenshots: 1 }) };
  assert.deepEqual(run.computerUse, { screenshots: 1 });
  assert.equal(staysOnThisMac(run), true);
  run.computerUse = { screenshots: 2, stoppedBy: "stop" };
  assert.deepEqual(run.computerUse, { screenshots: 2, stoppedBy: "stop" }, "the closing summary wins");
});

test("a plan warning needs a real number: 25% used is not a notice, 90% is, and no number still warns", () => {
  const level = (fields) => planLevel({ type: "local.plan_limit", harness: "claude_code", ...fields }).level;
  assert.equal(level({ status: "allowed_warning", utilization: 0.25 }), "ok", "the CLI warns early on pace; nothing is about to stop");
  assert.equal(level({ status: "allowed_warning", utilization: 0.9 }), "warn");
  assert.equal(level({ status: "allowed_warning" }), "warn");
  assert.equal(level({ status: "allowed", utilization: 0.95 }), "warn");
  assert.equal(level({ status: "rejected", utilization: 0.25 }), "critical");
});

test("a plan limit offers no move onto the same plan, and another plan or credits still can", () => {
  const limit = (cloudPlan) => pressureNotice({ kind: "plan", level: "warn", detail: { harness: "claude_code", utilization: 0.92, window: "seven_day" }, agentName: "Claude Code", canLift: true, cloudPlan });
  assert.deepEqual([limit("Claude").action, limit("Claude").note], [null, undefined], "the cloud would hit the same limit");
  assert.equal(limit("ChatGPT").action, "lift");
  assert.equal(limit(null).note, "In the cloud it uses AgentSky credits.");
  assert.equal(sameLimitInCloud("disk", { harness: "claude_code" }, "Claude"), false);
});

test("a limit hit on the other provider's model belongs to that provider's plan, paid through that agent's login", () => {
  const { planOf } = require("../src/main/local-pressure");
  assert.deepEqual(planOf("claude_code", "claude-opus-5-5"), { plan: "Claude", signInAgent: "claude_code" });
  assert.deepEqual(planOf("claude_code", "gpt-6.1-sol"), { plan: "ChatGPT", signInAgent: "codex" });
  assert.deepEqual(planOf("codex", "claude-opus-5-5"), { plan: "Claude", signInAgent: "claude_code" });
  assert.deepEqual(planOf("codex", null), { plan: "ChatGPT", signInAgent: "codex" });
  assert.deepEqual(planOf("hermes", "whatever"), { plan: "AI", signInAgent: "hermes" });
  const crossed = planLevel({ type: "local.plan_limit", harness: "claude_code", model: "gpt-6.1-sol", status: "rejected" });
  assert.equal(crossed.level, "critical");
  assert.equal(crossed.plan, "ChatGPT");
  assert.equal(crossed.signInAgent, "codex");
  assert.equal(crossed.model, "gpt-6.1-sol");
  const own = planLevel({ type: "local.plan_limit", harness: "claude_code", status: "rejected" });
  assert.deepEqual([own.plan, own.signInAgent, own.model], ["Claude", "claude_code", null]);
  const notice = pressureNotice({ kind: "plan", level: "critical", detail: crossed, agentName: "Claude Code", canLift: true, cloudPlan: "ChatGPT" });
  assert.equal(notice.title, "Your ChatGPT plan hit its limit");
  assert.equal(notice.body, "Claude Code can't continue on this Mac until it resets.");
  assert.equal(notice.action, null, "the cloud would spend the same ChatGPT plan");
  assert.equal(pressureNotice({ kind: "plan", level: "critical", detail: crossed, agentName: "Claude Code", canLift: true, cloudPlan: "Claude" }).action, "lift");
  assert.equal(sameLimitInCloud("plan", { harness: "claude_code", model: "gpt-6.1-sol" }, "ChatGPT"), true, "a detail without a plan name still resolves it from its model");
  assert.equal(sameLimitInCloud("plan", { harness: "claude_code", model: "gpt-6.1-sol" }, "Claude"), false);
  assert.equal(pressureNotice({ kind: "plan", level: "critical", detail: own, agentName: "Claude Code" }).title, "Your Claude plan hit its limit");
});

test("a run's plan limit is read with the model it ran on, and only the harness's own plan switches its accounts", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  assert.match(source, /planLevel\(\{ \.\.\.event, model: described\.model, plan: described\.plan, signInAgent: described\.signInAgent \}\)/);
  assert.match(source, /const described = describeLocalRun\(\{ harness: agent, model: effective\.model \}\)/);
  assert.match(source, /const ownSignIn = Boolean\(run\?\.accountId\) && \(plan\.signInAgent \?\? plan\.harness\) === plan\.harness;/);
  assert.match(source, /plan\.level === "critical" && ownSignIn\)/);
  assert.match(source, /`plan:\$\{detail\.plan \?\? detail\.harness\}`/);
});

test("a reset more than a day away names its day", () => {
  const later = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  const notice = pressureNotice({ kind: "plan", level: "warn", detail: { harness: "claude_code", utilization: 0.92, window: "seven_day", resetsAt: later.getTime() }, agentName: "Claude Code", locale: "en-US" });
  assert.ok(notice.body.includes(later.toLocaleDateString("en-US", { weekday: "short" })), notice.body);
});

test("a pressure already told stays quiet for its own window, and a rise is news", () => {
  let at = 0;
  const told = new PressureMonitor({ now: () => at, quietMs: TOLD_QUIET_MS });
  assert.equal(told.observe("plan:claude_code", "critical"), true);
  at = QUIET_MS + 1;
  assert.equal(told.observe("plan:claude_code", "critical"), false, "not again after six hours");
  at = TOLD_QUIET_MS + 1;
  assert.equal(told.observe("plan:claude_code", "critical"), true);
});

test("a cloud move waits for native Stop metadata and cannot lift a failed snapshot", async () => {
  const { moveOrResume } = require("../src/main/local-pressure");
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const calls = [];
  const moving = moveOrResume({ measure: async () => "measured", stop: async () => { calls.push("stop"); await held; calls.push("metadata"); return true; }, lift: async () => { calls.push("lift"); }, resume: async () => { calls.push("resume"); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["stop"]);
  release();
  await moving;
  assert.deepEqual(calls, ["stop", "metadata", "lift"]);
  await assert.rejects(moveOrResume({ measure: async () => "measured", stop: async () => { throw Object.assign(new Error("native history unavailable"), { code: "required_action" }); }, lift: async () => assert.fail("no handoff without native history"), resume: async () => assert.fail("no model restart after native metadata failure") }), { code: "required_action" });
});
});

coreGroup("cloud-folder-catches-up", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EnvironmentMirror, MIN_INTERVAL_MS } = require("../src/main/environment-mirror");
const { untarFile } = require("../src/main/continue-on-mac");

function mirrorFixture(t, fail = () => null) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-catch-up-"));
  const folder = fs.mkdtempSync(path.join(__dirname, ".mirror-catch-up-project-"));
  t.after(() => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(folder, { recursive: true, force: true }); });
  const clock = { at: 1_760_000_000_000 };
  const stored = [], timers = [];
  const api = { request: async (_method, _route, body) => {
    const failure = fail();
    if (failure) throw failure;
    stored.push(body.files);
    return { sha256: `stored-${stored.length}` };
  } };
  const mirror = new EnvironmentMirror({ api, home, env: {}, dataDir: path.join(home, "data"), tmpdir: home, now: () => clock.at,
    collectExtras: async () => ({ entries: [], signature: "" }), log() {},
    setTimer: (run, delay) => { const timer = { run, delay, at: clock.at + delay }; timers.push(timer); return timer; },
    clearTimer: (timer) => { timers.splice(timers.indexOf(timer), 1); } });
  mirror.pack = async (_folder, _name, files) => ({ size: files.length, sha256: `packed-${files.map((file) => file.path).join(",")}`, dispose() {} });
  mirror.upload = async () => "file";
  const turn = () => mirror.schedule({ sessionId: "sess_1", workspace: "team", folder });
  const write = (name) => fs.writeFileSync(path.join(folder, name), name);
  const fire = async () => { const [timer] = timers.splice(0, 1); clock.at = timer.at; timer.run(); await mirror.running; };
  return { mirror, folder, clock, stored, timers, turn, write, fire };
}

test("a turn that ends inside the folder interval is stored once, with the latest files, when the interval ends", async (t) => {
  const f = mirrorFixture(t);
  f.write("one.txt");
  f.turn();
  await f.mirror.running;
  assert.deepEqual(f.stored, [1]);
  assert.equal(f.timers.length, 0);

  f.clock.at += 60_000;
  f.write("two.txt");
  f.turn();
  await f.mirror.running;
  f.clock.at += 60_000;
  f.write("three.txt");
  f.turn();
  await f.mirror.running;
  assert.deepEqual(f.stored, [1], "nothing more is stored inside the interval");
  assert.deepEqual(f.timers.map((timer) => timer.delay), [MIN_INTERVAL_MS - 120_000], "one copy is owed, at the end of the interval");

  await f.fire();
  assert.deepEqual(f.stored, [1, 3]);
  assert.equal(f.timers.length, 0);
});

test("a folder copy that failed is tried again by the next turn, and without one when the interval ends", async (t) => {
  let failing = true;
  const f = mirrorFixture(t, () => (failing ? Object.assign(new Error("storage is down"), { status: 503 }) : null));
  f.write("one.txt");
  f.turn();
  await f.mirror.running;
  assert.deepEqual(f.stored, []);
  assert.deepEqual(f.timers.map((timer) => timer.delay), [MIN_INTERVAL_MS], "the retry waits a whole interval");

  f.clock.at += 60_000;
  f.turn();
  await f.mirror.running;
  assert.deepEqual(f.stored, [], "the next turn tried at once and failed again");
  assert.equal(f.timers.length, 1);

  failing = false;
  await f.fire();
  assert.deepEqual(f.stored, [1]);
  assert.equal(f.timers.length, 0);
});

test("signing out drops the folder copies still owed", async (t) => {
  const f = mirrorFixture(t);
  f.write("one.txt");
  f.turn();
  await f.mirror.running;
  f.clock.at += 60_000;
  f.turn();
  assert.equal(f.timers.length, 1);
  f.mirror.signedOut();
  assert.equal(f.timers.length, 0);
});

test("a cloud folder lands on this Mac without the git hooks the cloud wrote", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "untar-hooks-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source"), landed = path.join(root, "landed"), archive = path.join(root, "workspace.tar.gz");
  for (const [file, text] of [["proj/a.txt", "a"], ["proj/.git/config", "[core]\n"], ["proj/.git/hooks/pre-commit", "#!/bin/sh\n"], ["proj/.git/modules/lib/hooks/post-checkout", "#!/bin/sh\n"], ["proj/.git/modules/lib/config", "[core]\n"], ["proj/docs/hooks/readme.md", "kept"]]) {
    fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true });
    fs.writeFileSync(path.join(source, file), text, { mode: 0o755 });
  }
  execFileSync("/usr/bin/tar", ["-czf", archive, "-C", source, "."]);
  fs.mkdirSync(landed);
  assert.deepEqual(await untarFile(archive, landed), { skipped: [] });
  for (const kept of ["proj/a.txt", "proj/.git/config", "proj/.git/modules/lib/config", "proj/docs/hooks/readme.md"]) assert.ok(fs.existsSync(path.join(landed, kept)), kept);
  for (const left of ["proj/.git/hooks", "proj/.git/modules/lib/hooks"]) assert.equal(fs.existsSync(path.join(landed, left)), false, left);
});
});

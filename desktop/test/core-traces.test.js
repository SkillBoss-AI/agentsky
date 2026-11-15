"use strict";

// The traces journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): trace-corpus, local-recorded-state, local-native-trace-hooks, local-native-state, local-transcript-lineage, local-transcript-long-turn, tool-images.

const { describe: coreGroup } = require("node:test");

coreGroup("trace-corpus", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TranscriptReader, discover } = require("../src/main/local-transcripts");

const corpus = path.join(__dirname, "fixtures", "traces");
const expected = JSON.parse(fs.readFileSync(path.join(corpus, "expected.json"), "utf8"));
const cases = Object.entries(expected).flatMap(([harness, files]) => Object.entries(files).map(([name, want]) => ({ harness, name, want, file: path.join(corpus, harness, name) })));

const projection = (conversation) => ({
  recordedState: conversation.recordedState,
  title: conversation.title,
  recordedTitle: conversation.recordedTitle,
  model: conversation.model,
  effort: conversation.effort,
  cwd: conversation.cwd,
  userTurns: conversation.userTurns,
  toolCalls: conversation.toolCalls,
  messages: conversation.all().map((message) => `${message.role}:${message.parts.map((part) => part.type + (part.status ? `(${part.status})` : "")).join(",")}`),
});

const recordedBytes = (file) => Buffer.from(fs.readFileSync(file, "utf8").split("\n").map((line) => {
  try { return JSON.stringify(JSON.parse(line)); } catch { return line; }
}).join("\n"));

const readWhole = (harness, file) => {
  const reader = new TranscriptReader({ harness, sessionId: "corpus", file });
  reader.read();
  return reader.conversation;
};

test("every trace in the corpus has an expectation and every expectation has a trace", () => {
  for (const harness of Object.keys(expected)) {
    const files = fs.readdirSync(path.join(corpus, harness)).filter((name) => name.endsWith(".jsonl")).sort();
    assert.deepEqual(files, Object.keys(expected[harness]).sort(), harness);
  }
});

for (const { harness, name, want, file } of cases) {
  test(`${harness}/${name} reads to its recorded projection`, () => {
    const { sessionId, ...shape } = want;
    assert.deepEqual(projection(readWhole(harness, file)), shape);
  });

  test(`${harness}/${name} read while it grows matches the finished read`, () => {
    const bytes = recordedBytes(file);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trace-grow-"));
    const live = path.join(dir, name);
    const reader = new TranscriptReader({ harness, sessionId: "corpus", file: live });
    let written = 0;
    fs.writeFileSync(live, "");
    for (const end of [0.13, 0.37, 0.5, 0.81, 1].map((share) => Math.floor(bytes.length * share))) {
      fs.appendFileSync(live, bytes.subarray(written, end));
      written = end;
      reader.read();
    }
    assert.deepEqual(projection(reader.conversation), projection(readWhole(harness, file)));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test("a multibyte character split across reads stays intact", () => {
  const file = path.join(corpus, "codex", "chinese-prompt.jsonl");
  const bytes = recordedBytes(file);
  const split = bytes.indexOf(Buffer.from("\u4f60\u597d")) + 1;
  assert.ok(split > 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trace-utf8-"));
  const live = path.join(dir, "rollout.jsonl");
  const reader = new TranscriptReader({ harness: "codex", sessionId: "corpus", file: live });
  fs.writeFileSync(live, bytes.subarray(0, split));
  reader.read();
  fs.appendFileSync(live, bytes.subarray(split));
  reader.read();
  assert.equal(reader.conversation.title, expected.codex["chinese-prompt.jsonl"].title);
  assert.doesNotMatch(JSON.stringify(reader.conversation.all()), /\uFFFD/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("discovery finds every corpus trace where Codex and Claude Code record them", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "trace-home-"));
  const codexDay = path.join(home, ".codex", "sessions", "2026", "11", "07");
  const claudeProject = path.join(home, ".claude", "projects", "-Users-dev-acme-api");
  fs.mkdirSync(codexDay, { recursive: true });
  fs.mkdirSync(claudeProject, { recursive: true });
  const want = [];
  for (const { harness, name, want: shape, file } of cases) {
    if (harness === "codex") {
      fs.copyFileSync(file, path.join(codexDay, `rollout-2026-11-07T09-00-00-${shape.sessionId}.jsonl`));
      want.push(`codex:${shape.sessionId}`);
    } else {
      const sessionId = name.replace(/\.jsonl$/, "");
      fs.copyFileSync(file, path.join(claudeProject, `${sessionId}.jsonl`));
      want.push(`claude_code:${sessionId}`);
    }
  }
  const found = discover({ env: {}, home });
  assert.deepEqual(found.map((entry) => entry.key).sort(), want.sort());
  for (const entry of found) assert.deepEqual(projection(readWhole(entry.harness, entry.file)), projection(readWhole(entry.harness, cases.find((item) => item.harness === entry.harness && (item.want.sessionId ?? item.name.replace(/\.jsonl$/, "")) === entry.sessionId).file)));
  fs.rmSync(home, { recursive: true, force: true });
});
});

coreGroup("local-recorded-state", () => {
const test = require("node:test"); const assert = require("node:assert/strict");
const { TranscriptReader } = require("../src/main/local-transcripts");
const reader = (harness, sourceKind) => new TranscriptReader({ harness, sourceKind, sessionId: "owned-fixture", file: "/unused" });
const feed = (target, records) => { for (const record of records) target.feed(JSON.stringify(record) + "\n"); return target.conversation.recordedState; };

test("recorded state starts unknown and assistant text never manufactures a terminal receipt", () => {
  const r = reader("claude_code"); assert.equal(r.conversation.recordedState, "unknown");
  assert.equal(feed(r, [{ type: "assistant", message: { content: [{ type: "text", text: "Done successfully" }] } }]), "unknown");
  assert.equal(feed(r, [{ type: "user", message: { content: "Do the work" } }]), "working");
  assert.equal(feed(r, [{ type: "assistant", message: { content: [{ type: "text", text: "Finished" }] } }]), "working");
});

test("Claude explicit terminal receipts distinguish completed and failed and reset on the next prompt", () => {
  const r = reader("claude_code");
  assert.equal(feed(r, [{ type: "result", subtype: "success", is_error: false }]), "completed");
  assert.equal(feed(r, [{ type: "user", message: { content: "Next task" } }]), "working");
  assert.equal(feed(r, [{ type: "result", subtype: "success", is_error: true }]), "failed");
  assert.equal(feed(r, [{ type: "result", subtype: "error_during_execution", is_error: true }]), "failed");
  assert.equal(feed(r, [{ type: "assistant", message: { stop_reason: "end_turn", model: "claude-sonnet-5-5", content: [] } }]), "completed");
});

test("another Claude child, synthetic response or metadata cannot complete its parent", () => {
  const r = reader("claude_code");
  feed(r, [{ type: "user", message: { content: "Parent task" } }]);
  for (const record of [
    { type: "result", subtype: "success", is_error: false, isSidechain: true },
    { type: "result", subtype: "success", is_error: false, parent_tool_use_id: "child-call" },
    { type: "result", subtype: "success", is_error: false, isMeta: true },
    { type: "assistant", message: { stop_reason: "end_turn", model: "<synthetic>", content: [] } },
  ]) assert.equal(feed(r, [record]), "working");
  assert.equal(feed(reader("claude_code", "subagent"), [{ type: "result", subtype: "success", is_error: false, isSidechain: true }]), "completed");
});

test("Codex records native start, completion and cancellation without freshness inference", () => {
  const r = reader("codex");
  for (const [type, state] of [["task_started", "working"], ["stream_error", "working"], ["error", "failed"], ["task_complete", "completed"], ["turn_started", "working"], ["turn_complete", "completed"], ["task_started", "working"], ["turn_aborted", "cancelled"]]) {
    assert.equal(feed(r, [{ type: "event_msg", timestamp: "2000-01-01T00:00:00Z", payload: { type } }]), state);
  }
});

test("an unreadable later record invalidates a previously completed observation", () => {
  const r = reader("claude_code");
  feed(r, [{ type: "result", subtype: "success", is_error: false }]);
  r.feed('{broken native JSON}\n'); assert.equal(r.conversation.recordedState, "unknown");
  feed(r, [{ type: "result", subtype: "success", is_error: false }]);
  r.feedLine("x".repeat(9 * 1024 * 1024)); assert.equal(r.conversation.recordedState, "unknown");
});
});

coreGroup("local-native-trace-hooks", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const { LocalRun } = require("../src/main/local-runner");

const claude = process.env.AGENTSKY_TEST_CLAUDE_BINARY;
const sky = process.env.AGENTSKY_TEST_SKY_BINARY;
test("installed old sky hooks exclude private native history while terminal consent still uploads", { skip: !claude || !sky, timeout: 45_000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-trace-hooks-"));
  const home = path.join(root, "home"), profile = path.join(root, "profile"), folder = path.join(root, "project");
  const original = path.join(home, ".claude"), skyConfig = path.join(home, ".config", "sky");
  for (const dir of [original, skyConfig, profile, folder]) fs.mkdirSync(dir, { recursive: true });
  const hookEvents = path.join(root, "hooks.jsonl"), unrelated = path.join(root, "unrelated.jsonl"), processes = path.join(root, "pids.jsonl");
  const hook = path.join(root, "hook.cjs"), other = path.join(root, "other.cjs"), preload = path.join(root, "processes.cjs");
  fs.writeFileSync(preload, `require('node:fs').appendFileSync(${JSON.stringify(processes)},process.pid+'\\n');`);
  fs.writeFileSync(hook, `const fs=require('node:fs'),cp=require('node:child_process');let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>{const event=JSON.parse(input);fs.appendFileSync(${JSON.stringify(hookEvents)},JSON.stringify({id:event.session_id,event:event.hook_event_name,sky:process.env.SKY_CONFIG_DIR||null})+'\\n');const child=cp.spawn(${JSON.stringify(sky)},['trace','sync','--hook'],{stdio:['pipe','ignore','ignore']});child.stdin.end(input);child.on('exit',code=>process.exit(code||0));});`);
  fs.writeFileSync(other, `require('node:fs').appendFileSync(${JSON.stringify(unrelated)},'called\\n');`);
  const command = file => `${JSON.stringify(process.execPath)} ${JSON.stringify(file)}`;
  const settings = JSON.stringify({ hooks: Object.fromEntries(["Stop", "SessionEnd"].map(event => [event, [{ hooks: [{ type: "command", command: command(hook) }, { type: "command", command: command(other) }] }]])) });
  fs.writeFileSync(path.join(original, "settings.json"), settings);
  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, autoUpdates: false }));
  const calls = [], stored = new Map(), runs = [];
  let port, uploadId = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const reply = (value, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url.startsWith("/storage/")) {
      if (req.headers["content-range"]?.startsWith("bytes */")) { res.writeHead(308); res.end(); return; }
      stored.set(req.url.slice("/storage/".length), bytes); reply({}); return;
    }
    const body = bytes.length ? JSON.parse(bytes) : {};
    if (req.url.startsWith("/api/v1/")) {
      assert.equal(req.headers.authorization, "Bearer synthetic-sky-key");
      assert.equal(req.headers["x-universe"], "synthetic-workspace");
      calls.push({ method: req.method, path: req.url, session: body.sessions?.[0]?.session_id });
      if (req.url.endsWith("/trace-library/check")) { reply({ sessions: body.sessions.map(session => ({ ...session, status: "upload" })) }); return; }
      if (req.url === "/api/v1/files/uploads") { const id = String(++uploadId); reply({ id, upload_url: `http://127.0.0.1:${port}/storage/${id}`, chunk_size: 1024 * 1024, size_bytes: body.size_bytes, expires_at: "2099-01-01T00:00:00Z" }); return; }
      if (/\/files\/uploads\/\d+\/complete$/.test(req.url)) { reply({ id: `file_${req.url.split("/").at(-2)}` }); return; }
      if (/\/files\/file_\d+\/content$/.test(req.url)) { res.end(stored.get(req.url.split("file_")[1].split("/")[0])); return; }
      if (req.method === "PUT" && req.url.includes("/trace-library/")) { reply({ status: "created" }); return; }
      if (req.url.endsWith("/events")) { reply({ data: [{ id: "evt_synthetic", status: "created" }] }); return; }
      reply({ error: { code: "unexpected", message: "unexpected synthetic route" } }, 400); return;
    }
    if (req.url.includes("count_tokens")) { reply({ input_tokens: 10 }); return; }
    if (!req.url.startsWith("/v1/messages")) { reply({}, 404); return; }
    assert.equal(req.headers["x-api-key"], "synthetic-claude-key");
    const message = { id: "msg_synthetic", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: "Synthetic reply" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!body.stream) { reply(message); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [{ type: "message_start", message: { ...message, content: [], stop_reason: null } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Synthetic reply" } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" }]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); port = server.address().port;
  t.after(async () => {
    await Promise.allSettled(runs.map(run => run.stop()));
    if (fs.existsSync(processes)) for (const pid of new Set(fs.readFileSync(processes, "utf8").trim().split("\n").map(Number))) { try { process.kill(pid, "SIGTERM"); } catch {} }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(skyConfig, "config.json"), JSON.stringify({ token: "synthetic-sky-key", apiBase: `http://127.0.0.1:${port}/api/v1`, currentUniverse: "synthetic-workspace" }));
  const consent = JSON.stringify({ enabled: true, rules: [], fallback: "synthetic-workspace" });
  fs.writeFileSync(path.join(skyConfig, "trace-sync.json"), consent);
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: root, NODE_OPTIONS: `--require ${preload}`, CODEX_HOME: path.join(home, ".codex"), ANTHROPIC_API_KEY: "synthetic-claude-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };
  const waitFor = async predicate => { const deadline = Date.now() + 10000; while (!predicate()) { assert.ok(Date.now() < deadline, "synthetic hook did not settle"); await new Promise(resolve => setTimeout(resolve, 30)); } };
  const events = () => fs.existsSync(hookEvents) ? fs.readFileSync(hookEvents, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  const turn = async privateNative => {
    const run = new LocalRun({ agent: "claude_code", folder, confirm: async () => false, text: "Synthetic hook privacy task", model: "claude-sonnet-4-6", ...(privateNative ? { nativeState: { dataDir: profile, env, home } } : {}) });
    runs.push(run); const done = once(run, "done");
    await run.start({ resolveBinary: async () => claude, subscriptionLaunch: async () => ({ launch: { env, args: ["--model", "claude-sonnet-4-6"] }, close() {} }) });
    return (await done)[0].cliSessionId;
  };
  const privateId = await turn(true);
  await waitFor(() => events().some(event => event.id === privateId && event.event === "Stop"));
  const terminalId = await turn(false);
  await waitFor(() => {
    try { return JSON.parse(fs.readFileSync(path.join(skyConfig, "trace-sync-state.json"))).sessions[`claude_code:${terminalId}`]?.status === "stored"; }
    catch { return false; }
  });
  assert.equal(calls.some(call => call.session === privateId || call.path.includes(privateId)), false);
  assert.ok(calls.some(call => call.session === terminalId));
  assert.ok(stored.size > 0);
  assert.ok([...stored.values()].some(bytes => bytes.includes(Buffer.from(terminalId))));
  assert.equal([...stored.values()].some(bytes => bytes.includes(Buffer.from(privateId))), false);
  assert.ok(events().filter(event => event.id === privateId).every(event => event.sky?.startsWith(profile + path.sep)));
  assert.ok(events().filter(event => event.id === terminalId).every(event => event.sky === null));
  assert.ok(fs.readFileSync(unrelated, "utf8").trim().split("\n").length >= 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(original, "settings.json"))).hooks, JSON.parse(settings).hooks);
  assert.equal(fs.readFileSync(path.join(skyConfig, "trace-sync.json"), "utf8"), consent);
  t.diagnostic(JSON.stringify({ privateHookCalls: events().filter(event => event.id === privateId).length, privateRemoteRequests: 0, terminalChecks: calls.filter(call => call.session === terminalId).length, uploadedSourceFiles: stored.size, terminalStored: true, unrelatedHookCalls: fs.readFileSync(unrelated, "utf8").trim().split("\n").length }));
});
});

coreGroup("local-native-state", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { LocalRun } = require("../src/main/local-runner");
const { LocalSync } = require("../src/main/local-sync");
const { nativeEnvironment, prepareNativeState } = require("../src/main/local-native-state");
const { discover } = require("../src/main/local-transcripts");
const { sessionFiles } = require("../src/main/continue-in-cloud");

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "native-profile-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CODEX_HOME: path.join(home, ".codex") };
  for (const dir of [env.CLAUDE_CONFIG_DIR, env.CODEX_HOME]) fs.mkdirSync(dir);
  const primary = path.join(home, "primary"), privateProfile = path.join(home, "private");
  const calls = [];
  const sync = new LocalSync({ home, env, dataDir: primary, localChats: () => [], workspace: () => "team",
    settings: { read: () => ({ localSync: { terminal: true } }) },
    
    api: localThreadsApi({ request: async () => ({}) }, { request: async (method, route, body) => { if (method === "GET") return { enabled: true }; calls.push(body); return { sessionId: `session-${calls.length}` }; } }),
  });
  sync.running = true;
  t.after(() => sync.stop());
  return { home, env, primary, privateProfile, sync, calls };
}

for (const agent of ["claude_code", "codex"]) test(`${agent}: a private profile's first native bytes never enter another profile's Terminal sync`, { timeout: 10_000 }, async (t) => {
  const { home, env, privateProfile, sync, calls } = fixture(t);
  const id = "11111111-1111-4111-8111-111111111111";
  const bin = path.join(home, "native-fixture");
  const sky = path.join(home, "terminal-sky"), observed = path.join(home, "child-environments.jsonl");
  env.SKY_CONFIG_DIR = sky;
  fs.mkdirSync(sky);
  const config = path.join(sky, "config.json");
  fs.writeFileSync(config, JSON.stringify({ apiBase: "http://127.0.0.1:9", token: "synthetic-only" }));
  const consent = JSON.stringify({ enabled: true, rules: [], fallback: "synthetic-workspace" });
  fs.writeFileSync(path.join(sky, "trace-sync.json"), consent);
  const capture = `const sky=process.env.SKY_CONFIG_DIR;fs.appendFileSync(${JSON.stringify(observed)},JSON.stringify({sky,native:process.env[${JSON.stringify(agent === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR")}],config:fs.realpathSync(p.join(sky,"config.json")),consent:JSON.parse(fs.readFileSync(p.join(sky,"trace-sync.json")))})+"\\n");`;
  const records = agent === "claude_code"
    ? [{ type: "user", uuid: "first", cwd: home, message: { content: "PRIVATE SYNTHETIC DOCUMENT" } }]
    : [{ type: "session_meta", payload: { id, cwd: home } }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "PRIVATE SYNTHETIC DOCUMENT" }] } }];
  const terminal = agent === "claude_code"
    ? [{ type: "system", subtype: "init", session_id: id }, { type: "result", subtype: "success", session_id: id, result: "finished" }]
    : [{ type: "thread.started", thread_id: id }, { type: "turn.completed", usage: {} }];
  fs.writeFileSync(bin, `#!${process.execPath}\nconst fs=require('node:fs'),p=require('node:path');${capture}const root=process.env[${JSON.stringify(agent === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR")}];const file=p.join(root,${JSON.stringify(agent === "codex" ? `sessions/rollout-${id}.jsonl` : `projects/${home.replace(/[^a-zA-Z0-9]/g, "-")}/${id}.jsonl`)});fs.mkdirSync(p.dirname(file),{recursive:true});fs.writeFileSync(file,${JSON.stringify(records.map(r => JSON.stringify(r)).join("\n") + "\n")});process.stdout.write(${JSON.stringify(terminal.map(r => JSON.stringify(r)).join("\n") + "\n")});\n`, { mode: 0o700 });
  if (agent === "codex") fs.writeFileSync(bin, `#!${process.execPath}
const fs=require('node:fs'),p=require('node:path'),r=require('node:readline');
${capture}
if(process.argv[2]!=="app-server")process.exit(2);
const file=p.join(process.env.CODEX_HOME,${JSON.stringify(`sessions/rollout-${id}.jsonl`)});
const send=x=>process.stdout.write(JSON.stringify(x)+"\\n");
r.createInterface({input:process.stdin}).on("line",line=>{const q=JSON.parse(line);if(!q.id)return;const thread={id:${JSON.stringify(id)},path:file};send({id:q.id,result:q.method==="thread/list"?{data:[],nextCursor:null}:q.method.startsWith("thread/")?{thread}:{}});if(q.method==="turn/start"){fs.mkdirSync(p.dirname(file),{recursive:true});fs.writeFileSync(file,${JSON.stringify(records.map(record=>JSON.stringify(record)).join("\n")+"\n")});send({method:"turn/completed",params:{threadId:thread.id,turn:{status:"completed"}}});}});
`, {mode:0o700});
  const run = new LocalRun({ agent, folder: home, text: "Synthetic private task", confirm: async () => false,
    nativeState: { dataDir: privateProfile, env, home },
  });
  t.after(() => run.stop());
  const done = once(run, "done");
  await run.start({ resolveBinary: async () => bin, subscriptionLaunch: async () => ({ launch: { env, args: [] }, close() {} }) });
  await done;
  const children = fs.readFileSync(observed, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const privateChildren = children.filter(child => child.native.startsWith(privateProfile + path.sep));
  assert.equal(privateChildren.length, 1);
  assert.ok(privateChildren[0].sky.startsWith(path.join(privateProfile, "local-chats", "native", "sky") + path.sep));
  assert.equal(privateChildren[0].config, fs.realpathSync(config));
  assert.deepEqual(privateChildren[0].consent, { enabled: false, rules: [] });
  if (agent === "codex") {
    const original = children.filter(child => child.native === env.CODEX_HOME);
    assert.equal(original.length, 1);
    assert.equal(original[0].sky, sky);
    assert.deepEqual(original[0].consent, JSON.parse(consent));
  }
  assert.equal(fs.readFileSync(path.join(sky, "trace-sync.json"), "utf8"), consent);
  await sync.sweep(true);
  assert.equal(calls.length, 0, "the other profile must not open a cloud mirror before or after native ID binding");
  assert.equal(discover({ env, home }).length, 0, "global terminal history contains no private bytes");
  assert.equal(discover({ env: nativeEnvironment(privateProfile, env), home }).length, 1, "the real native record remains available for private resume");
});

for (const agent of ["claude_code", "codex"]) test(`${agent}: an ordinary LocalRun retains the terminal trace namespace`, { timeout: 10_000 }, async t => {
  const { home, env } = fixture(t);
  const sky = path.join(home, "terminal-sky"), observed = path.join(home, "ordinary-environment.json");
  env.SKY_CONFIG_DIR = sky;
  fs.mkdirSync(sky);
  fs.writeFileSync(path.join(sky, "config.json"), JSON.stringify({ token: "synthetic-only" }));
  const consent = { enabled: true, rules: [], fallback: "synthetic-workspace" };
  fs.writeFileSync(path.join(sky, "trace-sync.json"), JSON.stringify(consent));
  const bin = path.join(home, "ordinary-fixture");
  const terminal = agent === "claude_code"
    ? [{ type: "system", subtype: "init", session_id: "synthetic-ordinary" }, { type: "result", subtype: "success", session_id: "synthetic-ordinary", result: "finished" }]
    : [{ type: "thread.started", thread_id: "synthetic-ordinary" }, { type: "turn.completed", usage: {} }];
  fs.writeFileSync(bin, `#!${process.execPath}\nconst fs=require('node:fs'),p=require('node:path');const sky=process.env.SKY_CONFIG_DIR;fs.writeFileSync(${JSON.stringify(observed)},JSON.stringify({sky,config:fs.realpathSync(p.join(sky,"config.json")),consent:JSON.parse(fs.readFileSync(p.join(sky,"trace-sync.json")))}));process.stdout.write(${JSON.stringify(terminal.map(record => JSON.stringify(record)).join("\n") + "\n")});`, { mode: 0o700 });
  const run = new LocalRun({ agent, folder: home, text: "Synthetic ordinary task", confirm: async () => false });
  t.after(() => run.stop());
  const done = once(run, "done");
  await run.start({ resolveBinary: async () => bin, subscriptionLaunch: async () => ({ launch: { env, args: [] }, close() {} }) });
  await done;
  assert.deepEqual(JSON.parse(fs.readFileSync(observed)), { sky, config: fs.realpathSync(path.join(sky, "config.json")), consent });
});

test("native configuration and file login keep their existing owners", (t) => {
  const { env, home, privateProfile } = fixture(t);
  for (const [root, name, value] of [[env.CODEX_HOME, "config.toml", 'model="fixture-model"'], [env.CODEX_HOME, "auth.json", '{"fixture":"not-a-credential"}'], [env.CLAUDE_CONFIG_DIR, "settings.json", '{"model":"fixture-model"}']]) fs.writeFileSync(path.join(root, name), value);
  for (const agent of ["codex", "claude_code"]) {
    const isolated = prepareNativeState(agent, { dataDir: privateProfile, env, home });
    const key = agent === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
    const file = agent === "codex" ? "config.toml" : "settings.json";
    assert.equal(fs.realpathSync(path.join(isolated[key], file)), fs.realpathSync(path.join(env[key], file)));
    if (agent === "codex") assert.equal(fs.existsSync(path.join(isolated.CODEX_HOME, "auth.json")), false);
  }
});

test("private parent and child traces wait for their own index while adjacent terminal sessions still sync", async (t) => {
  const { env, home, privateProfile, sync, calls } = fixture(t);
  const owned = nativeEnvironment(privateProfile, env);
  const put = (root, relative, id) => {
    const file = path.join(root, "projects/project", relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ type: "user", uuid: id, cwd: home, message: { content: "Synthetic turn" } })}\n`);
  };
  put(owned.CLAUDE_CONFIG_DIR, "private.jsonl", "private");
  put(owned.CLAUDE_CONFIG_DIR, "private/subagents/agent-child.jsonl", "child");
  put(env.CLAUDE_CONFIG_DIR, "terminal.jsonl", "terminal");
  await sync.sweep(true);
  assert.deepEqual(calls.map(call => call.sourceSessionId), ["terminal"]);
  sync.dataDir = privateProfile;
  await sync.sweep(true);
  assert.equal(sync.readers.has("claude_code:private"), false, "no body reader before the native ID is bound by its owning profile");
  sync.localChats = () => [{ agent: "claude_code", cliSessionId: "private", nativeState: true, workspace: "private-workspace" }];
  await sync.sweep(true);
  assert.deepEqual(calls.slice(1).map(call => call.sourceSessionId), ["private", "private/agent-child"]);
  assert.ok(calls.slice(1).every(call => call.origin === "app"));
});

for (const agent of ["claude_code", "codex"]) test(`${agent}: legacy resume copies only its native session and later refuses a missing private copy`, (t) => {
  const { env, home, privateProfile } = fixture(t);
  const id = "11111111-1111-4111-8111-111111111111";
  const root = agent === "codex" ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR;
  const relative = agent === "codex" ? `sessions/rollout-${id}.jsonl` : `projects/project/${id}.jsonl`;
  const content = agent === "codex" ? `${JSON.stringify({ type: "session_meta", payload: { id, cwd: home } })}\n` : '{}\n';
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), content);
  fs.writeFileSync(path.join(path.dirname(path.join(root, relative)), "neighbor.jsonl"), "NEIGHBOR");
  const prepared = prepareNativeState(agent, { dataDir: privateProfile, env, home, nativeId: id });
  const found = sessionFiles(agent, id, { dataDir: privateProfile, env, home, isolated: true });
  assert.equal(fs.readFileSync(path.join(found.root, found.transcript), "utf8"), content);
  assert.equal(fs.readFileSync(path.join(root, relative), "utf8"), content, "old terminal history is preserved");
  assert.equal(fs.existsSync(path.join(path.dirname(path.join(found.root, found.transcript)), "neighbor.jsonl")), false);
  fs.unlinkSync(path.join(found.root, found.transcript));
  assert.throws(() => prepareNativeState(agent, { dataDir: privateProfile, env, home, nativeId: id, isolated: true }), { code: "session_missing" });
  assert.throws(() => sessionFiles(agent, id, { dataDir: privateProfile, env, home, isolated: true }), { code: "session_missing" });
  assert.notEqual(prepared.CODEX_HOME, env.CODEX_HOME);
});

test("unsafe profile placement or changed configuration references fail before native launch", (t) => {
  const { env, home, privateProfile } = fixture(t);
  assert.throws(() => prepareNativeState("codex", { dataDir: path.join(env.CODEX_HOME, "sessions", "profile"), env, home }), /outside shared native history/);
  fs.writeFileSync(path.join(env.CODEX_HOME, "config.toml"), 'model="fixture"');
  const target = path.join(nativeEnvironment(privateProfile, env).CODEX_HOME, "config.toml");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'model="wrong"');
  assert.throws(() => prepareNativeState("codex", { dataDir: privateProfile, env, home }), /configuration reference changed/);
});


test("Codex private child lineage cannot be adopted as another profile's terminal work", async (t) => {
  const { env, home, privateProfile, sync, calls } = fixture(t);
  const root = nativeEnvironment(privateProfile, env).CODEX_HOME;
  for (const [id, parent] of [["owned-root", null], ["owned-child", "owned-root"]]) {
    const file = path.join(root, "sessions", `rollout-${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      { type: "session_meta", payload: { id, cwd: home, ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent } } } } : {}) } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Synthetic private child" }] } },
    ].map(record => JSON.stringify(record)).join("\n") + "\n");
  }
  await sync.sweep(true);
  assert.equal(calls.length, 0);
  sync.dataDir = privateProfile;
  await sync.sweep(true);
  assert.equal(sync.readers.size, 0);
  sync.localChats = () => [{ agent: "codex", cliSessionId: "owned-root", nativeState: true, workspace: "private-workspace", nativeRolloutPath: path.join(root, "sessions/rollout-owned-root.jsonl"), nativeRolloutPaths: { "owned-child": path.join(root, "sessions/rollout-owned-child.jsonl") } }];
  await sync.sweep(true);
  assert.deepEqual(calls.map(call => call.sourceSessionId), ["owned-root", "owned-child"]);
  assert.ok(calls.every(call => call.origin === "app"));
});


test("Claude keeps the exact original secure-storage namespace, including the default empty marker", (t) => {
  const { home, privateProfile } = fixture(t);
  for (const [env, expected] of [[{}, ""], [{ CLAUDE_CONFIG_DIR: path.join(home, "custom") }, path.join(home, "custom")], [{ CLAUDE_CONFIG_DIR: path.join(home, "custom"), CLAUDE_SECURESTORAGE_CONFIG_DIR: "" }, ""], [{ CLAUDE_SECURESTORAGE_CONFIG_DIR: path.join(home, "credential-owner") }, path.join(home, "credential-owner")]]) {
    const next = prepareNativeState("claude_code", { dataDir: fs.mkdtempSync(path.join(home, "secure-storage-")), env, home });
    assert.equal(next.CLAUDE_SECURESTORAGE_CONFIG_DIR, expected);
    assert.equal(fs.existsSync(path.join(next.CLAUDE_CONFIG_DIR, ".credentials.json")), false, "the native secure-storage owner is addressed directly, without a private credential link or copy");
  }
});

test("private Codex sync follows the bound native head, and rechecks it after admission", async t => {
  const { env, home, privateProfile, sync, calls } = fixture(t);
  sync.dataDir = privateProfile;
  const root = nativeEnvironment(privateProfile, env).CODEX_HOME;
  const id = "11111111-1111-4111-8111-111111111111";
  const files = ["old", "current"].map((label, index) => {
    const file = path.join(root, "sessions", `rollout-${label}-${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      { type: "session_meta", payload: { id, cwd: home } },
      { type: "response_item", timestamp: `2026-11-06T00:00:0${index}.000Z`, payload: { type: "message", role: "user", content: [{ type: "input_text", text: `Synthetic ${label} head` }] } },
    ].map(record => JSON.stringify(record)).join("\n") + "\n");
    return file;
  });
  fs.utimesSync(files[0], Date.now() / 1000 + 10, Date.now() / 1000 + 10);
  const chat = { agent: "codex", cliSessionId: id, nativeState: true, workspace: "team", nativeRolloutPath: files[1] };
  sync.localChats = () => [chat];
  const uploads = [];
  sync.api.request = async (method, route, body, options) => { if (route === "/threads/local") return sync.api.local.request(method, route, body, options); uploads.push(body); return {}; };
  const originalRequest = sync.api.local.request;
  sync.api.local.request = async (...args) => {
    const answer = await originalRequest(...args);
    if (args[0] === "POST") chat.nativeRolloutPath = files[0];
    return answer;
  };
  await sync.sweep(true);
  assert.equal(calls.length, 1);
  assert.equal(uploads.length, 0, "a head change during admission cannot export the stale projection");
  assert.equal(sync.readers.get(`codex:${id}`).file, fs.realpathSync(files[1]), "mtime must not choose the old rollout");
  sync.api.local.request = originalRequest;
  chat.nativeRolloutPath = files[1];
  await sync.sweep(true);
  assert.equal(uploads.length, 1);
  assert.ok(JSON.stringify(uploads).includes("Synthetic current head"));
  assert.equal(JSON.stringify(uploads).includes("Synthetic old head"), false);
});

test("a lifted ancestor freezes native descendants before their first cloud upload", async t => {
  const { home, env, sync, calls } = fixture(t);
  const root = path.join(env.CLAUDE_CONFIG_DIR, "projects/project");
  for (const relative of ["parent.jsonl", "parent/subagents/agent-child.jsonl"]) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: "user", uuid: relative, cwd: home, message: { content: "Synthetic local append" } }) + "\n");
  }
  sync.localChats = () => [{ agent: "claude_code", cliSessionId: "parent", workspace: "team", lifted: { sessionId: "cloud-parent" } }];
  sync.state.sources["claude_code:parent"] = { sessionId: "old-mirror", stopped: "continued", sent: {} };
  await sync.sweep(true);
  assert.equal(calls.length, 0);
  assert.equal(sync.readers.size, 0);
});

test("Stop during native credential installation completes immediately and cannot start a late turn", async t => {
  const { home, env, privateProfile } = fixture(t);
  let entered, release, credentialsClosed = false;
  const installing = new Promise(resolve => { entered = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const requests = [], done = [];
  const run = new LocalRun({ agent: "codex", folder: home, text: "Synthetic stopped turn", nativeState: { dataDir: privateProfile, home, env } });
  run.on("done", result => done.push(result));
  const started = run.start({ resolveBinary: async () => "/synthetic/codex", subscriptionLaunch: async () => null,
    codexCredentials: () => ({ acquire: async () => ({}), install: async () => { entered(); await hold; }, close: () => { credentialsClosed = true; } }),
    codexServer: () => Object.assign(new (require("node:events").EventEmitter)(), { proc: { pid: null }, closed: false, initialize: async () => {}, request: async method => requests.push(method), async close() { if (!this.closed) { this.closed = true; this.emit("close"); } } }),
  });
  await installing;
  run.stop();
  assert.deepEqual(done, [{ cliSessionId: null, stopped: true }]);
  assert.equal(credentialsClosed, true);
  release();
  await started;
  assert.equal(done.length, 1);
  assert.deepEqual(requests, []);
});

test("the selected root model and effort do not become global overrides for restored children", async t => {
  const { home, env, privateProfile } = fixture(t);
  const requests = [], launches = [];
  const run = new LocalRun({ agent: "codex", folder: home, text: "Synthetic root turn", model: "gpt-6.1-sol", effort: "high", nativeState: { dataDir: privateProfile, home, env } });
  t.after(() => run.stop().catch(() => {}));
  await run.start({ resolveBinary: async () => "/synthetic/codex", subscriptionLaunch: async () => null,
    codexCredentials: () => ({ acquire: async () => ({}), install: async () => {}, close() {} }),
    codexServer: options => {
      launches.push(options.args);
      return Object.assign(new (require("node:events").EventEmitter)(), { proc: { pid: null }, closed: false, initialize: async () => {},
        request: async (method, params) => { requests.push({ method, params }); return method === "thread/start" ? { thread: { id: "synthetic-root", path: null } } : {}; },
        async close() { if (!this.closed) { this.closed = true; this.emit("close"); } },
      });
    },
  });
  assert.equal(launches.flat().some(value => /^(model|model_reasoning_effort)=/.test(value)), false);
  assert.equal(requests.find(request => request.method === "thread/start").params.model, "gpt-6.1-sol");
  assert.equal(requests.find(request => request.method === "turn/start").params.effort, "high");
});

test("an uncommitted migration copy never replaces the legacy chat's current source", async t => {
  const { home, env, privateProfile } = fixture(t);
  const id = "11111111-1111-4111-8111-111111111111";
  const privateEnv = prepareNativeState("codex", { dataDir: privateProfile, home, env });
  const relative = `sessions/rollout-${id}.jsonl`;
  for (const root of [env.CODEX_HOME, privateEnv.CODEX_HOME]) {
    fs.mkdirSync(path.join(root, "sessions"), { recursive: true });
    fs.writeFileSync(path.join(root, relative), JSON.stringify({ type: "session_meta", payload: { id, cwd: home } }) + "\n");
  }
  assert.equal(sessionFiles("codex", id, { dataDir: privateProfile, home, env, isolated: false }).root, env.CODEX_HOME);
  const found = await require("../src/main/local-codex-history").sessionFilesAsync("codex", id, { dataDir: privateProfile, home, env, isolated: false });
  try { assert.equal(found.root, env.CODEX_HOME); } finally { found.dispose(); }
});

for (const agent of ["claude_code", "codex"]) test(`${agent}: linked private history cannot redirect the first native write into shared history`, t => {
  const { home, env, privateProfile } = fixture(t);
  const owned = prepareNativeState(agent, { dataDir: privateProfile, home, env });
  const root = agent === "codex" ? owned.CODEX_HOME : nativeEnvironment(privateProfile, env).CLAUDE_CONFIG_DIR;
  const shared = agent === "codex" ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR;
  const directory = agent === "codex" ? "sessions" : "projects";
  if (fs.existsSync(path.join(root, directory))) fs.rmdirSync(path.join(root, directory));
  fs.symlinkSync(shared, path.join(root, directory));
  const before = fs.readdirSync(shared);
  assert.throws(() => prepareNativeState(agent, { dataDir: privateProfile, home, env }), /native.*(directory|history)/i);
  assert.deepEqual(fs.readdirSync(shared), before);
});

test("a linked private native SQLite store cannot redirect private state into the original home", t => {
  const { home, env, privateProfile } = fixture(t);
  const owned = prepareNativeState("codex", { dataDir: privateProfile, home, env });
  const original = path.join(env.CODEX_HOME, "state_5.sqlite");
  fs.writeFileSync(original, "synthetic original state");
  fs.symlinkSync(original, path.join(owned.CODEX_HOME, "state_5.sqlite"));
  assert.throws(() => prepareNativeState("codex", { dataDir: privateProfile, home, env }), /native.*history/i);
  assert.equal(fs.readFileSync(original, "utf8"), "synthetic original state");
});

test("native configuration projection carries only schema resource paths and private storage", () => {
  const { codexConfigurationArgs } = require("../src/main/local-native-state");
  const original = {
    model: "synthetic-original-model", model_reasoning_effort: "high", model_instructions_file: "/original/instructions.md", model_catalog_json: "/original/catalog.json",
    profiles: { "profile.with.dot": { model: "other", model_instructions_file: "/original/profile.md" } },
    agents: { "role.with.dot": { config_file: "/original/role.toml", description: "SYNTHETIC_NOT_A_PATH" } },
    model_providers: { "provider.with.dot": { auth: { cwd: "/original/commands", command: "SYNTHETIC_NOT_A_PATH" }, http_headers: { Authorization: "SYNTHETIC_SECRET" } } },
    skills: { config: [{ path: "/original/SKILL.md", enabled: false }, { name: "named-skill", enabled: true }] },
    otel: { exporter: { "otlp-http": { endpoint: "SYNTHETIC_NOT_A_PATH", tls: { "client-private-key": "/original/key.pem" } } } },
    log_dir: "/original/global-logs", sqlite_home: "/original/global-db",
  };
  const args = codexConfigurationArgs(original, "/private/native", ["-c", 'log_dir="/not-private"']);
  assert.equal(args.some(value => value.includes("SYNTHETIC_")), false);
  assert.equal(args.some(value => value.includes("synthetic-original-model")), false);
  assert.ok(args.some(value => value.includes('"role.with.dot"={"config_file"="/original/role.toml"}')));
  assert.ok(args.some(value => value.includes('"client-private-key"="/original/key.pem"')));
  assert.ok(args.some(value => value.includes('"name"="named-skill"')));
  assert.deepEqual(args.slice(-4), ["-c", 'sqlite_home="/private/native"', "-c", 'log_dir="/private/native/log"']);
  assert.throws(() => codexConfigurationArgs({ model_instructions_file: "unresolved.md" }, "/private/native"), /unresolved resource/);
});

test("shared native configuration resolves the same owner across account homes and refuses missing or replaced inputs", t => {
  const { env, home, privateProfile } = fixture(t);
  const named = path.join(home, "named-codex"); fs.mkdirSync(named);
  const config = path.join(env.CODEX_HOME, "config.toml"); fs.writeFileSync(config, 'model="synthetic"');
  fs.symlinkSync(config, path.join(named, "config.toml"));
  prepareNativeState("codex", { dataDir: privateProfile, env, home });
  const next = prepareNativeState("codex", { dataDir: privateProfile, env: { ...env, CODEX_HOME: named }, home });
  assert.equal(fs.realpathSync(path.join(next.CODEX_HOME, "config.toml")), config);
  fs.unlinkSync(path.join(named, "config.toml")); fs.writeFileSync(path.join(named, "config.toml"), 'model="different"');
  assert.throws(() => prepareNativeState("codex", { dataDir: privateProfile, env: { ...env, CODEX_HOME: named }, home }), /configuration reference changed/);
  fs.unlinkSync(config);
  assert.throws(() => prepareNativeState("codex", { dataDir: privateProfile, env, home }), /configuration reference changed/);
});


for (const destination of ["outside", "other-profile"]) test(`Claude context history refuses a ${destination} link before native launch`, t => {
  const { env, home, privateProfile } = fixture(t);
  const owned = prepareNativeState("claude_code", { dataDir: privateProfile, env, home });
  const projects = path.join(owned.CLAUDE_CONFIG_DIR, "projects");
  const canonical = path.join(nativeEnvironment(privateProfile, env).CLAUDE_CONFIG_DIR, "projects");
  assert.equal(fs.realpathSync(projects), fs.realpathSync(canonical));
  const foreign = destination === "outside" ? path.join(home, "external-projects") : path.join(nativeEnvironment(path.join(home, "other-profile"), env).CLAUDE_CONFIG_DIR, "projects");
  fs.mkdirSync(foreign, { recursive: true });
  fs.unlinkSync(projects); fs.symlinkSync(foreign, projects);
  assert.throws(() => prepareNativeState("claude_code", { dataDir: privateProfile, env, home }), /configuration reference changed/);
});

test("native-generated configuration stays local only while its original owner has no corresponding file", t => {
  const { env, home, privateProfile } = fixture(t);
  const owned = prepareNativeState("claude_code", { dataDir: privateProfile, env, home });
  fs.writeFileSync(path.join(owned.CLAUDE_CONFIG_DIR, "settings.json"), "{}");
  prepareNativeState("claude_code", { dataDir: privateProfile, env, home });
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, "settings.json"), "{}");
  assert.throws(() => prepareNativeState("claude_code", { dataDir: privateProfile, env, home }), /configuration reference changed/);
});


test("Claude canonical project descendants cannot redirect a private write outside its profile", t => {
  const { env, home, privateProfile } = fixture(t);
  prepareNativeState("claude_code", { dataDir: privateProfile, env, home });
  const projects = path.join(nativeEnvironment(privateProfile, env).CLAUDE_CONFIG_DIR, "projects");
  fs.symlinkSync(env.CLAUDE_CONFIG_DIR, path.join(projects, "linked-project"));
  assert.throws(() => prepareNativeState("claude_code", { dataDir: privateProfile, env, home }), /native history is linked/);
});

for (const permissionMode of ["bypass", "auto", "manual", null]) for (const resume of [false, true]) test(`private native Codex ${resume ? "resume" : "start"} preserves ${permissionMode ?? "device-default"} permissions and selected account ownership`, async t => {
  const { home, env, privateProfile } = fixture(t);
  const selected = path.join(home, "selected-codex"); fs.mkdirSync(selected);
  const isolated = prepareNativeState("codex", { dataDir: privateProfile, home, env: { ...env, CODEX_HOME: selected } });
  const id = "11111111-1111-4111-8111-111111111111";
  const file = path.join(isolated.CODEX_HOME, "sessions", `rollout-${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ type: "session_meta", payload: { id, cwd: home } }) + "\n");
  const requests = [], launches = [], credentials = [];
  const accountArgs = ["-c", `model_instructions_file=${JSON.stringify(path.join(selected, "instructions.md"))}`];
  fs.writeFileSync(path.join(selected, "instructions.md"), "Synthetic instructions");
  const run = new LocalRun({ agent: "codex", folder: home, text: "Synthetic permission compatibility", permissionMode,
    accountEnv: { CODEX_HOME: selected }, accountArgs, model: "gpt-6.1-sol", effort: "high", cliSessionId: resume ? id : null,
    nativeState: { dataDir: privateProfile, home, env, isolated: true, rolloutPath: resume ? file : null },
  });
  run.on("error", () => {});
  t.after(() => run.stop().catch(() => {}));
  await run.start({ resolveBinary: async () => "/synthetic/codex", subscriptionLaunch: async () => null,
    codexCredentials: options => { credentials.push(options); return { acquire: async () => ({}), install: async () => {}, close() {} }; },
    codexServer: options => {
      launches.push(options);
      return Object.assign(new (require("node:events").EventEmitter)(), { proc: { pid: null }, closed: false, initialize: async () => {},
        request: async (method, params) => { requests.push({ method, params }); return method === "thread/list" ? { data: [], nextCursor: null } : method.startsWith("thread/") ? { thread: { id, path: file } } : {}; },
        async close() { if (!this.closed) { this.closed = true; this.emit("close"); } },
      });
    },
  });
  const thread = requests.find(request => request.method === (resume ? "thread/resume" : "thread/start"));
  assert.ok(thread);
  assert.equal(thread.params.sandbox, permissionMode === "bypass" ? "danger-full-access" : "workspace-write");
  assert.equal(thread.params.approvalPolicy, "never");
  assert.equal(thread.params.model, "gpt-6.1-sol");
  assert.equal(requests.find(request => request.method === "turn/start").params.effort, "high");
  assert.equal(credentials[0].env.CODEX_HOME, selected);
  assert.deepEqual(credentials[0].args, accountArgs);
  assert.equal(launches[0].env.CODEX_HOME, isolated.CODEX_HOME);
  assert.equal(launches[0].env.SKY_CONFIG_DIR, isolated.SKY_CONFIG_DIR);
  assert.deepEqual(launches[0].args.slice(0, 2), accountArgs);
  assert.equal(fs.existsSync(path.join(isolated.CODEX_HOME, "auth.json")), false);
});

for (const agent of ["claude_code", "codex"]) test(`${agent}: private native hooks keep CLI identity without inheriting terminal trace consent`, (t) => {
  const { env, home, privateProfile } = fixture(t);
  const sky = path.join(home, ".config", "sky");
  fs.mkdirSync(sky, { recursive: true });
  const config = path.join(sky, "config.json");
  fs.writeFileSync(config, JSON.stringify({ token: "synthetic-only", currentUniverse: "synthetic-workspace" }));
  const consent = JSON.stringify({ enabled: true, fallback: "synthetic-workspace", rules: [] });
  fs.writeFileSync(path.join(sky, "trace-sync.json"), consent);
  const settings = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "synthetic-unrelated-hook" }] }] } });
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, "settings.json"), settings);
  const next = prepareNativeState(agent, { dataDir: privateProfile, env, home });
  assert.notEqual(next.SKY_CONFIG_DIR, sky);
  assert.ok(next.SKY_CONFIG_DIR.startsWith(privateProfile + path.sep));
  assert.ok(fs.lstatSync(path.join(next.SKY_CONFIG_DIR, "config.json")).isSymbolicLink());
  assert.equal(fs.realpathSync(path.join(next.SKY_CONFIG_DIR, "config.json")), config);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(next.SKY_CONFIG_DIR, "trace-sync.json"))), { enabled: false, rules: [] });
  assert.equal(fs.readFileSync(path.join(sky, "trace-sync.json"), "utf8"), consent);
  assert.equal(fs.readFileSync(path.join(next.CLAUDE_CONFIG_DIR, "settings.json"), "utf8"), settings);
  assert.equal(prepareNativeState(agent, { dataDir: privateProfile, env, home }).SKY_CONFIG_DIR, next.SKY_CONFIG_DIR);
  const other = path.join(home, "other-sky"); fs.mkdirSync(other); fs.writeFileSync(path.join(other, "config.json"), "{}");
  const second = prepareNativeState(agent, { dataDir: privateProfile, env: { ...env, SKY_CONFIG_DIR: other }, home });
  assert.notEqual(second.SKY_CONFIG_DIR, next.SKY_CONFIG_DIR);
  assert.equal(fs.realpathSync(path.join(second.SKY_CONFIG_DIR, "config.json")), path.join(other, "config.json"));
  fs.unlinkSync(path.join(next.SKY_CONFIG_DIR, "trace-sync.json"));
  fs.symlinkSync(path.join(sky, "trace-sync.json"), path.join(next.SKY_CONFIG_DIR, "trace-sync.json"));
  assert.throws(() => prepareNativeState(agent, { dataDir: privateProfile, env, home }), /trace sync configuration/);
  assert.equal(fs.readFileSync(path.join(sky, "trace-sync.json"), "utf8"), consent);
});
});

coreGroup("local-transcript-lineage", () => {
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { discover, TranscriptReader } = require("../src/main/local-transcripts");

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-lineage-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { home, write(file, records) {
    const target = path.join(home, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
    return target;
  } };
}
const meta = (id, parent) => ({ type: "session_meta", payload: { id, cwd: "/fixture", ...(parent ? { parent_thread_id: parent, source: { subagent: { thread_spawn: { parent_thread_id: parent } } } } : {}) } });

test("child discovery is opt-in and scoped to its native parent, including identical child filenames", (t) => {
  const f = fixture(t);
  f.write(".claude/projects/project/parent.jsonl", []);
  f.write(".claude/projects/project/parent/subagents/agent-same.jsonl", []);
  f.write(".claude/projects/project/other/subagents/agent-same.jsonl", []);
  assert.equal(discover({ home: f.home, env: {} }).length, 1);
  const found = discover({ home: f.home, env: {}, includeChildren: true });
  assert.equal(found.length, 3);
  const children = found.filter((entry) => entry.sourceKind === "subagent");
  assert.equal(new Set(children.map((entry) => entry.key)).size, 2);
  assert.deepEqual(children.map((entry) => entry.parentCliSessionId).sort(), ["other", "parent"]);
  assert.ok(children.every((entry) => entry.relation === "child-agent" && entry.parentEngine === "claude_code"));
});

test("a child reader preserves its own sidechain messages and environment without changing parent model provenance", () => {
  const child = new TranscriptReader({ harness: "claude_code", sessionId: "parent/agent-child", file: "/unused", sourceKind: "subagent" });
  const parent = new TranscriptReader({ harness: "claude_code", sessionId: "parent", file: "/unused" });
  for (const record of [
    { type: "user", uuid: "question", isSidechain: true, cwd: "/fixture-child", gitBranch: "child", message: { content: "Inspect fixture" } },
    { type: "assistant", uuid: "answer", isSidechain: true, message: { model: "child-model", content: [{ type: "text", text: "Fixture result" }] } },
  ]) { const line = JSON.stringify(record) + "\n"; child.feed(line); parent.feed(line); }
  assert.equal(child.conversation.userTurns, 1);
  assert.equal(child.conversation.all().length, 2);
  assert.deepEqual(child.conversation.environment, { cwd: "/fixture-child", branch: "child" });
  assert.equal(child.conversation.model, "child-model");
  assert.equal(parent.conversation.model, null);
  assert.equal(parent.conversation.all().length, 0);
});

test("Codex lineage belongs to the first header, not inherited fork history, and is absent by default", (t) => {
  const f = fixture(t);
  f.write(".codex/sessions/2026/10/27/rollout-child.jsonl", [meta("child", "parent"), meta("ancestor", "unrelated")]);
  const plain = discover({ home: f.home, env: {} });
  assert.equal(plain[0].sessionId, "child");
  assert.equal(plain[0].parentCliSessionId, undefined);
  const [child] = discover({ home: f.home, env: {}, includeChildren: true });
  assert.equal(child.parentCliSessionId, "parent");
  assert.equal(child.parentEngine, "codex");
  assert.equal(child.relation, "child-agent");
});

test("Codex session and archive duplicates keep one native identity and its newest copy", (t) => {
  const f = fixture(t);
  const old = f.write(".codex/sessions/rollout-old.jsonl", [meta("same", "parent")]);
  const newer = f.write(".codex/archived_sessions/rollout-new.jsonl", [meta("same", "parent")]);
  fs.utimesSync(old, 1, 1); fs.utimesSync(newer, 2, 2);
  const found = discover({ home: f.home, env: {}, includeChildren: true });
  assert.equal(found.length, 1); assert.equal(found[0].file, newer);
});

test("Codex child projection excludes inherited ordinals without dropping its own boundary turn", () => {
  const reader = new TranscriptReader({ harness: "codex", sessionId: "child", file: "/unused", sourceKind: "subagent" });
  const user = (ordinal, text) => ({ type: "response_item", ordinal, payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  for (const record of [
    { ...meta("child", "parent"), ordinal: 0, payload: { ...meta("child", "parent").payload, subagent_history_start_ordinal: 22 } },
    { ...meta("ancestor"), ordinal: 1 },
    user(21, "Inherited parent task"),
    user(22, "Own child task"),
  ]) reader.feed(JSON.stringify(record) + "\n");
  assert.equal(reader.conversation.userTurns, 1);
  assert.equal(reader.conversation.all()[0].parts[0].text, "Own child task");
  assert.equal(reader.conversation.environment.cwd, "/fixture");
});

test("a Codex child's tasks from its parent agent are its turns, and a parent never counts agent mail as its own", () => {
  const mail = (ordinal, text) => ({ type: "response_item", ordinal, payload: { type: "agent_message", author: "/root", recipient: "/root/worker", content: [{ type: "input_text", text: "Message Type: NEW_TASK\nPayload:\n" }, { type: "input_text", text }] } });
  const child = new TranscriptReader({ harness: "codex", sessionId: "child", file: "/unused", sourceKind: "subagent" });
  const parent = new TranscriptReader({ harness: "codex", sessionId: "parent", file: "/unused" });
  for (const record of [{ ...meta("child", "parent"), ordinal: 0, payload: { ...meta("child", "parent").payload, subagent_history_start_ordinal: 5 } }, mail(4, "Inherited"), mail(6, "Fix the flaky test")]) {
    child.feed(JSON.stringify(record) + "\n");
    parent.feed(JSON.stringify(record) + "\n");
  }
  assert.equal(child.conversation.userTurns, 1);
  assert.match(child.conversation.all()[0].parts[0].text, /Fix the flaky test/);
  assert.equal(parent.conversation.userTurns, 0);
});

test("a newer Codex child that names its fork only by its own history start still resolves its lineage", (t) => {
  const f = fixture(t);
  const root = path.join(f.home, ".codex");
  f.write(".codex/sessions/2026/11/09/rollout-2026-11-09T00-00-00-11111111-1111-4111-8111-111111111111.jsonl", [
    { type: "session_meta", ordinal: 0, payload: { id: "11111111-1111-4111-8111-111111111111", cwd: "/fixture", history_mode: "paginated" } },
    { type: "response_item", ordinal: 1, payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Parent task" }] } },
  ]);
  f.write(".codex/sessions/2026/11/09/rollout-2026-11-09T00-00-01-22222222-2222-4222-8222-222222222222.jsonl", [
    { type: "session_meta", ordinal: 0, payload: { id: "22222222-2222-4222-8222-222222222222", cwd: "/fixture", history_mode: "paginated", forked_from_id: "11111111-1111-4111-8111-111111111111", parent_thread_id: "11111111-1111-4111-8111-111111111111", subagent_history_start_ordinal: 2 } },
  ]);
  const { codexSessionFiles } = require("../src/main/continue-in-cloud");
  assert.doesNotThrow(() => codexSessionFiles(root, "22222222-2222-4222-8222-222222222222", { includeChildren: false }));
});

test("oversized tool output is bounded and marked incomplete without claiming a parsed result", () => {
  const reader = new TranscriptReader({ harness: "codex", sessionId: "fixture", file: "/unused" });
  reader.feed(JSON.stringify({ type: "response_item", payload: { type: "function_call", call_id: "fixture-call", name: "read", arguments: "{}" } }) + "\n");
  reader.feed('{"type":"response_item","ordinal":8,"payload":{"type":"custom_tool_call_output","call_id":"fixture-call","output":"');
  for (let i = 0; i < 20; i++) reader.feed("x".repeat(1024 * 1024));
  assert.ok(reader.tail.length < 64 * 1024);
  assert.ok(reader.oversizePrefix.length <= 64 * 1024);
  reader.feed('"}}\n' + JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ text: "After oversized output" }] } }) + "\n");
  assert.equal(reader.diagnostics.oversizedRecords, 1);
  const parts = reader.conversation.all()[0].parts;
  assert.equal(parts.filter((part) => part.type === "tool_result").length, 0);
  assert.equal(parts.find((part) => part.type === "tool_call").call_id, "fixture-call");
  assert.ok(parts.some((part) => /Trace incomplete/.test(part.text ?? "")));
  assert.ok(reader.conversation.all()[0].parts.some((part) => part.text?.includes("After oversized output")));
});

test("oversized unbound output never fabricates a tool-call relationship", () => {
  const reader = new TranscriptReader({ harness: "codex", sessionId: "fixture", file: "/unused" });
  reader.feedLine('{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"unknown","output":"' + "x".repeat(9 * 1024 * 1024));
  assert.equal(reader.conversation.all()[0].parts[0].type, "text");
  assert.match(reader.conversation.all()[0].parts[0].text, /Trace incomplete/);
});


test("child discovery refuses a subagents directory that links outside its native parent", (t) => {
  const f = fixture(t);
  f.write(".claude/projects/project/parent.jsonl", []);
  const outside = f.write("outside/agent-private.jsonl", []);
  const parent = path.join(f.home, ".claude/projects/project/parent");
  fs.mkdirSync(parent);
  fs.symlinkSync(path.dirname(outside), path.join(parent, "subagents"));
  assert.equal(discover({ home: f.home, env: {}, includeChildren: true }).length, 1);
});

test("nested metadata in an oversized assistant record cannot forge an observed tool result", () => {
  const reader = new TranscriptReader({ harness: "codex", sessionId: "fixture", file: "/unused" });
  reader.feed(JSON.stringify({ type: "response_item", payload: { type: "function_call", call_id: "fixture-call", name: "read", arguments: "{}" } }) + "\n");
  reader.feedLine('{"type":"response_item","payload":{"type":"message","role":"assistant","metadata":{"type":"custom_tool_call_output","call_id":"fixture-call"},"content":"' + "x".repeat(9 * 1024 * 1024));
  assert.equal(reader.conversation.all()[0].parts.filter((part) => part.type === "tool_result").length, 0);
  assert.equal(reader.diagnostics.oversizedRecords, 1);
});

test("native discovery does not follow linked transcript-store roots", (t) => {
  const f = fixture(t);
  const outside = f.write("outside/rollout-child.jsonl", [meta("child", "parent")]);
  fs.mkdirSync(path.join(f.home, ".codex"));
  fs.symlinkSync(path.dirname(outside), path.join(f.home, ".codex/archived_sessions"));
  fs.mkdirSync(path.join(f.home, ".claude"));
  fs.symlinkSync(path.dirname(outside), path.join(f.home, ".claude/projects"));
  assert.deepEqual(discover({ home: f.home, env: {}, includeChildren: true }), []);
});
});

coreGroup("local-transcript-long-turn", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TranscriptReader, MESSAGE_MAX } = require("../src/main/local-transcripts");

const PLATFORM_PARTS = 2_000;

function codexTurn(t, calls, resultBytes) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-turn-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "rollout.jsonl");
  const at = "2026-11-05T00:00:00.000Z";
  const line = (type, payload) => JSON.stringify({ timestamp: at, type, payload });
  const lines = [line("response_item", { type: "message", role: "user", content: [{ text: "Do the long job" }] })];
  for (let index = 0; index < calls; index += 1) {
    lines.push(line("response_item", { type: "function_call", call_id: `c${index}`, name: "exec_command", arguments: JSON.stringify({ cmd: `step ${index}` }) }));
    lines.push(line("response_item", { type: "function_call_output", call_id: `c${index}`, output: "o".repeat(resultBytes) }));
  }
  lines.push(line("response_item", { type: "message", role: "assistant", content: [{ text: "Finished" }] }));
  lines.push(line("response_item", { type: "message", role: "user", content: [{ text: "Next" }] }));
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

const read = (file, options) => {
  const reader = new TranscriptReader({ harness: "codex", sessionId: "s", file, ...options });
  reader.read();
  return reader.conversation;
};
const callsIn = (messages) => messages.flatMap((message) => message.parts).filter((part) => part.type === "tool_call").map((part) => part.call_id);

test("a turn of 13,000 calls keeps every call, in order, within the platform's size and part limits", (t) => {
  const conversation = read(codexTurn(t, 13_000, 2_000), { pagesLongTurns: true });
  const messages = conversation.all();
  assert.deepEqual(callsIn(messages), Array.from({ length: 13_000 }, (_, index) => `c${index}`));
  assert.ok(messages.length > 2);
  for (const message of messages) {
    assert.ok(Buffer.byteLength(JSON.stringify(message)) <= MESSAGE_MAX, `${message.id} is too large`);
    assert.ok(message.parts.length <= PLATFORM_PARTS, `${message.id} has ${message.parts.length} parts`);
    message.parts.forEach((part, index) => assert.equal(part.index, index));
  }
  assert.equal(new Set(messages.map((message) => message.id)).size, messages.length);
  assert.equal(messages.at(-1).role, "user");
});

test("tiny parts also start a new message before the part limit", (t) => {
  const messages = read(codexTurn(t, 3_000, 1), { pagesLongTurns: true }).all();
  assert.equal(Math.max(...messages.map((message) => message.parts.length)) <= 1_500, true);
  assert.equal(callsIn(messages).length, 3_000);
});

test("reading a file again gives the same ids, and a growing turn only changes its newest message", (t) => {
  const file = codexTurn(t, 2_000, 2_000);
  const first = read(file, { pagesLongTurns: true }).all().map((message) => message.id);
  assert.deepEqual(read(file, { pagesLongTurns: true }).all().map((message) => message.id), first);

  const reader = new TranscriptReader({ harness: "codex", sessionId: "s", file, pagesLongTurns: true });
  reader.read();
  reader.conversation.takeChanged();
  reader.feed(`${JSON.stringify({ timestamp: "2026-11-05T00:00:00.000Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ text: "One more" }] } })}\n`);
  assert.equal(reader.conversation.takeChanged().length, 1);
});

test("a conversation synced the old way keeps one message per turn", (t) => {
  const conversation = read(codexTurn(t, 2_000, 2_000), {});
  const agents = conversation.all().filter((message) => message.role === "agent");
  assert.equal(agents.length, 1);
  assert.ok(callsIn(agents).length < 2_000);
  assert.ok(Buffer.byteLength(JSON.stringify(agents[0])) <= MESSAGE_MAX);
});
});

coreGroup("tool-images", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readToolImages, TranscriptReader } = require("../src/main/local-transcripts");
const { createTranslator } = require("../src/main/local-translator");

const PICTURE = Buffer.from("not really a picture").toString("base64");

function transcript(t, lines) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-images-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "t.jsonl");
  fs.writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  return file;
}

const at = "2026-11-05T00:00:00.000Z";
const claudeResult = (id, content) => ({ type: "user", uuid: `u-${id}`, timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
const claudeCall = (id) => ({ type: "assistant", uuid: `a-${id}`, timestamp: at, message: { role: "assistant", model: "m", content: [{ type: "tool_use", id, name: "mcp__Claude_Browser__computer", input: { action: "screenshot" } }] } });
const image = { type: "image", source: { type: "base64", media_type: "image/png", data: PICTURE } };

test("a picture stays out of the message, and the result says it is on this Mac", (t) => {
  const file = transcript(t, [{ type: "user", uuid: "p", timestamp: at, message: { role: "user", content: "Look" } }, claudeCall("c1"), claudeResult("c1", [{ type: "text", text: "Done" }, image]), claudeCall("c2"), claudeResult("c2", [image, image])]);
  const reader = new TranscriptReader({ harness: "claude_code", sessionId: "s", file });
  reader.read();
  const results = reader.conversation.all().flatMap((message) => message.parts).filter((part) => part.type === "tool_result");
  assert.equal(results[0].result.text, "Done\n[1 screenshot, kept on the Mac that took it]");
  assert.equal(results[1].result.text, "[2 screenshots, kept on the Mac that took them]");
  assert.doesNotMatch(JSON.stringify(results), new RegExp(PICTURE));
});

test("a call's pictures read back from the transcript, and only that call's", async (t) => {
  const file = transcript(t, [claudeCall("c1"), claudeResult("c1", [image]), claudeCall("c2"), claudeResult("c2", [{ type: "text", text: "None" }])]);
  assert.deepEqual(await readToolImages(file, "c1"), [{ mediaType: "image/png", data: PICTURE }]);
  assert.deepEqual(await readToolImages(file, "c2"), []);
  assert.deepEqual(await readToolImages(file, "missing"), []);
});

test("a Codex result's inline picture reads back too", async (t) => {
  const file = transcript(t, [{ timestamp: at, type: "response_item", payload: { type: "function_call_output", call_id: "c9", output: { content: [{ type: "input_image", image_url: `data:image/jpeg;base64,${PICTURE}` }] } } }]);
  assert.deepEqual(await readToolImages(file, "c9"), [{ mediaType: "image/jpeg", data: PICTURE }]);
});

test("the search crosses read boundaries in a large transcript without holding the event loop", async (t) => {
  const filler = Array.from({ length: 900 }, (_, index) => claudeResult(`f${index}`, [{ type: "text", text: "x".repeat(8 * 1024) }]));
  const file = transcript(t, [...filler, claudeResult("late", [image])]);
  let worst = 0;
  let last = performance.now();
  const clock = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 1);
  assert.equal((await readToolImages(file, "late")).length, 1);
  clearInterval(clock);
  assert.ok(worst < 250, `the event loop stalled for ${Math.round(worst)} ms`);
});

test("a local chat's result carries the same line", () => {
  const { translateLine } = createTranslator({ agent: "claude_code" });
  const [event] = translateLine(claudeResult("c1", [{ type: "text", text: "Done" }, image]));
  assert.equal(event.part.result, "Done\n[1 screenshot, kept on the Mac that took it]");
});
});

coreGroup("trace-library-sync", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { TraceLibrarySync, disclosureFrom, summaryFrom } = require("../src/main/trace-library-sync");

const ENABLE_OUTPUT = [
  "Trace sync is on on this machine. It reads only:",
  "  /Users/ada/.claude/projects",
  "  /Users/ada/.codex/sessions",
  "and sends each session, redacted here first, to:",
  "  anything else → team-a",
  "A repository's .agentsky.json \"workspace\" wins over these rules.",
].join("\n");

function fixture({ choice = null, machine = "mac_1", output = "Uploaded 3 (3 → team-a); unchanged 1; kept local 0; empty 0; another member's 0; failed 0. Scanned 4, 3 changed.", code = 0, app = true } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "trace-library-sync-"));
  const runs = [], requests = [];
  let current = choice;
  const api = { request: async (method, route, body, options) => {
    requests.push({ method, route, body, workspace: options?.workspace });
    if (method === "PUT") current = body.enabled ? { machine_id: machine, workspace: { slug: options.workspace, name: "Team A" }, enabled_at: "2026-11-13T00:00:00.000Z" } : { machine_id: machine, workspace: null, enabled_at: null };
    return current ?? { machine_id: machine, workspace: null, enabled_at: null };
  } };
  const fork = (entry, args, { env }) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    const config = env.SKY_CONFIG_DIR && fs.existsSync(path.join(env.SKY_CONFIG_DIR, "trace-sync.json")) ? JSON.parse(fs.readFileSync(path.join(env.SKY_CONFIG_DIR, "trace-sync.json"), "utf8")) : null;
    runs.push({ args, env, config });
    setImmediate(() => { child.stdout.emit("data", args.includes("--enable") ? ENABLE_OUTPUT : output); child.emit("close", code); });
    return child;
  };
  const sync = new TraceLibrarySync({
    api, entry: "/app/sky/dist/index.js", fork, exists: () => true, dataDir,
    environment: () => ({ SKY_API_TOKEN: "ast_test", SKY_API_URL: "http://localhost:3000/api/v1" }),
    machineId: () => machine, deviceName: () => "Ada's Mac", signedIn: () => true,
    appProfile: () => (app ? { CLAUDE_CONFIG_DIR: path.join(dataDir, "app", ".claude"), CODEX_HOME: path.join(dataDir, "app", "codex") } : null),
  });
  return { sync, runs, requests, dataDir };
}

test("the disclosure is what sky trace sync --enable prints", () => {
  assert.deepEqual(disclosureFrom(ENABLE_OUTPUT), {
    folders: ["/Users/ada/.claude/projects", "/Users/ada/.codex/sessions"],
    routes: ["anything else → team-a", "A repository's .agentsky.json \"workspace\" wins over these rules."],
  });
  assert.equal(disclosureFrom("not logged in"), null);
  assert.deepEqual(summaryFrom("1/1 checked\nUploaded 2 (2 → a); unchanged 5; kept local 0; empty 0; another member's 0; failed 1. Scanned 8, 3 changed."), { uploaded: 2, unchanged: 5, local: 0, failed: 1, scanned: 8 });
});

test("nothing runs while the platform names no workspace for this Mac", async () => {
  const f = fixture();
  await f.sync.syncNow();
  assert.equal(f.runs.length, 0);
  const saved = JSON.parse(fs.readFileSync(path.join(f.dataDir, "trace-library", "shared", "trace-sync.json"), "utf8"));
  assert.equal(saved.enabled, false);
  assert.equal(f.sync.snapshot().lastRun, null);
});

test("the disclosure runs in a scratch directory and uploads nothing", async () => {
  const f = fixture();
  const disclosure = await f.sync.disclosure("team-a");
  assert.deepEqual(f.runs[0].args, ["trace", "sync", "--enable", "--default", "team-a"]);
  assert.ok(!f.runs[0].env.SKY_CONFIG_DIR.startsWith(f.dataDir));
  assert.equal(fs.existsSync(f.runs[0].env.SKY_CONFIG_DIR), false);
  assert.ok(disclosure.folders.includes(path.join(f.dataDir, "app", ".claude", "projects")));
  assert.equal(f.requests.length, 0);
});

test("turning it on records the choice, then runs the bundled uploader over both folder sets into that workspace", async () => {
  const f = fixture();
  await f.sync.configure({ workspace: "team-a", enabled: true });
  assert.deepEqual(f.requests[0], { method: "PUT", route: "/trace-library/devices/mac_1", body: { enabled: true }, workspace: "team-a" });
  await f.sync.syncNow();
  const uploads = f.runs.filter((run) => !run.args.includes("--enable"));
  assert.equal(uploads.length, 2);
  for (const run of uploads) {
    assert.deepEqual(run.args, ["trace", "sync"]);
    assert.deepEqual({ enabled: run.config.enabled, fallback: run.config.fallback, rules: run.config.rules, device: run.config.device, sessions: run.config.sessions }, { enabled: true, fallback: "team-a", rules: [], device: "Ada's Mac", sessions: false });
    assert.equal(run.env.SKY_API_TOKEN, "ast_test");
  }
  assert.equal(uploads[0].env.CLAUDE_CONFIG_DIR, process.env.CLAUDE_CONFIG_DIR);
  assert.equal(uploads[1].env.CLAUDE_CONFIG_DIR, path.join(f.dataDir, "app", ".claude"));
  assert.notEqual(uploads[0].env.SKY_CONFIG_DIR, uploads[1].env.SKY_CONFIG_DIR);
  assert.equal(f.sync.snapshot().lastRun.uploaded, 6);
});

test("turning it off stops further runs and leaves the uploader off", async () => {
  const f = fixture({ choice: { machine_id: "mac_1", workspace: { slug: "team-a", name: "Team A" }, enabled_at: "2026-11-13T00:00:00.000Z" } });
  await f.sync.configure({ workspace: "team-a", enabled: false });
  const before = f.runs.length;
  await f.sync.syncNow();
  assert.equal(f.runs.length, before);
  for (const pass of ["shared", "app"]) assert.equal(JSON.parse(fs.readFileSync(path.join(f.dataDir, "trace-library", pass, "trace-sync.json"), "utf8")).enabled, false);
});

test("moving the switch to another workspace starts that workspace's uploads from nothing, so nothing pending for the old one is sent", async () => {
  const f = fixture({ choice: { machine_id: "mac_1", workspace: { slug: "team-a", name: "Team A" }, enabled_at: "2026-11-13T00:00:00.000Z" } });
  await f.sync.syncNow();
  const pending = path.join(f.dataDir, "trace-library", "shared", "trace-pending", "held");
  fs.mkdirSync(pending, { recursive: true });
  await f.sync.syncNow();
  assert.equal(fs.existsSync(pending), true);
  await f.sync.configure({ workspace: "team-b", enabled: true });
  await f.sync.syncNow();
  assert.equal(fs.existsSync(pending), false);
  assert.equal(f.runs.at(-1).config.fallback, "team-b");
});

test("a Mac without a registration cannot turn it on", async () => {
  const f = fixture({ machine: null });
  await assert.rejects(f.sync.configure({ workspace: "team-a", enabled: true }), { code: "not_registered" });
  assert.equal(f.sync.snapshot().reason, "not_registered");
});
});

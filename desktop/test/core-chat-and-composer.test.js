"use strict";

// The chat-and-composer journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): composer, new-chat-goal, local-models, local-chat-permission-mode, threads, thread-list, turn-run.

const { describe: coreGroup } = require("node:test");

coreGroup("composer", () => {
const test = require("node:test");
const assert = require("node:assert/strict");

const { assertMacReachChoice, register, upload, multipart, startFields, sendFields } = require("../src/main/composer");

function fakeApi(answers = {}) {
  const calls = [];
  return {
    calls,
    apiBase: "https://api.example/v1",
    token: () => (answers.signedOut ? null : "ast_x"),
    headers: (extra = {}) => ({ authorization: "Bearer ast_x", ...extra }),
    fetch: async (url, init) => {
      calls.push({ url, init });
      const answer = answers.fetch ?? { status: 201, body: { id: "file_1", filename: "notes.txt", mime_type: "text/plain", size_bytes: 5 } };
      return { ok: answer.status < 300, status: answer.status, json: async () => answer.body };
    },
    request: async (method, path, body, options) => {
      calls.push({ method, path, body, options });
      return (answers.request ?? (() => ({})))(method, path, body);
    },
  };
}

function registered({ api = fakeApi() } = {}) {
  const handlers = {};
  const opened = [];
  register({ handle: (channel, handler) => { handlers[channel] = handler; }, api, authorized: (work) => work(), openOutside: async (url) => { opened.push(url); return { opened: true }; }, appBase: "https://app.example" });
  return { handlers, api, opened };
}

test("a file is sent as one multipart field carrying its name and type", () => {
  const { contentType, body } = multipart({ name: "notes \"v2\".txt", mediaType: "text/plain", data: Buffer.from("hello") }, "BOUNDARY");
  assert.equal(contentType, "multipart/form-data; boundary=BOUNDARY");
  assert.equal(body.toString("utf8"), "--BOUNDARY\r\nContent-Disposition: form-data; name=\"file\"; filename=\"notes %22v2%22.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--BOUNDARY--\r\n");
});

test("an upload goes to the platform's files with the person's token and answers with the reference a message names", async () => {
  const api = fakeApi();
  const stored = await upload(api, { name: "notes.txt", mediaType: "text/plain", bytes: new TextEncoder().encode("hello").buffer });
  assert.deepEqual(stored, { id: "file_1", name: "notes.txt", mediaType: "text/plain", sizeBytes: 5 });
  const [{ url, init }] = api.calls;
  assert.equal(url, "https://api.example/v1/files");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, "Bearer ast_x");
  assert.match(init.headers["content-type"], /^multipart\/form-data; boundary=/);
  assert.ok(init.body.includes(Buffer.from("hello")));
});

test("an empty or oversized file is refused before anything is sent, and a refusal carries the platform's words", async () => {
  const api = fakeApi();
  await assert.rejects(upload(api, { name: "empty.txt", mediaType: "text/plain", bytes: new ArrayBuffer(0) }), /empty\.txt is empty/);
  await assert.rejects(upload(api, { name: "big.bin", mediaType: "application/octet-stream", bytes: new ArrayBuffer(32 * 1024 * 1024 + 1) }), /larger than 32 MB/);
  assert.equal(api.calls.length, 0);
  const refused = fakeApi({ fetch: { status: 413, body: { error: { code: "payload_too_large", message: "The file is too large." } } } });
  await assert.rejects(upload(refused, { name: "a.txt", mediaType: "text/plain", bytes: new Uint8Array([1]) }), (error) => error.status === 413 && error.code === "payload_too_large" && error.message === "The file is too large.");
  const broken = fakeApi({ fetch: { status: 500, body: { error: { code: "internal_error", message: "stack trace" } } } });
  await assert.rejects(upload(broken, { name: "a.txt", mediaType: "text/plain", bytes: new Uint8Array([1]) }), /Could not attach a\.txt\. Try again\./);
});

test("a message and a new chat carry only well-formed extras", () => {
  assert.deepEqual(sendFields({}), {});
  assert.deepEqual(sendFields({ files: [{ id: "file_1", name: "a.png", mediaType: "image/png", sizeBytes: 9 }, { name: "no id" }, null] }), { files: [{ id: "file_1", name: "a.png", mediaType: "image/png" }] });
  assert.deepEqual(startFields({ files: [], capabilities: ["exa.search", 7], project: { repoFullName: "acme/site", branch: "main", extra: true }, universe: "someone-else" }), {
    capabilities: ["exa.search", "7"],
    project: { repoFullName: "acme/site", branch: "main" },
  });
  assert.deepEqual(startFields({ project: { repoFullName: "acme/site" } }), {});
  assert.deepEqual(startFields({ permissionMode: "ask" }), { permissionMode: "ask" });
  assert.deepEqual(startFields({ permissionMode: "bypass" }), {});
  const mount = { id: "dmt_abc123", root: "/Users/me/site", label: "site", mcpUrl: "https://mac-0123456789abcdef0123456789abcdef.agentsky.dev/mcp" };
  assert.deepEqual(startFields({ project: { live: true, mount: { ...mount, extra: true }, folder: "/Users/me/site", name: "site" } }), { machineMount: mount });
  assert.deepEqual(startFields({ project: { live: true, mount: { ...mount, id: "mac_notamount" } } }), {});
  assert.deepEqual(startFields({ project: { local: true, folder: "/Users/me/site", name: "site" } }), {});
  const browser = { id: "dmt_brw1", root: "browser:", label: "Browser", mcpUrl: mount.mcpUrl };
  assert.deepEqual(startFields({ browserMount: browser }), { browserMount: browser });
  assert.deepEqual(startFields({ project: { live: true, mount }, browserMount: { ...browser, extra: true } }), { machineMount: mount, browserMount: browser });
  assert.deepEqual(startFields({ browserMount: { ...browser, root: "/Users/me" } }), {});
  assert.deepEqual(startFields({ browserMount: null }), {});
  const screen = { id: "dmt_scr1", root: "screen:", label: "Screen", mcpUrl: mount.mcpUrl };
  assert.deepEqual(startFields({ screenMount: screen, browserMount: browser }), { browserMount: browser, screenMount: screen });
  assert.deepEqual(startFields({ screenMount: browser }), {});
  assert.deepEqual(startFields({ browserMount: screen }), {});
});

test("a chat's model and thinking level are read and changed through the public API", async () => {
  const { handlers, api: threadsApi } = registered({ api: fakeApi({ request: () => ({ llm: "claude-sonnet-5", reasoningEffort: "high" }) }) });
  assert.deepEqual(await handlers["composer:set-engine"]({ chatId: "thread/1", llm: "claude-sonnet-5" }), { llm: "claude-sonnet-5", reasoningEffort: "high" });
  await handlers["composer:set-engine"]({ chatId: "t", reasoningEffort: null });
  await handlers["composer:engine"]({ chatId: "t" });
  assert.deepEqual(threadsApi.calls.map((call) => [call.method, call.path, call.body]), [
    ["PATCH", "/threads/thread%2F1/engine", { llm: "claude-sonnet-5" }],
    ["PATCH", "/threads/t/engine", { reasoningEffort: null }],
    ["GET", "/threads/t/engine", undefined],
  ]);
});

test("a goal is read, set, paused, resumed and cleared on the platform session, each change with a key of its own", async () => {
  const { handlers, api } = registered({ api: fakeApi({ request: (method) => ({ goal: method === "GET" ? null : { id: "goal_1", status: "active" } }) }) });
  assert.equal(await handlers["composer:goal"]({ sessionId: "sess_1" }), null);
  assert.deepEqual(await handlers["composer:set-goal"]({ sessionId: "sess_1", objective: "Ship it", requestId: "request-1" }), { id: "goal_1", status: "active" });
  await handlers["composer:pause-goal"]({ sessionId: "sess_1" });
  await handlers["composer:resume-goal"]({ sessionId: "sess_1" });
  await handlers["composer:clear-goal"]({ sessionId: "sess_1" });
  assert.deepEqual(api.calls.map((call) => [call.method, call.path, call.body]), [
    ["GET", "/sessions/sess_1/goal", undefined],
    ["POST", "/sessions/sess_1/goal", { objective: "Ship it" }],
    ["POST", "/sessions/sess_1/goal/pause", undefined],
    ["POST", "/sessions/sess_1/goal/resume", undefined],
    ["DELETE", "/sessions/sess_1/goal", undefined],
  ]);
  assert.equal(api.calls[1].options.idempotencyKey, "request-1");
  const keys = api.calls.slice(2).map((call) => call.options.idempotencyKey);
  assert.equal(new Set(keys).size, 3);
});

test("plans come from the consumer app, the catalog and repositories from the public API; connecting GitHub opens the browser", async () => {
  const { handlers, api, opened } = registered({
    api: fakeApi({ request: (method, path) => (path === "/threads/options" ? { agents: [], tools: [{ id: "search" }], defaultCapabilities: ["exa.search"] } : path === "/consumer/plans" ? { plans: [{ provider: "anthropic", name: "Claude" }], reconnect: [{ provider: "openai", name: "ChatGPT" }] } : { capabilities: ["exa.search"] }) }),
  });
  assert.deepEqual(await handlers["composer:catalog"]({}), { tools: [{ id: "search" }], defaultCapabilities: ["exa.search"] });
  assert.deepEqual(await handlers["composer:plans"]({}), [{ provider: "anthropic", name: "Claude" }]);
  assert.deepEqual(await handlers["composer:plans-to-reconnect"]({}), [{ provider: "openai", name: "ChatGPT" }]);
  await handlers["composer:projects"]({});
  await handlers["composer:remember-project"]({ project: { repoFullName: "acme/site", branch: "main" } });
  await handlers["composer:remember-project"]({});
  assert.deepEqual(api.calls.filter((call) => call.path === "/projects").map((call) => [call.method, call.path, call.body]), [
    ["GET", "/projects", undefined],
    ["PUT", "/projects", { project: { repoFullName: "acme/site", branch: "main" } }],
    ["PUT", "/projects", { project: null }],
  ]);
  await handlers["composer:connect-github"]({});
  assert.deepEqual(opened, ["https://app.example/connectors"]);
});

test("a signed-out app asks the platform nothing", async () => {
  const { handlers, api } = registered({ api: fakeApi({ signedOut: true }) });
  await assert.rejects(handlers["composer:plans"]({}), /Sign in/);
  await assert.rejects(handlers["composer:goal"]({ sessionId: "sess_1" }), /Sign in/);
  assert.equal(api.calls.length, 0);
});

test("every composer call the page can make has a handler", () => {
  const { handlers } = registered();
  const preload = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "src", "preload.js"), "utf8");
  const named = [...preload.matchAll(/call\("(composer:[a-z-]+)"\)/g)].map((match) => match[1]).filter((channel) => channel !== "composer:options");
  assert.ok(named.length >= 13);
  assert.deepEqual(named.filter((channel) => !handlers[channel]), []);
});


test("a private Mac lend requires one agent while ordinary comparisons remain available", () => {
  const compare = [{ agentType: "codex" }];
  assert.doesNotThrow(() => assertMacReachChoice({ compare }));
  assert.doesNotThrow(() => assertMacReachChoice({ browser: true }));
  for (const reach of [{ browser: true }, { chromeTab: true }, { screen: true }, { project: { live: true } }]) assert.throws(() => assertMacReachChoice({ compare, ...reach }), /Choose one agent/);
  assert.doesNotThrow(() => assertMacReachChoice({ chromeTab: true }));
  assert.throws(() => assertMacReachChoice({ browser: true, chromeTab: true }), /either a browser on this Mac or your Chrome tab/);
});

test("app context stays separate from visible message words", () => {
  assert.deepEqual(sendFields({ context: ["Read the complete diff."] }), { context: ["Read the complete diff."] });
  for (const context of ["text", [1], [""], Array(21).fill("x"), ["x".repeat(100_001)]]) {
    assert.deepEqual(sendFields({ context }), {});
  }
});

test("native composer attachments use the existing Drive queue without reading renderer bytes", async () => {
  const api = fakeApi();
  const handlers = {};
  const progress = [];
  let admitted;
  register({ handle: (name, handler) => { handlers[name] = handler; }, api, authorized: (work) => work(),
    getDrive: () => ({ uploadFile: async (file, report) => { admitted = file; report(42); return { id: "file_native", filename: "native.bin", mime_type: "application/octet-stream", size_bytes: 40 * 1024 * 1024 }; } }),
    sendToPage: (...args) => progress.push(args) });
  const stored = await handlers["composer:upload"]({ path: "/tmp/native.bin", uploadId: "u1", size: 1, name: "untrusted" });
  assert.equal(admitted, "/tmp/native.bin");
  assert.deepEqual(stored, { id: "file_native", name: "native.bin", mediaType: "application/octet-stream", sizeBytes: 40 * 1024 * 1024 });
  assert.deepEqual(progress, [["composer:upload-progress", { uploadId: "u1", percent: 42 }]]);
  assert.equal(api.calls.length, 0);
  await assert.rejects(handlers["composer:upload"]({ path: "/tmp/native.bin", bytes: new Uint8Array([1]) }), /one file source/);
});
});

coreGroup("new-chat-goal", () => {
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function mainFixture({ goalFailure=false, creationFailure=false, failAllCreations=false }={}) {
  const main = readFileSync(path.join(__dirname, '../src/main/index.js'),'utf8');
  const section = main.slice(main.indexOf('const initialGoalStarts = new Map();'), main.indexOf('handle("sessions:send"'));
  let callback, opens=0, ends=0, uuid=0;
  const creates=[], goals=[];
  const c={
    handle(_name,fn) {callback=fn;}, authorized:fn=>fn(), assertCloudSessionAllowed(){}, macOnly:false,
    notifications:{askOnce(){}},settings:{},
    composer:{assertMacReachChoice(){},startFields:v=>v},threads:{startFields:()=>({})},agents:{startFields:()=>({})},
    transcript:{secretBody:x=>x},crypto:{randomUUID:()=>`uuid-0000000000000000-${++uuid}`},
    thisMac:{aloneIn:async()=>true,openScreen:async()=>({id:`screen-${++opens}`}),openBrowser:async()=>({id:`browser-${++opens}`}),endBrowser:async()=>{ends++;},endScreen:async()=>{ends++;},assignBrowser(){},assignScreen(){},assignFolder(){}},
    api:{token:()=> 'fixture-token',request:async(_method,path,body,opts)=>{if(path==='/threads')return c.threadsApi.request(_method,path,body);goals.push({path,body,opts});if(goalFailure){goalFailure=false;throw new Error('goal unavailable');}return {goal:{id:'g'}};}},
    threadsApi:{request:async(method,path,body)=>{creates.push(JSON.parse(JSON.stringify({method,path,body})));if(creationFailure || failAllCreations){creationFailure=false;throw new Error('response lost');}return {playgroundId:'thread1',columns:[{columnId:'c1',sessionId:'s1'},{columnId:'c2',sessionId:'s2'}]};}},
    sessionPath:id=>`/sessions/${id}`,timezone:()=> 'UTC',SENT_FROM_MAC:{},threadActions:{started(){}},titleFrom:x=>x,
    threadSessions:new Map(),chatTitles:new Map(),untitledThreads:new Set(),streams:{watch(){}},
  };
  vm.runInNewContext(section,c);
  return { run:input=>callback(input), creates,goals,opens:()=>opens,ends:()=>ends };
}
const input={agentType:'codex',llm:'gpt-test',text:'Complete the report',initialGoal:true,requestId:'saved-goal-0000000001',screen:true,workspace:'team'};

test('Mac retries a failed goal on the retained sessions and never sends an ordinary opener', async()=>{
  const f=mainFixture({goalFailure:true});
  await assert.rejects(f.run(input), /existing chat/);
  const result=await f.run(input);
  assert.equal(result.id,'thread1');assert.equal(f.creates.length,1);assert.equal(f.creates[0].body.holdOpener,true);
  assert.equal(f.opens(),1);assert.equal(f.ends(),0);
  assert.deepEqual(f.goals.map(g=>g.opts.idempotencyKey),['saved-goal-0000000001:goal:s1','saved-goal-0000000001:goal:s1','saved-goal-0000000001:goal:s2']);
});
test('Mac retries an uncertain creation with the exact same mount and request body',async()=>{
  const f=mainFixture({creationFailure:true});await assert.rejects(f.run(input),/response lost/);await f.run(input);
  assert.equal(f.creates.length,2);assert.deepEqual(f.creates[0],f.creates[1]);assert.equal(f.opens(),1);assert.equal(f.ends(),0);
});
test('Mac refuses goal attachments before creating any session or mount',async()=>{
  const f=mainFixture();await assert.rejects(f.run({...input,files:[{id:'file'}]}),/no attached files/);
  assert.equal(f.creates.length,0);assert.equal(f.opens(),0);
});
test('Mac ordinary new-chat flow retains its normal immediate opener',async()=>{
  const f=mainFixture();await f.run({...input,initialGoal:false,screen:false});
  assert.equal(f.creates[0].body.holdOpener,undefined);assert.equal(f.creates[0].body.text,input.text);assert.equal(f.goals.length,0);
});

test('Mac bounds retained failed starts and still permits retrying them',async()=>{
  const f=mainFixture({failAllCreations:true});
  for(let i=0;i<32;i++) await assert.rejects(f.run({...input,requestId:`saved-goal-request-${i}`}),/response lost/);
  await assert.rejects(f.run({...input,requestId:'saved-goal-over-limit'}),/Finish retrying/);
  assert.equal(f.creates.length,32);assert.equal(f.opens(),32);
  await assert.rejects(f.run({...input,requestId:'saved-goal-request-0'}),/response lost/);
  assert.equal(f.creates.length,33);assert.equal(f.opens(),32);
});
});

coreGroup("local-models", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { CLAUDE_PLAN_MODELS, CHATGPT_PLAN_MODELS } = require("../src/shared/subscription-models.json");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalModels, codexModels, newestOfEachFamily, CLAUDE_EFFORTS } = require("../src/main/local-models");

const catalog = {
  models: [
    { slug: "gpt-6-astra", display_name: "GPT-6-Astra", visibility: "list", priority: 2, supported_reasoning_levels: [{ effort: "medium" }, { effort: "xhigh" }] },
    { slug: "gpt-6.1-sol", display_name: "GPT-6.1-Sol", visibility: "list", priority: 1, supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }] },
    { slug: "internal-review", display_name: "Review", visibility: "hide", priority: 0, supported_reasoning_levels: [] },
  ],
};

test("Codex owns model IDs, order and thinking; known display names use the shared catalog", () => {
  assert.deepEqual(codexModels(catalog), [
    { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: ["low", "high"] },
    { id: "gpt-6-astra", name: "GPT-6 Astra", efforts: ["medium", "xhigh"] },
  ]);
  assert.deepEqual(codexModels(null), []);
  assert.deepEqual(codexModels({ models: "nope" }), []);
});

test("Codex is asked once in a while; a failed read rejects and is asked again", async () => {
  let calls = 0;
  let answer = JSON.stringify(catalog);
  const run = (_bin, args, _options, done) => { calls += 1; assert.deepEqual(args, ["debug", "models"]); done(null, answer); };
  const models = new LocalModels({ resolveBinary: async () => "/bin/codex", run, now: () => 0 });
  assert.equal((await models.list("codex")).length, 2 + newestOfEachFamily(CLAUDE_PLAN_MODELS).length);
  assert.equal((await models.list("codex")).length, 2 + newestOfEachFamily(CLAUDE_PLAN_MODELS).length);
  assert.equal(calls, 1);
  const failing = new LocalModels({ resolveBinary: async () => "/bin/codex", run: (_b, _a, _o, done) => { calls += 1; done(new Error("no")); }, now: () => 0 });
  await assert.rejects(failing.list("codex"), /Could not read Codex models/);
  await assert.rejects(failing.list("codex"), /Could not read Codex models/);
  answer = "not json";
  await assert.rejects(new LocalModels({ resolveBinary: async () => "/bin/codex", run, now: () => 0 }).list("codex"), /Could not read Codex models/);
  await assert.rejects(new LocalModels({ resolveBinary: async () => null, run, now: () => 0 }).list("codex"), /Codex is not installed/);
});

test("Codex's catalog is read with Codex's own directory on PATH", async () => {
  let env = null;
  const run = (_bin, _args, options, done) => { env = options.env; done(null, JSON.stringify(catalog)); };
  await new LocalModels({ resolveBinary: async () => "/Users/a/.local/bin/codex", run, now: () => 0 }).list("codex");
  assert.equal(env.PATH.split(":")[0], "/Users/a/.local/bin");
});

test("Claude Code offers its documented family aliases, Opus first, and effort levels, without running anything", async () => {
  const models = new LocalModels({ resolveBinary: async () => { throw new Error("not called"); } });
  const listed = await models.list("claude_code");
  assert.deepEqual(listed.map((model) => model.id), ["opus", "sonnet", "fable", ...newestOfEachFamily(CHATGPT_PLAN_MODELS)]);
  assert.deepEqual(listed.slice(0, 3).map((model) => model.name), ["Claude Opus 5.5", "Claude Sonnet 5.5", "Claude Fable 5.1"]);
  assert.ok(listed.slice(0, 3).every((model) => model.efforts === CLAUDE_EFFORTS));
  assert.deepEqual(CLAUDE_EFFORTS, ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(await models.list("hermes"), []);
});

test("cross-provider choices keep protocol IDs while showing canonical readable names and provider groups", async () => {
  const models = new LocalModels({ resolveBinary: async () => "/bin/codex", run: (_bin, _args, _options, done) => done(null, JSON.stringify(catalog)) });
  const claude = (await models.list("codex")).find((model) => model.id === "claude-sonnet-5-5");
  assert.equal(claude.name, "Claude Sonnet 5.5");
  assert.equal(claude.group, "Anthropic");
  assert.equal(claude.signInAgent, "claude_code");
  const gpt = (await models.list("claude_code")).find((model) => model.id === "gpt-6.1-sol");
  assert.equal(gpt.name, "GPT-6.1 Sol");
  assert.equal(gpt.group, "OpenAI");
  assert.equal(gpt.signInAgent, "codex");
});

test("the production native status reader exposes the same login routes as the runtime", async () => {
  const { detectLocalEngines } = require("../src/main/local-runner");
  const status = await detectLocalEngines({ resolve: async (agent) => `/synthetic/${agent}`, check: async (agent) => agent === "claude_code" });
  assert.equal(status.codex.signedIn, false);
  assert.equal(status.claude_code.signedIn, true);
  assert.equal(status.codex.loginCommand, "/synthetic/codex login", "the sign-in command names the Codex this Mac found");
  assert.deepEqual(status.codex.subscriptionRoutes["claude-sonnet-5-5"], { provider: "anthropic", signInAgent: "claude_code" });
  const paid = await detectLocalEngines({ gateway: true, resolve: async (agent) => `/synthetic/${agent}`, check: async () => { throw new Error("gateway mode must not probe native login"); } });
  assert.equal(paid.codex.billing, "agentsky");
  assert.equal(paid.codex.signedIn, true);
});

function nativeHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "local-models-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { home, models: new LocalModels({ resolveBinary: async () => null, env: {}, home }) };
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test("Codex's default is its config's top-level model and level, not a profile's", async (t) => {
  const { home, models } = nativeHome(t);
  assert.deepEqual(await models.nativeDefault("codex"), { model: null, name: null, effort: null });
  write(path.join(home, ".codex/config.toml"), 'approval_policy = "never"\nmodel = "gpt-6.1-sol"\nmodel_reasoning_effort = "high"\n[profiles.deep]\nmodel = "gpt-6-astra"\nmodel_reasoning_effort = "xhigh"\n');
  assert.deepEqual(await models.nativeDefault("codex"), { model: "gpt-6.1-sol", name: "GPT-6.1 Sol", effort: "high" });
  write(path.join(home, ".codex/config.toml"), '[profiles.deep]\nmodel = "gpt-6-astra"\n');
  assert.deepEqual(await models.nativeDefault("codex"), { model: null, name: null, effort: null });
});

test("Claude Code's default is its settings, then what its newest transcript last ran", async (t) => {
  const { home, models } = nativeHome(t);
  assert.deepEqual(await models.nativeDefault("claude_code"), { model: null, name: null, effort: null });
  const answer = (model, effort) => JSON.stringify({ type: "assistant", effort, message: { model, content: [] } });
  const older = path.join(home, ".claude/projects/a/older.jsonl");
  const newer = path.join(home, ".claude/projects/b/newer.jsonl");
  write(older, `${answer("claude-sonnet-5-5", "low")}\n`);
  fs.utimesSync(older, new Date(1000), new Date(1000));
  write(newer, `${answer("claude-opus-5-5", "medium")}\n${answer("<synthetic>", null)}\n{"type":"user"}\nnot json\n`);
  assert.deepEqual(await models.nativeDefault("claude_code"), { model: "claude-opus-5-5", name: "Claude Opus 5.5", effort: "medium" });
  write(path.join(home, ".claude/settings.json"), JSON.stringify({ model: "opus[1m]", effortLevel: "HIGH" }));
  assert.deepEqual(await models.nativeDefault("claude_code"), { model: "opus[1m]", name: "Claude Opus 5.5", effort: "high" });
  write(path.join(home, ".claude/settings.json"), "not json");
  assert.equal((await models.nativeDefault("claude_code")).name, "Claude Opus 5.5");
  assert.deepEqual(await models.nativeDefault("hermes"), { model: null, name: null, effort: null });
});

test("the other maker's plan models list only the newest of each family", () => {
  assert.deepEqual(newestOfEachFamily(["claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-5", "claude-sonnet-4-6", "claude-opus-4-8"]), ["claude-opus-5-5", "claude-sonnet-5-5"]);
  assert.deepEqual(newestOfEachFamily(["gpt-6.1-sol", "gpt-6-astra", "gpt-5.6-sol", "gpt-5.6-luna"]), ["gpt-6.1-sol", "gpt-6-astra", "gpt-5.6-luna"]);
});
});

coreGroup("local-chat-permission-mode", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");

function fixture(macMode, chats) {
  const handlers = {};
  const context = {
    app: { getPath: () => "/data" },
    automationPolicy: { read: () => ({ mode: macMode }) },
    localChats: {
      listChats: () => chats,
      updateChat: (_dir, chatId, patch) => Object.assign(chats.find((entry) => entry.chatId === chatId), patch),
    },
    handle: (name, run) => { handlers[name] = run; },
  };
  vm.createContext(context);
  const from = source.indexOf("const PERMISSION_MODES =");
  vm.runInContext(source.slice(from, source.indexOf("\nasync function prepareLocalChat(", from)), context);
  const at = source.indexOf('handle("local:permission-mode"');
  vm.runInContext(source.slice(at, source.indexOf('handle("local:engine"', at)), context);
  return { read: (chatId) => vm.runInContext(`chatPermissionMode(${JSON.stringify(chatId)})`, context), run: handlers["local:permission-mode"], chats };
}

test("a chat follows this Mac until the person picks its own mode", () => {
  const { read, run, chats } = fixture("bypass", [{ chatId: "a" }, { chatId: "b" }]);
  assert.equal(read("a"), "bypass");
  assert.equal(run({}).mode, "bypass");
  assert.equal(run({ chatId: "a", mode: "manual" }).mode, "manual");
  assert.equal(read("a"), "manual");
  assert.equal(read("b"), "bypass", "another chat keeps the default");
  assert.equal(chats[0].permissionMode, "manual");
});

test("an unknown mode is refused and an old saved value falls back to this Mac", () => {
  const { read, run } = fixture("auto", [{ chatId: "a", permissionMode: "yolo" }]);
  assert.throws(() => run({ chatId: "a", mode: "yolo" }), /Unknown permission mode/);
  assert.equal(read("a"), "auto");
});

test("only the person's own start can set a chat's mode, never a host tool", () => {
  const prepare = source.slice(source.indexOf("async function prepareLocalChat("));
  assert.match(prepare, /if \(!hostOptions && PERMISSION_MODES\.includes\(permissionMode\)\)/);
});

test("a chat started through a device call keeps the CLI's limits under Bypass", () => {
  assert.match(source, /permissionMode: hostOptions \? null : chatPermissionMode\(chatId\)/);
});
});

coreGroup("threads", () => {
const test = require("node:test");
const assert = require("node:assert/strict");

const { register, summary, titleOf, menuCommands, changeOf, startFields, sendFields, forkFields, columnOf } = require("../src/main/threads");
const { ThreadList } = require("../src/main/thread-list");

test("the actual chat list follows team attention through the module owner, not its thread array", async () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  const announced = [];
  const context = {
    URLSearchParams, Set,
    macOnly: () => false,
    threads: require("../src/main/threads"),
    threadsApi: { request: async () => ({ threads: [] }) },
    api: { request: async (_method, url) => url.startsWith("/threads/joinable")
      ? { team: [{ id: "session", title: "Review", attention: "needs_you", statusLine: "Please review" }] }
      : { threads: [] } },
    lastListScope: null, localSync: null, dockChats: [], teamAttentionRead: 0, teamAttention: { scope: null, rows: [] },
    updateDock: () => {}, announceAttention: (scope, rows) => announced.push({ scope, rows }), announceShares: () => {},
  };
  context.threadList = new ThreadList({ api: { request: (...args) => context.threadsApi.request(...args) } });
  require("node:vm").createContext(context);
  require("node:vm").runInContext(source.slice(source.indexOf("async function listChats("), source.indexOf("async function openChat(")), context);
  await context.listChats({ workspace: "qa" });
  await Promise.resolve();
  assert.equal(announced.at(-1).scope, "qa");
  assert.equal(announced.at(-1).rows[0].sessionId, "session");
  assert.equal(announced.at(-1).rows[0].attention, "needs_you");
  context.macOnly = () => true;
  let asked = 0;
  context.threadsApi = { request: async (_method, url) => { if (url.startsWith("/workspaces/")) asked += 1; return { threads: [] }; } };
  await context.listChats({ workspace: "qa" });
  await Promise.resolve();
  assert.equal(asked, 0);
});

function registered({ request = () => ({}), choose = null, confirm = 0, beforeAddAgent = () => {} } = {}) {
  const handlers = {};
  const calls = [];
  const sent = [];
  const watched = [];
  const remembered = [];
  const opened = [];
  const errors = [];
  const actions = register({
    handle: (channel, handler) => { handlers[channel] = handler; },
    threadsApi: { request: async (method, path, body, options) => { calls.push({ method, path, body, ...(options ? { options } : {}) }); return request(method, path, body, options); } },
    api: { request: async (method, path, body, options) => { calls.push({ client: "v1", method, path, body, ...(options ? { options } : {}) }); return request(method, path, body, options); } },
    authorized: (work) => work(),
    sendToPage: (channel, payload) => sent.push({ channel, payload }),
    streams: { watch: (id) => watched.push(id) },
    window: () => null,
    menu: { buildFromTemplate: (template) => ({ popup: ({ callback }) => { template.find((item) => item.label === choose)?.click(); callback(); } }) },
    dialog: { showMessageBox: async () => ({ response: confirm }), showErrorBox: (title, message) => errors.push({ title, message }) },
    rememberSession: (id, sessionId) => remembered.push({ id, sessionId }),
    openOutside: (url) => opened.push(url),
    appBase: "https://app.example",
    beforeAddAgent,
    wait: async () => {},
  });
  return { handlers, calls, sent, watched, remembered, opened, errors, actions };
}

const listed = { id: "t1", title: "Playground 3", openerText: "Plan the launch\nwith care", agents: [{ id: "c1", agentType: "claude_code", llm: "claude-sonnet-5" }, { id: "c2", agentType: "codex", llm: "gpt-5" }], columnCount: 2, updatedAt: "2026-10-06T10:00:00Z", working: true, statusLine: "Which region?", attention: "needs_you", pinned: true, archived: false };

test("a listed thread carries where it is filed, what it asks of the reader and each of its agents", () => {
  assert.equal(titleOf(listed), "Plan the launch");
  assert.equal(titleOf({ title: "Launch plan", openerText: "x" }), "Launch plan");
  assert.equal(titleOf({ title: "" }), "New chat");
  const row = summary(listed);
  assert.deepEqual({ id: row.id, title: row.title, agentType: row.agentType, agentCount: row.agentCount, pinned: row.pinned, archived: row.archived, attention: row.attention, statusLine: row.statusLine }, { id: "t1", title: "Plan the launch", agentType: "claude_code", agentCount: 2, pinned: true, archived: false, attention: "needs_you", statusLine: "Which region?" });
  assert.deepEqual(row.agents.map((agent) => agent.agentType), ["claude_code", "codex"]);
  assert.equal(summary({ id: "t2", title: "x", attention: "something-else" }).attention, null);
  assert.equal(summary({ id: "t3", title: "x", attention: "needs_you", failed: true }).failed, true);
  assert.equal(summary({ id: "t4", title: "x", attention: "done", failed: true }).failed, false);
  assert.equal(summary({ id: "t5", title: "x", attention: "needs_you" }).failed, false);
});

test("a live thread's menu continues it elsewhere, compares, renames, marks unread and archives; an archived one renames and returns", () => {
  assert.deepEqual(menuCommands({}).map((command) => command?.id ?? "-"), ["open-window", "continue", "add-agent", "rename", "unread", "-", "archive"]);
  assert.equal(menuCommands({}).find((command) => command?.id === "continue").label, "Continue in…");
  assert.equal(menuCommands({ pinned: true }).some((command) => /pin/i.test(`${command?.id}`)), false);
  assert.deepEqual(menuCommands({ archived: true }).map((command) => command?.id ?? "-"), ["rename", "-", "unarchive"]);
});

test("a cloud chat whose session is known can be assigned to a teammate from its menu", () => {
  assert.deepEqual(menuCommands({ assignable: true }).map((command) => command?.id ?? "-"), ["open-window", "continue", "add-agent", "rename", "assign", "unread", "-", "archive"]);
  assert.equal(menuCommands({ assignable: true }).some((command) => ["fork", "continue-mac", "pin"].includes(command?.id)), false);
  assert.equal(menuCommands({ assignable: true }).find((command) => command?.id === "assign").label, "Assign to…");
  assert.equal(menuCommands({ archived: true, assignable: true }).some((command) => command?.id === "assign"), false);
});

test("a change names only valid fields, and a comparison's extra agents and one-agent sends pass through cleaned", () => {
  assert.deepEqual(changeOf({ id: "t1", title: "  New name  ", pinned: true, seen: false, extra: 1 }), { title: "New name", pinned: true, seen: false });
  assert.equal(changeOf({ id: "t1", title: "   ", pinned: "yes" }), null);
  assert.deepEqual(startFields({ compare: [{ agentType: "codex", llm: "gpt-5", name: "Codex" }, { llm: "x" }, null] }), { compare: [{ agentType: "codex", llm: "gpt-5" }] });
  assert.deepEqual(startFields({}), {});
  assert.deepEqual(sendFields({ columnIds: ["c2", "", 3] }), { columnIds: ["c2"] });
  assert.deepEqual(sendFields({ columnIds: [] }), {});
});

test("organizing a thread patches it; archiving takes it off the list and renaming shows at once", async () => {
  const { handlers, calls, sent } = registered();
  await handlers["threads:update"]({ id: "t1", pinned: true });
  await handlers["threads:update"]({ id: "t1", archived: true });
  await handlers["threads:update"]({ id: "t1", title: "Launch" });
  assert.deepEqual(calls.map((call) => [call.method, call.path, call.body]), [
    ["PATCH", "/threads/t1", { pinned: true }],
    ["PATCH", "/threads/t1", { archived: true }],
    ["PATCH", "/threads/t1", { title: "Launch" }],
  ]);
  assert.deepEqual(sent.map((entry) => entry.payload), [{ removed: "t1" }, { renamed: "t1", title: "Launch" }]);
  await assert.rejects(handlers["threads:update"]({ id: "t1" }), /Nothing to change/);
});

test("the menu answers with the chosen command, and never offers to delete a chat", async () => {
  assert.equal(await registered({ choose: "Archive" }).handlers["threads:menu"]({ id: "t1", title: "Launch" }), "archive");
  assert.equal(await registered().handlers["threads:menu"]({ id: "t1", title: "Launch" }), null);
  for (const options of [{}, { pinned: true }, { archived: true }]) {
    assert.equal(menuCommands(options).some((command) => /delete/i.test(`${command?.id} ${command?.label}`)), false);
  }
});

test("the archive across every workspace and history search are read through the public API", async () => {
  const { handlers, calls } = registered({ request: (_method, path) => (path.startsWith("/threads?") ? { threads: [{ ...listed, archived: true }, { id: "t9", deleting: true }] } : { results: [], nextCursor: null }) });
  const rows = await handlers["threads:archived"]({});
  assert.deepEqual(rows.map((row) => [row.id, row.archived]), [["t1", true]]);
  await handlers["threads:search"]({ q: "tide pool", filter: "archived", cursor: "abc" });
  await handlers["threads:search"]({ q: "tide pool", filter: "all" });
  await handlers["threads:search"]({ q: "tide pool", filter: "anything" });
  assert.deepEqual(calls.map((call) => call.path), ["/threads?archived=true&scope=all_workspaces", "/threads/search?q=tide+pool&threads=archived&cursor=abc", "/threads/search?q=tide+pool&threads=all", "/threads/search?q=tide+pool&threads=active"]);
});

test("everything search and its reader are read through the consumer API", async () => {
  const { handlers, calls } = registered({ request: () => ({ hits: [], nextCursor: null, hasMore: false, partial: false, sources: [] }) });
  await handlers["threads:context-search"]({ q: "tide pool", limit: 500, cursor: "next" });
  await handlers["threads:context-read"]({ ref: { kind: "trace_message", traceId: "t1", seq: 4 }, offset: 20000 });
  await handlers["threads:context-read"]({ ref: { kind: "memory", index: 0, version: null }, offset: -3 });
  assert.deepEqual(calls.map((call) => [call.client, call.method, call.path]), [
    ["v1", "GET", "/consumer/context/search?q=tide+pool&limit=100&cursor=next"],
    ["v1", "GET", `/consumer/context/read?${new URLSearchParams({ ref: JSON.stringify({ kind: "trace_message", traceId: "t1", seq: 4 }), offset: "20000" })}`],
    ["v1", "GET", `/consumer/context/read?${new URLSearchParams({ ref: JSON.stringify({ kind: "memory", index: 0, version: null }), offset: "0" })}`],
  ]);
});

test("a comparison's agents are all watched, and the one being shown is remembered for the list", async () => {
  const thread = { id: "t1", columns: [{ id: "c1", sessionId: "s1", name: "Claude Code", agentType: "claude_code", llm: "claude-sonnet-5", status: "idle" }, { id: "c2", sessionId: "s2", name: "Codex", agentType: "codex", llm: "gpt-5", status: "running" }] };
  const { handlers, watched, remembered, actions } = registered({ request: () => thread });
  const read = await handlers["threads:columns"]({ id: "t1" });
  assert.deepEqual(read.columns.map((column) => column.sessionId), ["s1", "s2"]);
  assert.equal(read.columnId, "c1");
  assert.deepEqual(watched, ["s1", "s2"]);
  assert.equal(actions.rowFields(listed).columnId, undefined);
  await handlers["threads:show-column"]({ id: "t1", columnId: "c2" });
  assert.deepEqual(remembered, [{ id: "t1", sessionId: "s2" }]);
  const row = actions.rowFields(listed);
  assert.deepEqual([row.columnId, row.agentType, row.llm, row.columns.length], ["c2", "codex", "gpt-5", 2]);
  assert.throws(() => handlers["threads:show-column"]({ id: "t1", columnId: "nope" }), /no such agent/);
  actions.signedOut();
  assert.equal(actions.rowFields(listed).columns, undefined);
});

test("a fork that is still being set up is asked for again under the same request id", async () => {
  let asked = 0;
  const { handlers, calls } = registered({ request: () => { asked += 1; if (asked < 3) throw Object.assign(new Error("still being set up"), { code: "fork_pending" }); return { playgroundId: "t2" }; } });
  assert.deepEqual(await handlers["threads:fork"]({ id: "t1", columnId: "c2" }), { id: "t2" });
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((call) => call.body.requestId)).size, 1);
  assert.equal(calls[0].body.columnId, "c2");
  const refused = registered({ request: () => { throw Object.assign(new Error("Wait for the reply to finish before forking."), { code: "session_running" }); } });
  await assert.rejects(refused.handlers["threads:fork"]({ id: "t1" }), /Wait for the reply/);
  assert.equal(refused.calls.length, 1);
});

test("thread lists read the selected workspace", async () => {
  const { handlers, calls, opened } = registered();
  await handlers["threads:workspaces"]({});
  await handlers["threads:team"]({ workspace: "acme team" });
  await handlers["threads:team"]({});
  assert.deepEqual(calls.map((call) => call.path), ["/consumer/workspaces", "/threads/joinable?workspace=acme+team", "/threads/joinable"]);
});

test("a new chat names its team workspace only as a slug, and a fork its other agent and message", () => {
  assert.deepEqual(startFields({ workspace: "acme-team" }), { workspace: "acme-team" });
  assert.deepEqual(startFields({ workspace: "acme team/../x" }), {});
  assert.deepEqual(startFields({ workspace: "acme", compare: [{ agentType: "codex" }] }), { workspace: "acme", compare: [{ agentType: "codex" }] });
  assert.deepEqual(forkFields({}), {});
  assert.deepEqual(forkFields({ target: { agentType: "codex", llm: "gpt-5", other: 1 }, messageId: "msg_1" }), { target: { agentType: "codex", llm: "gpt-5" }, messageId: "msg_1" });
  assert.deepEqual(forkFields({ target: { llm: "gpt-5" }, messageId: 4 }), {});
});

test("an agent a comparison hides is only its letter, and a team thread's sessions are read under their workspace", async () => {
  assert.deepEqual(columnOf({ id: "c1", sessionId: "s1", name: "Agent A", agentType: "MASKED", llm: "", blind: true, status: "running" }), { id: "c1", sessionId: "s1", name: "Agent A", agentType: "Agent A", llm: "", reasoningEffort: null, status: "running", blind: true, label: null, universe: null });
  const thread = { id: "t1", comparison: { pending: true, hidden: true }, columns: [{ id: "c1", sessionId: "s1", name: "Agent A", agentType: "MASKED", llm: "", blind: true, universe: "acme" }, { id: "c2", sessionId: "s2", name: "Agent B", agentType: "MASKED", llm: "", blind: true, universe: null }] };
  const { handlers, actions, watched } = registered({ request: () => thread });
  const read = await handlers["threads:columns"]({ id: "t1" });
  assert.deepEqual(read.columns.map((column) => [column.agentType, column.llm, column.blind]), [["Agent A", "", true], ["Agent B", "", true]]);
  assert.deepEqual(read.comparison, { pending: true, hidden: true });
  assert.deepEqual(watched, ["s1", "s2"]);
  assert.equal(actions.universeOf("/sessions/s1/events?limit=500"), "acme");
  assert.equal(actions.universeOf("/sessions/s1"), "acme");
  assert.equal(actions.universeOf("/sessions/s2/stream"), "", "a known session of the default workspace stays there");
  assert.equal(actions.universeOf("/billing"), undefined);
  assert.equal(actions.universeOf("/sessions/s_unknown"), undefined);
  actions.started({ columns: [{ columnId: "c9", sessionId: "s9" }] }, { workspace: "acme" });
  assert.equal(actions.universeOf("/sessions/s9/stream"), "acme");
  actions.signedOut();
  assert.equal(actions.universeOf("/sessions/s1"), undefined);
});

test("the workspace the app works in is kept for every request, and only a slug is taken", async () => {
  const { handlers, actions } = registered({ request: () => ({}) });
  assert.equal(actions.selectedWorkspace(), "");
  await handlers["threads:select-workspace"]({ slug: "data-business" });
  assert.equal(actions.selectedWorkspace(), "data-business");
  await handlers["threads:select-workspace"]({ slug: "../not a slug" });
  assert.equal(actions.selectedWorkspace(), "");
  await handlers["threads:select-workspace"]({ slug: "" });
  assert.equal(actions.selectedWorkspace(), "");
});

test("a teammate's thread opens as a chat of the person's own, and one shared to read opens read-only", async () => {
  const member = registered({ request: () => ({ readOnly: false, playgroundId: "t7", columnId: "c7", sessionId: "s7", universe: "acme" }) });
  assert.deepEqual(await member.handlers["threads:open-team"]({ sessionId: "s7" }), { id: "t7", readOnly: false, columnId: "c7", sessionId: "s7" });
  assert.deepEqual(member.calls[0], { client: "v1", method: "POST", path: "/threads/joinable", body: { sessionId: "s7" } });
  assert.equal(member.actions.universeOf("/sessions/s7/events"), "acme");
  const reader = registered({ request: () => ({ readOnly: true, sessionId: "s8", title: "Launch", agentType: "codex", owner: "Ada", workspace: "Acme", universe: "acme" }) });
  const opened = await reader.handlers["threads:open-team"]({ sessionId: "s8" });
  assert.deepEqual([opened.id, opened.readOnly, opened.sessionId, opened.owner], ["shared:s8", true, "s8", "Ada"]);
  assert.deepEqual(reader.watched, ["s8"]);
});

test("retrying a fork after the wait expires continues the same child rather than creating another", async () => {
  let pending = true;
  const made = registered({ request: () => {
    if (pending) throw Object.assign(new Error("still restoring"), { code: "fork_pending" });
    return { playgroundId: "child" };
  } });
  await assert.rejects(made.handlers["threads:fork"]({ id: "t1" }), /still restoring/);
  const requestId = made.calls[0].body.requestId;
  pending = false;
  assert.deepEqual(await made.handlers["threads:fork"]({ id: "t1" }), { id: "child" });
  assert.ok(made.calls.every((call) => call.body.requestId === requestId));
  await made.handlers["threads:fork"]({ id: "t1" });
  assert.notEqual(made.calls.at(-1).body.requestId, requestId);
});

test("a browser screenshot reaches the page as a data URL, read with the token only from the platform", async () => {
  const { screenshotData } = require("../src/main/threads");
  const seen = [];
  const api = {
    apiBase: "https://api.example.test/v1",
    headers: () => ({ authorization: "Bearer t" }),
    fetch: async (url, init) => {
      seen.push([url, Boolean(init?.headers?.authorization)]);
      return { ok: true, headers: new Map([["content-type", "image/png"]]), arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer };
    },
  };
  assert.equal(await screenshotData(api, "data:image/png;base64,AAA="), "data:image/png;base64,AAA=");
  assert.equal(await screenshotData(api, "/v1/shots/1.png"), "data:image/png;base64,AQID");
  assert.equal(await screenshotData(api, "https://cdn.example.test/shot.png"), "data:image/png;base64,AQID");
  assert.deepEqual(seen, [["https://api.example.test/v1/shots/1.png", true], ["https://cdn.example.test/shot.png", false]]);
  assert.equal(await screenshotData(api, "javascript:alert(1)"), null);
  assert.equal(await screenshotData(api, null), null);
});

test("a session's helpers are read through the public API, and each helper's history is then read under the parent's workspace", async () => {
  const thread = { id: "t1", columns: [{ id: "c1", sessionId: "s1", name: "Claude Code", agentType: "claude_code", llm: "", universe: "acme" }] };
  const answer = { helpers: [{ id: "h1", title: "Review", agentType: "codex", state: "working", statusLine: null, costCents: 12 }], totalCostCents: 30 };
  const { handlers, actions, calls } = registered({ request: (method, path) => (path.endsWith("/helpers") ? answer : thread) });
  await handlers["threads:columns"]({ id: "t1" });
  assert.deepEqual(await handlers["threads:helpers"]({ sessionId: "s1" }), answer);
  assert.deepEqual(calls.at(-1), { client: "v1", method: "GET", path: "/sessions/s1/helpers", body: undefined });
  assert.equal(actions.universeOf("/sessions/h1"), "acme");
  assert.equal(actions.universeOf("/sessions/h1/events?limit=500"), "acme");
  assert.deepEqual(await handlers["threads:helpers"]({ sessionId: "s_unknown" }), answer);
  assert.equal(actions.universeOf("/sessions/h1"), "acme", "a parent of no known workspace leaves the helper's as it was");
});

 test("context search forwards the Library folder scope without changing the query grammar", async () => {
  const { handlers, calls } = registered({ request: () => ({ hits: [] }) });
  await handlers["threads:context-search"]({ q: '/Quartz/i', scope: 'memory/', limit: 20 });
  assert.equal(calls[0].path, `/consumer/context/search?${new URLSearchParams({ q: '/Quartz/i', limit: '20', scope: 'memory/' })}`);
});


test("comparison is refused before a new column is requested when this chat still lends its Mac", async () => {
  const { handlers, calls } = registered({ request: () => ({ id: "chat1", columns: [] }), beforeAddAgent: () => { throw new Error("Stop this chat's Mac reach before comparing."); } });
  await assert.rejects(handlers["threads:add-agent"]({ id: "chat1", agentType: "codex" }), /Stop this chat/);
  assert.deepEqual(calls, [{ client: "v1", method: "GET", path: "/threads/chat1", body: undefined }]);
});

test("workspace selection stays with the requesting window when another window becomes focused", () => {
  const handlers = new Map();
  let currentWindow = 1;
  const actions = register({ handle: (name, fn) => handlers.set(name, fn), window: () => ({ webContents: { id: currentWindow } }) });
  handlers.get("threads:select-workspace")({ slug: "team-a" });
  currentWindow = 2;
  assert.equal(actions.selectedWorkspace(), "");
  handlers.get("threads:select-workspace")({ slug: "team-b" });
  assert.equal(actions.selectedWorkspace(), "team-b");
  currentWindow = 1;
  assert.equal(actions.selectedWorkspace(), "team-a");
  actions.signedOut();
  assert.equal(actions.selectedWorkspace(), "");
});

test("comparison columns and their session targets stay independent across windows", async () => {
  const handlers = new Map();
  let currentWindow = 1;
  const thread = { id: "thread", columns: [{ id: "c1", sessionId: "s1", agentType: "codex" }, { id: "c2", sessionId: "s2", agentType: "claude_code" }] };
  const actions = register({ handle: (name, fn) => handlers.set(name, fn), window: () => ({ webContents: { id: currentWindow } }), authorized: (work) => work(), api: { request: async () => thread }, threadsApi: {}, streams: { watch: async () => {} }, rememberSession: () => {} });
  await handlers.get("threads:columns")({ id: "thread" });
  handlers.get("threads:show-column")({ id: "thread", columnId: "c2" });
  assert.equal(actions.selectedSession("thread"), "s2");
  currentWindow = 2;
  assert.equal(actions.shownColumn("thread"), null);
  assert.equal(actions.selectedSession("thread"), "s1");
  handlers.get("threads:show-column")({ id: "thread", columnId: "c1" });
  currentWindow = 1;
  assert.equal(actions.shownColumn("thread"), "c2");
  assert.equal(actions.selectedSession("thread"), "s2");
});


test("a saved Task source reads under the workspace its Task response came from", async () => {
  const thread = { id: "t1", columns: [{ id: "c1", sessionId: "parent", agentType: "codex", universe: "original" }] };
  const answer = { helpers: [], totalCostCents: 0, traces: [{ session_id: "mirror" }] };
  const { handlers, calls } = registered({ request: (_method, path) => path.endsWith("/helpers") ? answer : thread });
  await handlers["threads:columns"]({ id: "t1" });
  await handlers["threads:helpers"]({ sessionId: "parent" });
  await handlers["threads:context-read"]({ ref: { kind: "trace_message", traceId: "ltr_owned", seq: 0 }, sessionId: "mirror" });
  assert.deepEqual(calls.at(-1).options, { workspace: "original" });
  assert.equal(calls.at(-1).body, undefined);
});

test("teammates' threads become attention rows that name their session, and only a wait on this person counts", () => {
  const { teamAttentionRows } = require("../src/main/threads");
  const rows = teamAttentionRows([
    { id: "s1", title: "Deploy", attention: "needs_you", statusLine: "Wants to run npm test" },
    { id: "s2", title: "", attention: "done", working: true },
    { id: "", title: "ghost" },
    null,
  ]);
  assert.deepEqual(rows, [
    { id: "team:s1", sessionId: "s1", title: "Deploy", attention: "needs_you", working: false, statusLine: "Wants to run npm test" },
    { id: "team:s2", sessionId: "s2", title: "New chat", attention: null, working: false, statusLine: null },
  ]);
  assert.deepEqual(teamAttentionRows(undefined), []);
});

test("a teammate's thread that starts waiting on this person is announced once beside their own chats, and its finishing is not", () => {
  const { teamAttentionRows } = require("../src/main/threads");
  const { AttentionWatch } = require("../src/main/attention");
  const watch = new AttentionWatch();
  const own = [{ id: "c1", title: "Mine", attention: "idle", working: false }];
  const team = (attention) => teamAttentionRows([{ id: "s1", title: "Deploy", attention, statusLine: "Can you approve?" }]);
  assert.deepEqual(watch.observe("acme", own), []);
  assert.deepEqual(watch.observe("acme", [...own, ...team("working")]), []);
  assert.deepEqual(watch.observe("acme", [...own, ...team("needs_you")]), [{ kind: "needs_you", id: "team:s1", title: "Deploy", body: "Can you approve?" }]);
  assert.deepEqual(watch.observe("acme", [...own, ...team("needs_you")]), []);
  assert.deepEqual(watch.observe("acme", [...own, ...team("done")]), []);
});

test("a routine's run, a chat synced from a Mac and a failure nobody watched wait under Needs you without a notice", () => {
  const { AttentionWatch } = require("../src/main/attention");
  const watch = new AttentionWatch();
  const rows = (attention, extra = {}) => [
    { id: "routine", title: "Daily follow-up", attention, routineId: "r1", ...extra },
    { id: "synced", title: "Synced", attention, mac: "Studio", ...extra },
    { id: "quiet", title: "Quiet", attention, ...extra },
  ];
  assert.deepEqual(watch.observe("me", rows("idle")), []);
  assert.deepEqual(watch.observe("me", rows("needs_you", { failed: true, statusLine: "Model not supported" })), []);
  assert.deepEqual(watch.observe("me", rows("idle")), []);
  assert.deepEqual(watch.observe("me", rows("needs_you", { statusLine: "Which name?" })), [{ kind: "needs_you", id: "quiet", title: "Quiet", body: "Which name?" }]);
  const watched = new AttentionWatch();
  watched.observe("me", [{ id: "run", title: "Run", attention: "working", working: true }]);
  assert.deepEqual(watched.observe("me", [{ id: "run", title: "Run", attention: "needs_you", failed: true, statusLine: "Stopped" }]), [{ kind: "needs_you", id: "run", title: "Run", body: "Stopped", failed: true }]);
});


test("Needs you uses the existing caller-scoped reader and keeps the original asking column", async () => {
  const f = registered({ request: (_method, path) => path === "/threads/joinable" ? { playgroundId: "thread", columnId: "asked-column", sessionId: "helper", readOnly: false } : {} });
  await f.handlers["threads:team"]({ workspace: "acme", filter: "needs_you", cursor: "root:20" });
  assert.equal(f.calls[0].method, "GET");
  assert.equal(f.calls[0].path, "/threads/joinable?workspace=acme&threads=needs_you&cursor=root%3A20");
  await f.handlers["threads:open-team"]({ sessionId: "helper" });
  assert.deepEqual(f.remembered.at(-1), { id: "thread", sessionId: "helper" });
  assert.equal(f.actions.shownColumn("thread"), "asked-column");
});

test("every thread command draws a real icon and has Chinese words, live and archived", async () => {
  const { WEB_ICONS } = await import("../ui/src/web-icons.mjs");
  const zh = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "ui", "src", "web-messages-zh.json"), "utf8"));
  const commands = [...menuCommands({ assignable: true }), ...menuCommands({ archived: true })].filter(Boolean);
  for (const command of commands) {
    assert.ok(WEB_ICONS[command.glyph], `${command.id} names an icon the app does not ship: ${command.glyph}`);
    assert.ok(zh[command.label], `${command.label} has no Chinese`);
  }
});

test("an agent is added to and removed from a chat through the public API's agents of a thread", async () => {
  const thread = { id: "t1", columns: [{ id: "c1", sessionId: "s1", agentType: "codex" }, { id: "c2", sessionId: "s2", agentType: "claude_code" }] };
  const { handlers, calls } = registered({ request: () => thread, confirm: 0 });
  await handlers["threads:add-agent"]({ id: "t1", agentType: "claude_code", llm: "claude-sonnet-5" });
  await handlers["threads:remove-agent"]({ id: "t1", columnId: "c2", name: "Claude Code" });
  const writes = calls.filter((call) => call.method !== "GET").map((call) => [call.client, call.method, call.path]);
  assert.deepEqual(writes, [["v1", "POST", "/threads/t1/agents"], ["v1", "DELETE", "/threads/t1/agents/c2"]]);
});
});

coreGroup("thread-list", () => {
const test = require("node:test");
const assert = require("node:assert/strict");

const { PAGE_THREADS, ThreadList } = require("../src/main/thread-list");

const at = (minutesAgo) => new Date(Date.UTC(2026, 10, 5, 12) - minutesAgo * 60_000).toISOString();
const thread = (id, minutesAgo, extra = {}) => ({ id, updatedAt: at(minutesAgo), working: false, pinned: false, ...extra });
const newest = Array.from({ length: PAGE_THREADS }, (_, index) => thread(`new-${index}`, index));

function reader({ page = newest, more = true, whole = [...newest, thread("old", 5000)] } = {}) {
  const paths = [];
  const answers = { page: { threads: page, more, ...(more ? { pageEnd: newest.at(-1).updatedAt } : {}) }, whole: { threads: whole } };
  const workspaces = [];
  const api = { request: async (_method, path, _body, options) => {
    paths.push(path);
    workspaces.push(options?.workspace);
    if (answers.fail && !path.includes("limit=")) throw new Error("unavailable");
    if (answers.hold && !path.includes("limit=")) await answers.hold;
    return path.includes("limit=") ? answers.page : answers.whole;
  } };
  return { paths, workspaces, answers, api };
}

test("a list that fits on the page never asks for the whole list", async () => {
  const { paths, workspaces, api } = reader({ page: [thread("only", 1)], more: false });
  const list = new ThreadList({ api });
  assert.deepEqual((await list.read({ workspace: "team" })).map((row) => row.id), ["only"]);
  assert.deepEqual(paths, [`/threads?view=rail&limit=${PAGE_THREADS}`]);
  assert.deepEqual(workspaces, ["team"]);
  await list.read({});
  assert.deepEqual(paths.at(-1), `/threads?view=rail&scope=all_workspaces&limit=${PAGE_THREADS}`);
  assert.equal(workspaces.at(-1), null);
});

test("the threads past the page come from the whole list, newest first, and only every few minutes", async () => {
  let now = 0;
  let wholeReads = 0;
  const { paths, api } = reader();
  const list = new ThreadList({ api, now: () => now, onWhole: () => { wholeReads += 1; } });
  const first = await list.read({ workspace: "" });
  assert.equal(first.length, PAGE_THREADS + 1);
  assert.equal(first.at(-1).id, "old");
  assert.equal(paths[1], "/threads?view=rail");
  assert.equal(wholeReads, 1);

  now += 31_000;
  await list.read({ workspace: "" });
  assert.equal(wholeReads, 2, "the first whole list may be a kept answer, so it stands only briefly");

  for (let refresh = 0; refresh < 19; refresh += 1) {
    now += 30_000;
    await list.read({ workspace: "" });
  }
  assert.equal(wholeReads, 2);
  now += 31_000;
  await list.read({ workspace: "" });
  assert.equal(wholeReads, 3);
});

test("the page is answered without waiting for a slow whole list", async () => {
  const { answers, api } = reader();
  let release;
  answers.hold = new Promise((resolve) => { release = resolve; });
  const list = new ThreadList({ api });
  assert.equal((await list.read({ workspace: "" })).length, PAGE_THREADS);
  release();
});

test("a selected thread the page left out waits for the whole list, so the selection survives", async () => {
  const { answers, api } = reader();
  let release;
  answers.hold = new Promise((resolve) => { release = resolve; });
  const list = new ThreadList({ api });
  const reading = list.read({ workspace: "", includes: "old" });
  await new Promise((resolve) => setImmediate(resolve));
  release();
  assert.ok((await reading).some((row) => row.id === "old"));
});

test("a thread the whole list cannot find does not hold later reads", async () => {
  const { api } = reader();
  const list = new ThreadList({ api });
  await list.read({ workspace: "", includes: "local-chat" });
  assert.equal((await list.read({ workspace: "", includes: "local-chat" })).length, PAGE_THREADS + 1);
});

test("the page's rows win, and it can carry an older thread with something going on", async () => {
  const { api } = reader({
    page: [...newest, thread("old", 5000, { working: true, attention: "needs_you" })],
    whole: [...newest, thread("old", 5000, { attention: "idle" }), thread("older", 6000)],
  });
  const rows = await new ThreadList({ api }).read({ workspace: "" });
  assert.deepEqual(rows.slice(-2).map((row) => [row.id, row.attention]), [["old", "needs_you"], ["older", undefined]]);
});

test("a thread the page stopped carrying reads as settled, not as what the whole list last saw", async () => {
  const { api } = reader({ whole: [...newest, thread("old", 5000, { working: true, attention: "needs_you", pinned: true })] });
  const [row] = (await new ThreadList({ api }).read({ workspace: "" })).slice(-1);
  assert.equal(row.working, false);
  assert.equal(row.attention, undefined);
  assert.equal(row.pinned, false);
});

test("a thread recent enough for the page that the page omits is gone, whatever the whole list remembers", async () => {
  const { api } = reader({ whole: [...newest, thread("archived-elsewhere", 5)] });
  const rows = await new ThreadList({ api }).read({ workspace: "" });
  assert.ok(!rows.some((row) => row.id === "archived-elsewhere"));
});

test("the server says where the page ends, whatever it filtered out of it or added to it", async () => {
  const { api } = reader({
    page: [thread("pinned", 9000, { pinned: true }), ...newest.slice(0, 50), thread("active", 7000, { working: true })],
    whole: [...newest.slice(0, 50), thread("just-past-the-page", PAGE_THREADS + 1)],
  });
  const rows = await new ThreadList({ api }).read({ workspace: "" });
  assert.ok(rows.some((row) => row.id === "just-past-the-page"));
});

test("a thread put away on this Mac does not come back from the whole list", async () => {
  const { api } = reader();
  const list = new ThreadList({ api });
  await list.read({ workspace: "" });
  list.forget("old");
  assert.ok(!(await list.read({ workspace: "" })).some((row) => row.id === "old"));
});

test("a whole list that fails leaves the page standing and is asked for again", async () => {
  const { answers, paths, api } = reader();
  answers.fail = true;
  const list = new ThreadList({ api });
  assert.equal((await list.read({ workspace: "" })).length, PAGE_THREADS);
  await new Promise((resolve) => setImmediate(resolve));
  answers.fail = false;
  assert.equal((await list.read({ workspace: "" })).length, PAGE_THREADS + 1);
  assert.equal(paths.filter((path) => !path.includes("limit=")).length, 2);
});

test("each workspace keeps its own list, and signing out forgets them", async () => {
  const { paths, workspaces, api } = reader();
  const list = new ThreadList({ api });
  await list.read({ workspace: "one" });
  await list.read({ workspace: "two" });
  const whole = () => paths.map((path, index) => [path, workspaces[index]]).filter(([path]) => !path.includes("limit="));
  assert.deepEqual(whole(), [["/threads?view=rail", "one"], ["/threads?view=rail", "two"]]);
  list.reset();
  await list.read({ workspace: "one" });
  assert.equal(whole().filter(([, workspace]) => workspace === "one").length, 2);
});

test("a /v1 row reads as the rail's: each agent's id is its column, and a failed status is failed", () => {
  const { listedThread } = require("../src/main/thread-list");
  const row = listedThread({ id: "t1", status: "failed", agents: [{ columnId: "col-1", agentType: "codex", llm: "gpt", blind: true }] });
  assert.equal(row.failed, true);
  assert.deepEqual(row.agents, [{ id: "col-1", agentType: "codex", llm: "gpt", blind: true }]);
  assert.equal(listedThread({ id: "t2", status: "needs_you" }).failed, false);
});
});

coreGroup("turn-run", () => {
const { localThreadsApi } = require("./fixtures/local-threads-api");

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { captureTurnRun, gitState, repositoryName, redactHome, redactRun, recordedRuns, runForMessage } = require("../src/main/turn-run");
const { LocalSync } = require("../src/main/local-sync");

const temp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });

test("a git folder records its repository, branch, short commit and whether it has uncommitted changes", async () => {
  const dir = temp("turn-run-git-");
  git(dir, "init", "-q", "-b", "feature/run-line");
  git(dir, "remote", "add", "origin", "https://someone:ghp_secret@github.com/SkillBoss-AI/guild.git");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "first");
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  assert.deepEqual(await gitState(dir), { repo: "SkillBoss-AI/guild", branch: "feature/run-line", commit, dirty: false });
  fs.writeFileSync(path.join(dir, "a.txt"), "two\n");
  const nested = path.join(dir, "src");
  fs.mkdirSync(nested);
  assert.equal((await gitState(nested)).dirty, true);
  fs.rmSync(dir, { recursive: true });
});

test("a repository without a remote is named after its folder, and a detached head has no branch", async () => {
  const dir = temp("turn-run-local-");
  git(dir, "init", "-q");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "first");
  git(dir, "checkout", "-q", "--detach");
  const state = await gitState(dir);
  assert.equal(state.repo, path.basename(dir));
  assert.equal(state.branch, undefined);
  assert.match(state.commit, /^[0-9a-f]{7,}$/);
  fs.rmSync(dir, { recursive: true });
});

test("a folder outside git, or one no longer on the Mac, records no git state and never runs git", async () => {
  const dir = temp("turn-run-plain-");
  let ran = 0;
  const counting = async () => { ran += 1; return ""; };
  assert.deepEqual(await gitState(dir, counting), {});
  assert.deepEqual(await gitState(path.join(dir, "gone"), counting), {});
  assert.equal(ran, 0);
  const run = await captureTurnRun({ machine: "Studio", agent: "codex", folder: path.join(dir, "gone"), run: counting });
  assert.deepEqual(run, { origin: { surface: "mac" }, runner: { kind: "mac", machine: "Studio" }, environment: { agent: "codex", folder: path.join(dir, "gone") } });
  fs.rmSync(dir, { recursive: true });
});

test("remote URLs give the repository name without credentials", () => {
  assert.equal(repositoryName("git@github.com:SkillBoss-AI/guild.git"), "SkillBoss-AI/guild");
  assert.equal(repositoryName("ssh://git@github.com/SkillBoss-AI/guild"), "SkillBoss-AI/guild");
  assert.equal(repositoryName("https://x-access-token:abc@github.com/o/r.git"), "o/r");
  assert.equal(repositoryName(""), null);
});

test("a turn's record has its origin, this Mac, the agent and its version, the engine picks, the folder and reach", async () => {
  const dir = temp("turn-run-full-");
  const asked = [];
  const run = async (file, args) => { asked.push([file, ...args].join(" ")); return file === "/bin/claude-test" ? "2.1.7 (Claude Code)" : null; };
  const record = await captureTurnRun({ origin: { surface: "phone", actorId: "usr_1" }, machine: "Alice's Mac", agent: "claude_code", bin: Promise.resolve("/bin/claude-test"), model: "opus", effort: "high", folder: dir, reach: ["Browser", "Screen"], run });
  assert.deepEqual(record, {
    origin: { surface: "phone", actorId: "usr_1" },
    runner: { kind: "mac", machine: "Alice's Mac" },
    environment: { agent: "claude_code", agentVersion: "2.1.7", model: "opus", effort: "high", folder: dir, reach: ["Browser", "Screen"] },
  });
  await captureTurnRun({ machine: "m", agent: "claude_code", bin: "/bin/claude-test", folder: dir, run });
  assert.equal(asked.filter((line) => line.endsWith("--version")).length, 1, "the version is asked once per binary");
  fs.rmSync(dir, { recursive: true });
});

test("a slow git leaves the git state out instead of holding up the turn", async () => {
  const dir = temp("turn-run-slow-");
  fs.mkdirSync(path.join(dir, ".git"));
  const started = Date.now();
  const record = await captureTurnRun({ machine: "m", agent: "codex", folder: dir, run: () => new Promise(() => {}), budgetMs: 50 });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(record.environment, { agent: "codex", folder: dir });
  fs.rmSync(dir, { recursive: true });
});

test("the folder leaves this Mac with the home folder as ~, by the platform's rule", () => {
  assert.equal(redactHome("/Users/alice/guild"), "~/guild");
  assert.equal(redactHome("/Users/alice"), "~");
  assert.equal(redactHome("/opt/work"), "/opt/work");
  const run = { origin: { surface: "mac" }, environment: { folder: "/Users/alice/guild", branch: "main" } };
  assert.deepEqual(redactRun(run), { origin: { surface: "mac" }, environment: { folder: "~/guild", branch: "main" } });
  assert.equal(run.environment.folder, "/Users/alice/guild", "the local record is unchanged");
});

test("each message in the CLI transcript takes the run recorded for the same message in the app", () => {
  const runs = recordedRuns([
    { event: { type: "user.message", content: [{ type: "text", text: "fix it" }], run: { origin: { surface: "mac" }, n: 1 } } },
    { event: { type: "agent.message", text: "done" } },
    { event: { type: "user.message", content: [{ type: "text", text: "fix it" }], run: { origin: { surface: "phone" }, n: 2 } } },
    { event: { type: "user.message", content: [{ type: "text", text: "older, no run" }] } },
  ]);
  assert.equal(runs.length, 2);
  const messages = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "fix it" }] },
    { id: "a1", role: "agent", parts: [] },
    { id: "u2", role: "user", parts: [{ type: "text", text: "fix  it\n" }] },
    { id: "u3", role: "user", parts: [{ type: "text", text: "typed in a terminal" }] },
  ];
  assert.equal(runForMessage(messages[0], messages, runs).n, 1);
  assert.equal(runForMessage(messages[2], messages, runs).n, 2);
  assert.equal(runForMessage(messages[3], messages, runs), null);
  assert.equal(runForMessage(messages[1], messages, runs), null);
});

test("long prompts sharing a prefix keep distinct run provenance", () => {
  const prefix = "Shared task context ".repeat(20);
  const terminal = { id: "terminal", role: "user", parts: [{ type: "text", text: `${prefix}inspect only` }] };
  const app = { id: "app", role: "user", parts: [{ type: "text", text: `${prefix}apply the fix` }] };
  const run = { origin: { surface: "mac", actorId: "usr_app" }, environment: { commit: "abc1234" } };
  const messages = [terminal, app];
  const runs = [{ text: app.parts[0].text, run }];
  assert.equal(runForMessage(terminal, messages, runs), null);
  assert.deepEqual(runForMessage(app, messages, runs), run);
});

test("an identical prompt also sent outside the app has no invented run attribution", () => {
  const messages = ["terminal", "app"].map((id) => ({ id, role: "user", parts: [{ type: "text", text: "continue" }] }));
  const runs = [{ text: "continue", run: { origin: { surface: "mac", actorId: "usr_app" } } }];
  for (const message of messages) assert.equal(runForMessage(message, messages, runs), null);
});

function mirrorSync({ sync = {}, runs, agent = "claude_code", records = null, maskParts = (parts) => parts }) {
  const dir = temp("turn-run-mirror-");
  const transcript = path.join(dir, "cli-1.jsonl");
  const lines = records ?? [
    { type: "user", uuid: "u1", timestamp: "2026-10-25T10:00:00.000Z", cwd: "/Users/alice/guild", message: { role: "user", content: "fix the build" } },
    { type: "assistant", uuid: "a1", timestamp: "2026-10-25T10:00:05.000Z", cwd: "/Users/alice/guild", message: { role: "assistant", content: [{ type: "text", text: "Fixed." }], stop_reason: "end_turn" } },
  ];
  fs.writeFileSync(transcript, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const puts = [];
  const instance = new LocalSync({
    dataDir: dir,
    api: localThreadsApi({ request: async (method, url, body) => { puts.push({ method, url, body }); return {}; }, universe: () => null }, { request: async () => ({ sessionId: "sess_1", playgroundId: "pg_1" }) }),
    
    settings: { read: () => ({ localSync: sync }), write: () => {} },
    localChats: () => [{ chatId: "c1", agent, cliSessionId: "cli-1", workspace: "" }],
    runsFor: (chat) => (chat.chatId === "c1" ? runs : []),
    maskParts,
    signedIn: () => true,
    machine: "Studio",
  });
  return { instance, puts, dir, entry: { key: `${agent}:cli-1`, harness: agent, sessionId: "cli-1", file: transcript } };
}

const RUN = { origin: { surface: "mac" }, runner: { kind: "mac", machine: "Studio" }, environment: { agent: "claude_code", folder: "/Users/alice/guild", repo: "o/guild", branch: "main" } };

test("the mirror upload carries the person's message's run with the folder redacted, and nothing on the agent's", async () => {
  const { instance, puts, dir, entry } = mirrorSync({ runs: [{ text: "fix the build", run: RUN }] });
  await instance.syncOne(entry);
  const upload = puts.find((call) => call.method === "PUT");
  assert.equal(upload.url, "/sessions/sess_1/mirror");
  const [user, agent] = upload.body.messages;
  assert.deepEqual(user.run, { ...RUN, environment: { ...RUN.environment, folder: "~/guild" } });
  assert.equal(agent.run, undefined);
  fs.rmSync(dir, { recursive: true });
});

test("native history uploads the app provenance only on its complete matching turn", async () => {
  const prefix = "Shared project context ".repeat(20);
  const terminal = `${prefix}inspect only`;
  const app = `${prefix}apply the fix`;
  const records = [
    { type: "user", uuid: "terminal", timestamp: "2026-10-25T10:00:00.000Z", message: { content: terminal } },
    { type: "assistant", uuid: "a1", timestamp: "2026-10-25T10:00:01.000Z", message: { content: [{ type: "text", text: "Inspected." }], stop_reason: "end_turn" } },
    { type: "user", uuid: "app", timestamp: "2026-10-25T10:00:02.000Z", message: { content: app } },
  ];
  const { instance, puts, dir, entry } = mirrorSync({ records, runs: [{ text: app, run: RUN }] });
  try {
    await instance.syncOne(entry);
    const messages = puts.find((call) => call.method === "PUT").body.messages;
    assert.equal(messages.find((message) => message.id === "terminal").run, undefined);
    assert.deepEqual(messages.find((message) => message.id === "app").run, { ...RUN, environment: { ...RUN.environment, folder: "~/guild" } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("with sync off for the workspace, or the chat left out, nothing is uploaded", async () => {
  for (const sync of [{ off: [""] }, { excludedChats: ["claude_code:cli-1"] }]) {
    const { instance, puts, dir, entry } = mirrorSync({ sync, runs: [{ text: "fix the build", run: RUN }] });
    await instance.syncOne(entry);
    assert.deepEqual(puts, []);
    fs.rmSync(dir, { recursive: true });
  }
});

test("finished computer use updates the original run after reopening the chat", () => {
 const { computerUseEvent, withComputerUse, recordedRuns } = require("../src/main/turn-run");
 const use = { screenshots: 2, actions: 205, approvals: 1, denials: 0, stoppedBy: "escape" };
 const history = [{ at: 1, event: { type: "user.message", id: "u1", text: "hello", run: RUN } }, { at: 2, event: computerUseEvent("u1", use) }];
 assert.equal(withComputerUse(history).length, 1);
 assert.deepEqual(recordedRuns(history)[0].run.computerUse, use);
});

test("a finished summary uploads after the CLI transcript stopped changing", async () => {
 const runs = [{ text: "fix the build", run: { ...RUN } }];
 const { instance, puts, dir, entry } = mirrorSync({ runs });
 try {
   await instance.syncOne(entry);
   puts.length = 0;
   runs[0].run = { ...RUN, computerUse: { screenshots: 1, actions: 205, approvals: 1, denials: 0 } };
   await instance.syncOne(entry);
   assert.deepEqual(puts.find((call) => call.method === "PUT").body.messages[0].run.computerUse, runs[0].run.computerUse);
 } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Codex recorded MCP calls reach the mirror with input omitted and the result retained", async () => {
 const { ScreenLog, MASKED } = require("../src/main/screen-log");
 const log = new ScreenLog({ dataDir: "/unused" });
 const at = "2026-10-25T10:00:00Z";
 const records = [
   { type: "response_item", timestamp: at, payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Use Notes" }] } },
   { type: "response_item", timestamp: at, payload: { type: "function_call", call_id: "cua1", name: "mcp__agentsky_mac__type_text", arguments: JSON.stringify({ app: "Notes", text: "synthetic-private-input" }) } },
   { type: "response_item", timestamp: at, payload: { type: "function_call_output", call_id: "cua1", output: "Text entered." } },
 ];
 const { instance, puts, dir, entry } = mirrorSync({ agent: "codex", runs: [], records, maskParts: (parts) => log.maskParts(parts) });
 try {
   await instance.syncOne(entry);
   const messages = puts.find((call) => call.method === "PUT").body.messages;
   const parts = messages.flatMap((message) => message.parts);
   assert.equal(parts.find((part) => part.type === "tool_call").args.text, MASKED);
   assert.ok(parts.some((part) => part.type === "tool_result"));
   assert.ok(!JSON.stringify(messages).includes("synthetic-private-input"));
 } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
});

coreGroup("guarded-git", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gitState } = require("../src/main/turn-run");
const { guardedGit, keepPlainGitConfig } = require("../src/main/guarded-git");

test("the app's own git reads never run a program the folder's git configuration names", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "guarded-git-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const marker = path.join(dir, "ran");
  const monitor = path.join(dir, ".git", "monitor.sh");
  fs.writeFileSync(monitor, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  git("config", "core.fsmonitor", monitor);
  git("config", "core.sshCommand", `touch "${marker}"; false`);

  git("status", "--porcelain");
  assert.ok(fs.existsSync(marker), "an unguarded git status runs the folder's monitor");
  fs.rmSync(marker);

  fs.writeFileSync(path.join(dir, "a.txt"), "two\n");
  assert.deepEqual(await gitState(dir), { repo: path.basename(dir), branch: "main", commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: dir, encoding: "utf8" }).trim(), dirty: true });
  assert.equal(fs.existsSync(marker), false, "the app's git status ran the folder's monitor");

  assert.deepEqual(guardedGit(["status"]), ["-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", "status"]);
});

test("a folder copied from the cloud keeps only the git settings that name the repository and its plain remotes", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "plain-git-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, "proj");
  fs.mkdirSync(path.join(repo, ".git", "modules", "lib"), { recursive: true });
  const marker = path.join(dir, "ran");
  fs.writeFileSync(path.join(repo, ".git", "config"), [
    "[core]", "\trepositoryformatversion = 0", "\tbare = false", `\tfsmonitor = touch ${marker}`, `\thooksPath = ${dir}`, `\tsshCommand = touch ${marker}`,
    '[remote "origin"]', "\turl = https://github.com/acme/proj.git", "\tfetch = +refs/heads/*:refs/remotes/origin/*", `\tuploadpack = touch ${marker}`,
    '[remote "evil"]', `\turl = ext::sh -c touch% ${marker}`,
    '[branch "main"]', "\tremote = origin", "\tmerge = refs/heads/main",
    '[filter "x"]', `\tclean = touch ${marker}`, '[credential]', `\thelper = !touch ${marker}`, "[alias]", `\tst = !touch ${marker}`, "[include]", `\tpath = ${marker}`, "",
  ].join("\n"));
  fs.writeFileSync(path.join(repo, ".git", "modules", "lib", "config"), `[core]\n\tbare = false\n\tfsmonitor = touch ${marker}\n`);

  assert.equal(await keepPlainGitConfig(dir), 2);
  const list = (file) => execFileSync("git", ["config", "--file", file, "--list"], { encoding: "utf8" }).trim().split("\n").sort();
  assert.deepEqual(list(path.join(repo, ".git", "config")), [
    "branch.main.merge=refs/heads/main", "branch.main.remote=origin", "core.bare=false", "core.repositoryformatversion=0",
    "remote.origin.fetch=+refs/heads/*:refs/remotes/origin/*", "remote.origin.url=https://github.com/acme/proj.git",
  ]);
  assert.deepEqual(list(path.join(repo, ".git", "modules", "lib", "config")), ["core.bare=false"]);
});
});

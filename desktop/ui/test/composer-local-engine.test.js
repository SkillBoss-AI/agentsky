"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { englishText } = require("./i18n-stub");

const flush = () => new Promise(setImmediate);
async function fixture() {
  const helpers = await import("../src/composer-state.mjs");
  const source = fs.readFileSync(path.join(__dirname, "../src/composer.mjs"), "utf8");
  const code = source.slice(source.indexOf("function useLocalEngine("), source.indexOf("\nfunction LocalModelNotice("));
  const states = [], effects = [], pending = [], queued = [];
  let index = 0;
  const hook = vm.runInNewContext(code + "\nuseLocalEngine", { t: englishText,
    ...helpers,
    useState: (initial) => {
      const at = index++;
      if (!(at in states)) states[at] = initial;
      return [states[at], (next) => { states[at] = typeof next === "function" ? next(states[at]) : next; }];
    },
    useCallback: (fn) => fn,
    useEffect: (effect, deps) => {
      const at = index++, previous = effects[at];
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) queued.push(() => {
        previous?.cleanup?.(); effects[at] = { deps, cleanup: effect() };
      });
    },
    bridge: { local: { models: (args) => new Promise((resolve, reject) => pending.push({ args, resolve, reject })) } },
  });
  const preferred = { model: "subscription-model", effort: "high" };
  return { pending, preferred,
    render: (billing) => { index = 0; return hook("codex", "Codex", preferred.model, billing, preferred.effort); },
    commit: () => { while (queued.length) queued.shift()(); },
  };
}

test("wallet mode loads its own catalog and subscription mode refreshes when switching back", async () => {
  const f = await fixture();
  f.render("subscription"); f.commit();
  f.pending[0].resolve([{ id: "subscription-model", name: "Subscription model", efforts: ["high"] }]); await flush();
  let state = f.render("subscription");
  state = f.render("agentsky");
  assert.deepEqual(Array.from(state.agent.models, (model) => model.id), []);
  assert.equal(state.selection.model, ""); assert.equal(state.selection.effort, "");
  f.commit();
  assert.equal(f.pending.length, 2, "wallet mode reads its platform catalog");
  state = f.render("subscription"); f.commit();
  assert.equal(state.selection.model, "subscription-model");
  assert.equal(state.selection.effort, "high");
  assert.equal(f.pending.length, 3, "returning to subscription refreshes its catalog");
  assert.deepEqual(f.preferred, { model: "subscription-model", effort: "high" });
});

test("late subscription catalogs cannot populate API-key or unknown billing modes", async () => {
  const f = await fixture();
  f.render("subscription"); f.commit();
  f.render("agentsky"); f.commit();
  f.pending[0].resolve([{ id: "stale-model", name: "Stale", efforts: ["high"] }]); await flush();
  for (const billing of ["agentsky", undefined]) {
    const state = f.render(billing); f.commit();
    assert.deepEqual(Array.from(state.agent.models, (model) => model.id), []);
    assert.equal(state.selection.model, "");
    assert.equal(state.selection.effort, "");
    assert.equal(state.loading, billing === "agentsky");
  }
});

test("a new wallet chat sends the model and thinking level shown by its platform catalog", async () => {
  const f = await fixture();
  f.render("agentsky"); f.commit();
  f.pending[0].resolve([{ id: "gateway-model", name: "Gateway model", efforts: ["high"] }]); await flush();
  const state = f.render("agentsky");
  const calls = [];
  const source = fs.readFileSync(path.join(__dirname, "../src/composer.mjs"), "utf8");
  const begin = source.indexOf("  // How the first message starts the chat", source.indexOf("export function NewChat("));
  const end = source.indexOf("\n  const chooseProject =", begin);
  const start = vm.runInNewContext(source.slice(begin, end) + "\nstart", { t: englishText,
    localPermission: { picked: null }, setSending() {}, place: "local", privateComparison: false,
    localAgent: "codex", localFolder: "/tmp/qa-project", folderPicked: true,
    localEngine: f.preferred, effectiveEngine: state.selection, withAttachedPaths: (text) => text,
    onStart: async (...args) => { calls.push(args); },
  });
  assert.equal(await start("Synthetic unsent QA text"), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "Synthetic unsent QA text");
  const sent = calls[0][1].localAgent;
  assert.equal(sent.agent, "codex");
  assert.equal(sent.model, "gateway-model"); assert.equal(sent.effort, "high");
  assert.deepEqual(f.preferred, { model: "subscription-model", effort: "high" });
  assert.equal(sent.interactionMode, undefined, "no mode is sent until the person chose one");
  assert.equal(await start("Synthetic plan text", [], "plan"), true);
  assert.equal(calls[1][1].localAgent.interactionMode, "plan", "a chosen Plan mode goes with the chat's first turn");
});

function appLocalDetection() {
  const source = fs.readFileSync(path.join(__dirname, "../src/app.mjs"), "utf8");
  const begin = source.indexOf("    readAuth();");
  const end = source.indexOf("\n  }, [go, prefill, updateThread, loadHistory]);", begin);
  assert.ok(begin >= 0 && end > begin, "the App setup effect must be present in this fixture");
  const listeners = new Map(), focus = new Map(), reads = [];
  let detected = null, disposed = false, lateWrites = 0;
  const cleanup = vm.runInNewContext(`(() => {${source.slice(begin, end)}\n})()`, { t: englishText,
    bridge: {
      auth: { state: async () => ({ signedIn: true, generation: 1 }) },
      app: { info: async () => ({}) },
      local: {
        detect: () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
        list: async () => [],
      },
      on: (event, callback) => { listeners.set(event, callback); return () => listeners.delete(event); },
    },
    window: { addEventListener: (event, callback) => focus.set(event, callback), removeEventListener: (event) => focus.delete(event) },
    // Account-read failure/retry is covered by announced-states.test.js. This
    // fixture exercises the independent local-detection lifecycle below it.
    readAuth() {}, onNavigateRequest: () => () => {}, go() {}, prefill() {},
    setSignInLink() {}, setAuth() {}, setInfo() {}, setLocalChats() {},
    setLocalDetect: (value) => { if (disposed) lateWrites++; detected = value; },
    retireDraftAttachments() {}, live: { current: {} },
  });
  return {
    reads, detected: () => detected, lateWrites: () => lateWrites,
    authChanged: () => listeners.get("auth:changed")({ signedIn: true, generation: 2 }),
    focus: () => focus.get("focus")(),
    dispose: () => { disposed = true; cleanup(); },
  };
}

test("App auth replacement invalidates subscription billing before detection completes and composer defaults immediately", async () => {
  const app = appLocalDetection();
  app.reads[0].resolve({ codex: { installed: true, billing: "subscription" } }); await flush();
  const composer = await fixture();
  assert.equal(composer.render(app.detected().codex.billing).selection.model, "subscription-model");
  composer.commit();
  app.focus(); // A pre-replacement read must not restore subscription billing.
  app.authChanged();
  assert.equal(app.detected(), null, "auth change clears the old billing before the new async detection resolves");
  let state = composer.render(app.detected()?.codex?.billing); composer.commit();
  assert.equal(state.selection.model, ""); assert.equal(state.selection.effort, "");
  assert.deepEqual(Array.from(state.agent.models, (model) => model.id), []);
  app.reads[1].resolve({ codex: { installed: true, billing: "subscription" } }); await flush();
  assert.equal(app.detected(), null, "the pre-replacement read cannot repopulate the old mode");
  app.reads[2].reject(new Error("Temporary detection failure")); await flush();
  assert.equal(app.detected(), null, "failure keeps billing unknown until a new successful read");
  app.focus();
  app.reads[3].resolve({ codex: { installed: true, billing: "agentsky" } }); await flush();
  state = composer.render(app.detected().codex.billing); composer.commit();
  assert.equal(state.selection.model, ""); assert.equal(state.selection.effort, "");
  app.dispose();
});

test("unmounting App invalidates pending local detection reads", async () => {
  const app = appLocalDetection();
  app.dispose();
  app.reads[0].resolve({ codex: { installed: true, billing: "subscription" } }); await flush();
  assert.equal(app.lateWrites(), 0);
});

async function conversationFixture(items, errorInThread = true, errorUnsent = false) {
  const helpers = await import("../src/thread.mjs");
  const failure = await import("../src/web-failure-copy.mjs");
  const htm = require("htm");
  const source = fs.readFileSync(path.join(__dirname, "../src/views.mjs"), "utf8");
  const begin = source.indexOf("export function Conversation(");
  const end = source.indexOf("\nexport function useGrants(", begin);
  const actions = { retried: 0, drafts: [], sent: 0 };
  const context = { t: englishText,
    ...helpers, ...failure,
    html: htm.bind((type, props, ...children) => ({ type, props: props ?? {}, children })),
    useState: (initial) => [initial, () => {}], useRef: (current) => ({ current }),
    useEffect() {}, useLayoutEffect() {}, useMemo: (read) => read(),
    useSeatStatuses: () => [], useSeatFacts: () => [], useDecidedMatch: () => null, useBringBackOnSend: () => ({ ask: async () => true, dialog: null }),
    browserColumns: () => [], replayable: () => false,
    useChatArtifacts: () => [], useAppBase: () => null, useLiveDocuments() {}, useBootStage: () => null,
    useTurnReceipts: () => [], useEarlierRows: (rows) => ({ shown: rows, hidden: 0 }), readingPlaces: new Map(),
    // A local chat has no Session runs (run-streams.mjs).
    useSessionRuns: () => ({ runs: [], viewer: {}, names: {}, running: false, stopTarget: null, refusal: null }), runName: () => null,
    SessionRunsContext: { Provider() {} }, RunStreams() {},
    useTaskHelpers: () => null, useDock: () => [{}, () => {}], usePluginViewTabs: () => [], useViewsOff: () => [], useAgentBrowser: () => null,
    ConversationHeader() {}, AgentSwitcher() {}, Transcript() {}, ChatComposer() {}, Dock() {},
    StatusBoardSource() {}, WorkingLine() {}, Spinner() {}, Icon() {}, SideChatSelectionAction() {}, ComposerNotice() {},
  };
  const component = vm.runInNewContext(source.slice(begin, end).replace("export function ", "function ") + "\nConversation", context);
  const draft = "Keep this unsent follow-up";
  const tree = component({ chat: { id: "qa-local", local: true }, thread: { items, loaded: true, status: "idle" },
    agentName: "Codex", draft, error: "Codex exited with signal SIGTERM.", errorInThread, errorUnsent,
    onRetry: () => { actions.retried++; }, onDraft: (value) => actions.drafts.push(value), onSend: () => { actions.sent++; },
  });
  const find = (tree, predicate) => {
    if (!tree || typeof tree !== "object") return null;
    if (!Array.isArray(tree) && predicate(tree)) return tree;
    for (const child of Array.isArray(tree) ? tree : tree.children ?? []) { const result = find(child, predicate); if (result) return result; }
    return null;
  };
  const text = (tree) => typeof tree === "string" ? tree : (Array.isArray(tree) ? tree : tree?.children ?? []).map(text).join("");
  return { actions, draft, context, tree, find, text,
    banner: find(tree, (node) => node.type === "p" && node.props.role === "alert"),
  };
}
const localFailure = { kind: "error", key: "error:latest", text: "Codex exited with signal SIGTERM." };

test("a displayed error in the current turn keeps one failure text and the existing retry action without changing the draft", async () => {
  const f = await conversationFixture([{ kind: "user", key: "user:latest", text: "Run QA" }, localFailure]);
  assert.equal(f.text(f.banner).trim(), "Try again");
  const transcript = f.find(f.tree, (node) => node.type === f.context.Transcript);
  assert.ok(transcript.props.rows.some((row) => row.kind === "error" && row.text === localFailure.text), "the durable failure remains in the transcript");
  f.find(f.banner, (node) => node.type === "button").props.onClick();
  assert.equal(f.actions.retried, 1);
  const composer = f.find(f.tree, (node) => node.type === f.context.ChatComposer);
  assert.equal(composer.props.draft, f.draft);
  composer.props.onDraft("Still editing");
  assert.deepEqual(f.actions.drafts, ["Still editing"]);
  assert.equal(f.actions.sent, 0);
});

test("a message that was not sent says so by the composer, where its words still are, not at the top of the chat", async () => {
  const f = await conversationFixture([{ kind: "user", key: "user:old", text: "Old turn" }], false, true);
  assert.equal(f.banner, null, "no line in the transcript");
  const notice = f.find(f.tree, (node) => node.type === f.context.ComposerNotice);
  assert.ok(notice, "the composer's notice slot says it");
  assert.equal(notice.props.tone, "danger");
  assert.equal(notice.props.title, "Something went wrong.", "the button beside it says Try again, so the sentence does not");
  notice.props.action.run();
  assert.equal(f.actions.sent, 1, "Try again sends the words still in the composer");
});

test("a historical same-text error cannot hide a new failure and startup failures still show their message", async () => {
  for (const items of [
    [{ kind: "user", key: "user:old", text: "Old turn" }, localFailure, { kind: "user", key: "user:new", text: "New turn" }],
    [{ kind: "user", key: "user:new", text: "Could not start" }],
    [{ kind: "user", key: "user:new", text: "New turn" }, { ...localFailure, text: "A different failure." }],
    [localFailure],
  ]) {
    const f = await conversationFixture(items);
    assert.match(f.text(f.banner), /Something went wrong\. Try again\./);
    assert.doesNotMatch(f.text(f.banner), /SIGTERM/, "the banner never draws the exception's own message");
    assert.match(f.text(f.banner), /Try again/);
  }
  const startup = await conversationFixture([{ kind: "user", key: "user:old", text: "Old turn" }, localFailure], false);
  assert.match(startup.text(startup.banner), /Something went wrong\. Try again\./, "a rejected start can remove its pending user; the old last turn must not suppress its new error");
  assert.match(startup.text(startup.banner), /Try again/);
});

test("only a newly displayed failure carries transcript provenance; a later rejected start resets it", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/app.mjs"), "utf8");
  const begin = source.indexOf("  const refuse = useCallback(");
  const end = source.indexOf("\n  const editDraft =", begin);
  let errors = {};
  const refuse = vm.runInNewContext(source.slice(begin, end) + "\nrefuse", { t: englishText,
    useCallback: (callback) => callback, refused: { current: new Set() },
    setErrors: (update) => { errors = update(errors); },
  });
  const cause = new Error("Codex exited with signal SIGTERM.");
  refuse("qa", cause, true);
  assert.equal(errors.qa.messageInThread, true);
  assert.equal(errors.qa.message, cause.message);
  refuse("qa", cause);
  assert.deepEqual({ ...errors.qa }, { message: cause.message, unsent: true }, "startup/transport refusal cannot inherit the prior in-thread flag, and it shows by the composer: the message was not sent");
});

test("permission mode is absent without breaking the composer on an older shell", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/composer.mjs"), "utf8");
  const begin = source.indexOf("function usePermissionMode(");
  const end = source.indexOf("\n}\n", begin) + 2;
  assert.ok(begin >= 0 && end > begin, "usePermissionMode is in composer.mjs");
  const effects = [], values = [];
  let index = 0;
  const hook = vm.runInNewContext(source.slice(begin, end) + "\nusePermissionMode", {
    bridge: { local: {} }, useRef: (current) => ({ current }), useEffect: fn => effects.push(fn),
    useState: value => { const at = index++; values[at] = value; return [value, next => { values[at] = next; }]; },
  });
  assert.equal(hook(null).mode, null);
  for (const effect of effects) assert.doesNotThrow(effect);
  assert.equal(values[0], null);
});

test("the handoff menu offers the other agent on this Mac and either agent in the cloud, under the picker's two groups", async () => {
  const htm = require("htm");
  const source = fs.readFileSync(path.join(__dirname, "../src/composer.mjs"), "utf8");
  const begin = source.indexOf("async function openLocalHandoff(");
  const end = source.indexOf("\n/** The agent, model and thinking level a chat on this Mac", begin);
  const lifts = [], menus = [];
  let pick = 1;
  const context = {
    html: htm.bind((type, props, ...children) => ({ type, props, children })), t: (text) => text, EngineMark: "EngineMark",
    ...(({ harnessName, otherLocalHarness }) => ({ harnessName, otherLocalHarness }))(require("../../src/shared/local-run.cjs")),
    PLACE_GROUPS: { mac: "On this Mac", cloud: "In the cloud" },
    showMenu: async (menu) => { menus.push(menu); return pick; },
    liftChat: (chatId, agent, place) => lifts.push([chatId, agent, place]),
  };
  const open = vm.runInNewContext(source.slice(begin, end) + "\nopenLocalHandoff", context);
  const event = { currentTarget: { getBoundingClientRect: () => ({}) } };
  await open(event, { chat: { id: "c1", agentType: "claude_code" }, cloudOff: false });
  assert.deepEqual([...menus[0].rows].map((row) => row.label), ["On this Mac", "Codex", "In the cloud", "Claude Code", "Codex"]);
  assert.deepEqual(JSON.parse(JSON.stringify(lifts)), [["c1", "codex", "mac"]]);
  pick = 4;
  await open(event, { chat: { id: "c2", agentType: "codex" }, cloudOff: false });
  assert.deepEqual(JSON.parse(JSON.stringify(lifts.at(-1))), ["c2", "claude_code", "cloud"]);
  pick = null;
  await open(event, { chat: { id: "c3", agentType: "codex" }, cloudOff: true });
  const rows = [...menus.at(-1).rows];
  assert.equal(rows[1].disabled, false, "this Mac stays offered with the cloud off");
  assert.ok(rows.slice(3).every((row) => row.disabled), "the cloud rows are not");
  assert.equal(lifts.length, 2);
});

test("a handoff on this Mac carries the conversation so far to the other agent", async () => {
  const { handoffText } = await import("../src/fork-model.mjs");
  const text = handoffText({ from: "Claude Code", to: "Codex", items: [
    { kind: "user", key: "1", text: "Tidy the README" },
    { kind: "tool", key: "2", text: "ran ls" },
    { kind: "agent", key: "3", text: "Done: shortened the intro." },
  ] });
  assert.match(text, /^This conversation was running in Claude Code on this Mac; Codex takes it over in the same folder\./);
  assert.match(text, /Me: Tidy the README\nClaude Code: Done: shortened the intro\./);
  assert.doesNotMatch(text, /ran ls/);
  assert.match(text, /Keep going from here\.$/);
  assert.doesNotMatch(handoffText({ from: "Codex", to: "Claude Code", items: [] }), /Where it stands/);
});

test("a turn on this Mac names its attached files by their paths", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/composer.mjs"), "utf8");
  const begin = source.indexOf("export function withAttachedPaths(");
  const end = source.indexOf("\nfunction LocalChatComposer(", begin);
  const withAttachedPaths = vm.runInNewContext(source.slice(begin, end).replace("export function", "function") + "\nwithAttachedPaths", {});
  assert.equal(withAttachedPaths("hi", []), "hi");
  assert.equal(withAttachedPaths("hi", undefined), "hi");
  assert.equal(withAttachedPaths("look", [{ id: "a", path: "/Users/qa/a.png" }, { id: "b", path: "/tmp/b c.pdf" }]), "look\n\nAttached files:\n- /Users/qa/a.png\n- /tmp/b c.pdf");
  assert.equal(withAttachedPaths("", [{ id: "a", path: "/x" }]), "Attached files:\n- /x");
});


test("new-chat model preferences restore both billing sources from legacy local storage", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/composer.mjs"), "utf8");
  const start = source.indexOf('const LOCAL_ENGINE_KEY =');
  const end = source.indexOf("/**", start);
  let stored = JSON.stringify({ codex: { model: "native", effort: "high" } });
  const { storedLocalEngine, storeLocalEngine } = vm.runInNewContext(source.slice(start, end) + "\n({ storedLocalEngine, storeLocalEngine })", {
    ...require("../../src/shared/local-run.cjs"),
    localStorage: { getItem: () => stored, setItem: (_key, value) => { stored = value; } },
  });
  assert.deepEqual(storedLocalEngine("codex", "subscription"), { model: "native", effort: "high" });
  assert.deepEqual(storedLocalEngine("codex", "agentsky"), { model: null, effort: null });
  storeLocalEngine("codex", { model: "wallet", effort: "low" }, "agentsky");
  assert.deepEqual(storedLocalEngine("codex", "subscription"), { model: "native", effort: "high" });
  assert.deepEqual(storedLocalEngine("codex", "agentsky"), { model: "wallet", effort: "low" });
  storeLocalEngine("codex", { model: "native-next", effort: "medium" }, "subscription");
  assert.deepEqual(storedLocalEngine("codex", "agentsky"), { model: "wallet", effort: "low" });
  assert.deepEqual(storedLocalEngine("codex", "subscription"), { model: "native-next", effort: "medium" });
});

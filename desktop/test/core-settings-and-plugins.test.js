"use strict";

// The settings-and-plugins journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): plugins, settings-store, settings-handlers, settings-contract, billing.

const { describe: coreGroup } = require("node:test");

coreGroup("plugins", () => {
const test = require("node:test");
const assert = require("node:assert/strict");

const { PLUGINS, WORKSPACE_PLUGINS, PARTS, BUILT_IN, CATALOG, pluginById, claudePluginJson, MEETINGS_MANIFEST, WECHAT_MANIFEST, COMPUTER_USE_MANIFEST, BROWSER_MANIFEST, COMPUTER_HISTORY_MANIFEST, APPS_MANIFEST, CRM_MANIFEST } = require("../src/main/plugins/manifests");
const { resolveStatus, collectStatus, workspaceSwitch, workspaceRules } = require("../src/main/plugins/status");
const { pluginEnabled, setPluginEnabled } = require("../src/main/plugins");

const byId = (status) => Object.fromEntries(status.requirements.map((row) => [row.id, row]));

test("the Mac's plugins, each with one switch and typed requirements, and no permission system of their own", () => {
  assert.deepEqual(PLUGINS.map((p) => p.id), ["meetings", "wechat", "computer-use", "computer-history", "apps"]);
  assert.deepEqual(MEETINGS_MANIFEST.toggle, { setting: "meetingNotes", workspace: [
    { point: "tool.call", action: "block", match: { connector_app: "google_calendar" } },
    { point: "tool.call", action: "block", match: { connector_app: "microsoft_outlook_calendar" } },
  ] });
  assert.deepEqual(WECHAT_MANIFEST.toggle, { setting: "wechat.enabled" });
  assert.deepEqual(COMPUTER_USE_MANIFEST.toggle, { setting: "screenReach" });
  assert.deepEqual(BROWSER_MANIFEST.toggle, { setting: "browserReach", fallback: "screenReach" });
  assert.deepEqual(COMPUTER_HISTORY_MANIFEST.toggle, { setting: "computerHistory.enabled" });
  assert.deepEqual(APPS_MANIFEST.toggle, { setting: "macApps.enabled" });
  assert.deepEqual(MEETINGS_MANIFEST.requires.map((r) => [r.id, r.kind, r.required]), [
    ["call-detection", "local", true], ["system-audio", "local", false], ["microphone", "local", false],
    ["shared-screen", "local", false], ["shared-actions", "local", false],
    ["calendar", "capability", true], ["recorder", "capability", false],
  ], "taking notes needs no CRM");
  assert.deepEqual(WECHAT_MANIFEST.requires.map((r) => [r.id, r.kind, r.required]), [["wechat-accounts", "check", true], ["wechat-allowlist", "check", true]], "reading WeChat needs no CRM");
  assert.deepEqual(COMPUTER_USE_MANIFEST.requires.map((r) => [r.id, r.kind, r.required]), [["screen-recording", "local", true], ["accessibility", "local", true]]);
  assert.deepEqual(BROWSER_MANIFEST.requires.map((r) => [r.id, r.kind, r.required]), [["browser-logins", "check", false]]);
  assert.deepEqual(APPS_MANIFEST.requires.map((r) => [r.id, r.permission ?? null]), [["mail", "automation"], ["calendar", "calendars"], ["contacts", "contacts"], ["notes", "automation"], ["reminders", "reminders"], ["break-reminders", null]], "each app is a part with the macOS permission it uses");
  for (const plugin of PLUGINS) {
    assert.ok(Object.isFrozen(plugin) && Object.isFrozen(plugin.requires));
    for (const requirement of plugin.requires) {
      if (requirement.kind === "connector" || requirement.kind === "workspace-connector") assert.equal(requirement.connect, "/connectors", `${plugin.id}/${requirement.id} connects on agentsky.dev`);
      assert.ok(!("grant" in requirement) && !("token" in requirement));
    }
  }
  assert.equal(pluginById("wechat"), WECHAT_MANIFEST);
  assert.equal(pluginById("nope"), null);
});

test("each plugin is a Claude Code plugin: plugin.json from the manifest, connectors derived from requires", () => {
  assert.deepEqual(PLUGINS.map(claudePluginJson), PLUGINS.map((p) => ({ name: p.id, version: "1.0.0", description: p.tagline, author: { name: "AgentSky" } })));
  for (const plugin of PLUGINS) {
    assert.match(plugin.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, "the id is the kebab-case plugin name");
    assert.notEqual(plugin.name, plugin.id, "the display name stays");
    assert.deepEqual(Object.keys(claudePluginJson(plugin)), ["name", "version", "description", "author"]);
    assert.ok(Object.isFrozen(plugin.connectors));
  }
  assert.deepEqual(MEETINGS_MANIFEST.connectors, [
    { app: "google_calendar", required: true, requirement: "calendar" },
    { app: "microsoft_outlook_calendar", required: true, requirement: "calendar" },
    { app: "recall", required: false, requirement: "recorder" },
  ], "the calendar's two apps are alternatives under one requirement; the recorder's own connection is its only app (the platform's recorder is a gateway endpoint); the CRM is a workspace connector, not an app");
  assert.deepEqual(WECHAT_MANIFEST.connectors, []);
  assert.deepEqual(COMPUTER_USE_MANIFEST.connectors, []);
});

test("exactly one Computer use, and the Mac's browser is the Web browser's Mac half, never a plugin of its own", () => {
  assert.deepEqual(CATALOG.filter((p) => p.name === "Computer use").map((p) => p.id), ["computer-use"]);
  assert.deepEqual(PARTS, [BROWSER_MANIFEST]);
  assert.ok(!PLUGINS.includes(BROWSER_MANIFEST));
  assert.equal(BROWSER_MANIFEST.partOf, "plugin:browser-use");
  assert.equal(BROWSER_MANIFEST.part, "On this Mac");
  const packages = ["computer-use", "browser-use"].map((id) => require(`../../device-plugins/${id}/plugin.json`).plugin);
  assert.deepEqual(packages, ["computer-use", "browser"], "each device package names the Mac switch that governs it");
});

test("computer history lists its cloud half, the platform tools the workspace's switch gates", () => {
  assert.deepEqual(COMPUTER_HISTORY_MANIFEST.cloudTools.map((tool) => tool.tool), ["read_timeline_day", "read_work_digest", "read_timeline_pause", "pause_timeline", "resume_timeline"]);
  assert.deepEqual(COMPUTER_HISTORY_MANIFEST.opens, { page: "settings", payload: { section: "computer-history" } });
});

test("every plugin is on by default, and its switch is the setting it names", () => {
  assert.deepEqual(PLUGINS.map((p) => pluginEnabled(p, {})), [true, true, true, true, true]);
  assert.equal(pluginEnabled(MEETINGS_MANIFEST, { meetingNotes: false }), false);
  assert.equal(pluginEnabled(WECHAT_MANIFEST, { wechat: { enabled: false } }), false);
  assert.equal(pluginEnabled(COMPUTER_USE_MANIFEST, { screenReach: false }), false);
  assert.equal(pluginEnabled(COMPUTER_USE_MANIFEST, { screenReach: true }), true);
  assert.equal(pluginEnabled(COMPUTER_HISTORY_MANIFEST, { computerHistory: { enabled: false } }), false);
  assert.equal(pluginEnabled(APPS_MANIFEST, { macApps: { enabled: false } }), false);
});

test("the Mac's browser keeps the switch it had: unset, it reads computer use's; once set, its own", () => {
  assert.equal(pluginEnabled(BROWSER_MANIFEST, {}), true);
  assert.equal(pluginEnabled(BROWSER_MANIFEST, { screenReach: false }), false, "turned off with computer use before it had a switch, it stays off");
  assert.equal(pluginEnabled(BROWSER_MANIFEST, { screenReach: false, browserReach: true }), true);
  assert.equal(pluginEnabled(BROWSER_MANIFEST, { screenReach: true, browserReach: false }), false);
});

test("switching a plugin writes its setting through the owner of that setting, never around it", async () => {
  const calls = [];
  const owners = {
    meetings: (enabled) => calls.push(["meetings", enabled]),
    wechat: (enabled) => calls.push(["wechat", enabled]),
    "computer-use": (enabled) => calls.push(["computer-use", enabled]),
    browser: (enabled) => calls.push(["browser", enabled]),
  };
  await setPluginEnabled("meetings", false, owners);
  await setPluginEnabled("wechat", true, owners);
  await setPluginEnabled("computer-use", false, owners);
  await setPluginEnabled("browser", false, owners);
  assert.deepEqual(calls, [["meetings", false], ["wechat", true], ["computer-use", false], ["browser", false]]);
  await assert.rejects(setPluginEnabled("nope", true, owners), /unknown plugin/);
});

test("meetings: everything connected is ready, and the recorder may come from the platform", () => {
  const status = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: {
    permissions: { systemAudio: "granted", microphone: "granted" },
    connections: [{ id: "c1", app: "google_calendar", label: "me@acme.com" }, { id: "c2", app: "lark", label: "Acme" }],
    workspaceConnectors: [{ id: "w1", kind: "crm", name: "agenticCRM" }],
    rules: [],
    gateway: { "recall/bot-create": { pricing_available: true } },
  } });
  assert.equal(status.ready, true);
  assert.deepEqual(status.missing, []);
  assert.equal(byId(status)["recorder"].note, "provided by AgentSky");
  assert.equal(byId(status)["calendar"].note, "Google Calendar · me@acme.com");
});

test("a missing required piece makes a plugin not ready; missing optional ones only narrow it; unread is unknown", () => {
  const status = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: {
    permissions: { systemAudio: "not-determined", microphone: "denied" },
    connections: [{ id: "dead", app: "google_calendar", status: "revoked" }],
    workspaceConnectors: [], rules: [], gateway: { "recall/bot-create": { pricing_available: false } },
  } });
  assert.equal(status.ready, false);
  assert.deepEqual(status.missing, ["system-audio", "microphone", "calendar", "recorder"]);
  assert.equal(byId(status)["calendar"].connect, "/connectors");
  assert.equal(byId(status)["calendar"].note, "no calendar is connected on agentsky.dev");
  assert.equal(byId(status)["recorder"].note, "no recorder is available to this workspace");

  const optionalOnly = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: { permissions: {}, connections: [{ id: "c1", app: "google_calendar" }], workspaceConnectors: [], rules: [], gateway: {} } });
  assert.equal(optionalOnly.ready, true);

  const unknown = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: {} });
  assert.ok(unknown.requirements.every((row) => row.state !== "connected" || row.id === "call-detection"));
  assert.equal(unknown.ready, false);
  assert.deepEqual(unknown.missing, []);
});

test("wechat: its own checks decide, with the plugin's note shown", () => {
  const status = resolveStatus({ manifest: WECHAT_MANIFEST, enabled: true, answers: {
    checks: { "wechat.accounts": { ok: true, note: "2 accounts" }, "wechat.allowlist": { ok: false, note: "no chats chosen" } },
    workspaceConnectors: [{ id: "w1", kind: "crm", name: "agenticCRM" }],
  } });
  assert.equal(status.ready, false);
  assert.deepEqual(status.missing, ["wechat-allowlist"]);
  assert.equal(byId(status)["wechat-accounts"].note, "2 accounts");
  assert.equal(byId(status)["wechat-allowlist"].note, "no chats chosen");
  assert.equal(resolveStatus({ manifest: WECHAT_MANIFEST, enabled: true, answers: {} }).requirements[0].state, "unknown");
  assert.equal(workspaceSwitch([], WECHAT_MANIFEST.toggle.workspace).enabled, null, "no workspace switch");
});

test("computer use: macOS grants as booleans; the browser's sign-in sync as a check", () => {
  const status = resolveStatus({ manifest: COMPUTER_USE_MANIFEST, enabled: true, answers: { permissions: { screen: true, accessibility: false } } });
  assert.deepEqual(status.requirements.map((r) => r.state), ["connected", "missing"]);
  assert.equal(status.ready, false);
  assert.equal(resolveStatus({ manifest: COMPUTER_USE_MANIFEST, enabled: false, answers: { permissions: { screen: true, accessibility: true } } }).enabled, false);
  const browser = resolveStatus({ manifest: BROWSER_MANIFEST, enabled: true, answers: { checks: { "browser.logins": true } } });
  assert.deepEqual(browser.requirements.map((r) => r.state), ["connected"]);
});

test("the workspace rule that blocks the calendar connector is meetings' off switch for everyone", () => {
  const rules = [{ point: "tool.call", action: "block", match: { connector_app: "google_calendar" }, name: "Meetings off" }];
  assert.deepEqual(workspaceSwitch(rules, MEETINGS_MANIFEST.toggle.workspace), { enabled: false, rule: rules[0] });
  const status = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: { rules, connections: [{ id: "c", app: "google_calendar" }], permissions: {}, workspaceConnectors: [], gateway: {} } });
  assert.equal(status.ready, false);
});

test("collecting asks each source once for all plugins, and a probe that fails is unknown rather than fatal", async () => {
  const asked = [];
  const api = { request: async (method, path) => {
    asked.push(path);
    if (path === "/plugins?view=yours&source=app&include=connections") return { connections: [{ id: "c1", app: "google_calendar", label: "me@acme.com" }] };
    if (path === "/plugins?view=yours&source=app&include=services") throw Object.assign(new Error("admin scope required"), { code: "insufficient_scope" });
    if (path === "/hook_rules") return { hook_rules: [], enabled: true, can_edit: true };
    throw new Error(`unexpected ${path}`);
  } };
  const statuses = await collectStatus({
    plugins: CATALOG, enabled: (manifest) => manifest.id !== "wechat", api, workspace: () => "data-business",
    permissions: async () => ({ systemAudio: "granted", microphone: "granted", screen: true, accessibility: true }),
    gateway: async (endpoint) => { asked.push(`gateway:${endpoint}`); return { pricing_available: true }; },
    probes: async () => ({ "wechat.accounts": true, "wechat.allowlist": false, "browser.logins": true }),
  });
  assert.deepEqual(asked.sort(), ["/hook_rules", "/plugins?view=yours&source=app&include=connections", "/plugins?view=yours&source=app&include=services", "gateway:recall/bot-create"], "one read per source, not per plugin");
  assert.deepEqual(statuses.map((status) => status.id), ["meetings", "wechat", "computer-use", "computer-history", "apps", "browser", "chat-apps", "local-agents", "dictation"], "an unreadable workspace lists no workspace plugin");
  const [meetings, wechat, computerUse] = statuses;
  assert.equal(meetings.ready, true);
  assert.equal(wechat.enabled, false);
  assert.equal(computerUse.ready, true);

  const offline = await collectStatus({ enabled: () => true, api: { request: async () => { throw new Error("offline"); } }, workspace: () => null, permissions: async () => { throw new Error("no helper"); }, gateway: null, probes: null });
  assert.ok(offline.filter((status) => status.requirements.some((row) => row.required)).every((status) => status.ready === false), "what a plugin needs is not taken as there when it cannot be read");
});

test("built-in capabilities are listed beside the plugins, with no switch, and say where they are set up", async () => {
  assert.deepEqual(BUILT_IN.map((p) => p.id), ["chat-apps", "local-agents", "dictation"]);
  assert.deepEqual(CATALOG.map((p) => p.id), ["meetings", "wechat", "computer-use", "computer-history", "apps", "crm", "browser", "chat-apps", "local-agents", "dictation"]);
  for (const entry of CATALOG) assert.ok(entry.icon && entry.category && entry.tagline, `${entry.id} has what its card shows`);
  for (const entry of BUILT_IN) {
    assert.equal(entry.toggle, null);
    assert.ok(entry.opens?.page);
    assert.equal(pluginEnabled(entry, {}), null);
    await assert.rejects(setPluginEnabled(entry.id, true, { [entry.id]: () => {} }), /built in and has no switch/);
  }
  assert.equal(pluginById("dictation").name, "Dictation");

  const chat = resolveStatus({ manifest: pluginById("chat-apps"), enabled: null, answers: {} });
  assert.equal(chat.builtIn, true);
  assert.equal(chat.enabled, null);
  assert.equal(chat.ready, true, "what AgentSky provides needs nothing from this Mac");
  assert.deepEqual(chat.requirements.map((r) => [r.id, r.state]), [["channel-service", "included"]]);
  assert.deepEqual(chat.requirements[0].apps, ["slack", "lark", "telegram", "discord", "whatsapp"]);

  const local = resolveStatus({ manifest: pluginById("local-agents"), enabled: null, answers: { checks: { "local.agents": { ok: false, note: "neither was found in your home folder" } } } });
  assert.equal(local.ready, false);
  assert.equal(byId(local)["local-installs"].note, "neither was found in your home folder");

  const voice = resolveStatus({ manifest: pluginById("dictation"), enabled: null, answers: { permissions: { microphone: "granted", speech: "denied" } } });
  assert.equal(voice.ready, true, "speech recognition is optional");
  assert.deepEqual(voice.missing, ["speech"]);
});

test("every requirement says which connector apps it stands for, so a card can show their marks", () => {
  const status = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: {} });
  assert.deepEqual(status.requirements.map((r) => [r.id, r.apps]), [
    ["call-detection", []], ["system-audio", []], ["microphone", []], ["shared-screen", []], ["shared-actions", []], ["calendar", ["google_calendar", "microsoft_outlook_calendar"]], ["recorder", []],
  ]);
  assert.equal(status.tagline, MEETINGS_MANIFEST.tagline);
  assert.equal(status.builtIn, false);
});

test("any connected calendar meets the calendar requirement, and the workspace switch blocks every calendar", () => {
  const outlookOnly = resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: { permissions: {}, connections: [{ id: "o1", app: "microsoft_outlook_calendar", label: "me@corp.com" }], workspaceConnectors: [], rules: [], gateway: {} } });
  assert.equal(byId(outlookOnly)["calendar"].state, "connected");
  assert.equal(byId(outlookOnly)["calendar"].note, "Outlook Calendar · me@corp.com");
  assert.equal(outlookOnly.ready, true);
  const rules = [{ point: "tool.call", action: "block", match: { connector_app: "microsoft_outlook_calendar" }, name: "Meetings off" }];
  assert.deepEqual(workspaceSwitch(rules, MEETINGS_MANIFEST.toggle.workspace), { enabled: false, rule: rules[0] });
  assert.deepEqual(workspaceSwitch([], MEETINGS_MANIFEST.toggle.workspace), { enabled: true, rule: null });
});

test("the workspace switch reads the platform's hook_rules, and a disabled rule does not turn a plugin off", async () => {
  const block = { id: "hr_1", point: "tool.call", action: "block", match: { connector_app: "google_calendar" }, webhook_id: null, enabled: true };
  const api = { request: async (method, path) => {
    if (path === "/hook_rules") return { hook_rules: [block], enabled: true, can_edit: true };
    return path === "/plugins?view=yours&source=app&include=connections" ? { connections: [] } : { services: [] };
  } };
  const [meetings] = await collectStatus({ enabled: () => true, api, workspace: () => "data-business" });
  assert.equal(meetings.workspace.enabled, false);
  assert.equal(workspaceSwitch([{ ...block, enabled: false }], MEETINGS_MANIFEST.toggle.workspace).enabled, true);
});

test("setting the workspace switch keeps every other rule as the platform described it", () => {
  const notify = { id: "hr_n", point: "turn.end", action: "notify", match: {}, webhook_id: "whe_1", enabled: true };
  const paused = { id: "hr_p", point: "session.start", action: "require_approval", match: {}, webhook_id: null, enabled: false };
  const off = workspaceRules([notify, paused], MEETINGS_MANIFEST.toggle.workspace, false);
  assert.deepEqual(off.slice(0, 2), [notify, paused], "other rules keep their ids, webhook and enabled flag");
  assert.deepEqual(off.slice(2).map((rule) => rule.match.connector_app), ["google_calendar", "microsoft_outlook_calendar"]);
  const on = workspaceRules(off.map((rule, index) => ({ ...rule, id: rule.id ?? `hr_${index}` })), MEETINGS_MANIFEST.toggle.workspace, true);
  assert.deepEqual(on, [notify, paused], "turning it back on removes only the switch's own rules");
});

test("every Mac device plugin follows the workspace's state: off or uninstalled there, off here; unread, on", async () => {
  const { PLATFORM_IDS, workspaceAllows, watchWorkspacePlugins } = require("../src/main/workspace-plugins");
  assert.deepEqual(Object.keys(PLATFORM_IDS).sort(), ["apps", "browser", "computer-history", "computer-use", "crm", "meetings"]);
  assert.equal(PLATFORM_IDS.browser, "mac:browser", "the Web browser's Mac half is read by its old id, which the platform answers with the Web browser");
  assert.equal(workspaceAllows({ preinstalled: { state: "enabled" } }), true);
  assert.equal(workspaceAllows({ preinstalled: { state: "disabled" } }), false);
  assert.equal(workspaceAllows({ preinstalled: { state: "uninstalled" } }), false);
  assert.equal(workspaceAllows({ status: "off" }), false, "a plugin with no pre-installed state is off only when the platform lists it off");
  assert.equal(workspaceAllows({ status: "added" }), true);
  assert.equal(workspaceAllows(null), true);

  const states = { "mac:computer-use": { id: "mac:computer-use", preinstalled: { state: "disabled" } }, "mac:browser": { id: "plugin:browser-use", aliases: ["mac:browser"], preinstalled: { state: "enabled" } }, "mac:apps": { id: "mac:apps", status: "added" } };
  const asked = [];
  let fail = false;
  let selected = "ws_a";
  let signedIn = true;
  const api = { request: async (method, route, body, options) => {
    asked.push([method, route, options.workspace]);
    assert.ok(options.signal, "every read is bounded and bypasses the kept answers");
    if (fail) throw new Error("offline");
    const answer = states[route.slice("/plugins/".length)];
    if (!answer) throw Object.assign(new Error("not found"), { status: 404 });
    return answer;
  } };
  const changes = [];
  const timers = [];
  const watcher = watchWorkspacePlugins({ api: () => api, signedIn: () => signedIn, workspace: () => selected, onChange: (id, allowed) => changes.push([id, allowed]), setTimer: (fn, ms) => { timers.push(ms); return 1; }, clearTimer: () => {} });
  assert.deepEqual(timers, [60_000]);
  assert.equal(watcher.allows("computer-use"), true, "before any read, the official build's default");
  await watcher.check();
  assert.deepEqual(asked.map(([, route]) => route), Object.values(PLATFORM_IDS).map((id) => `/plugins/${id}`));
  assert.ok(asked.every(([, , workspace]) => workspace === "ws_a"));
  assert.deepEqual(changes, [["computer-use", false]]);
  assert.equal(watcher.allows("computer-use"), false);
  assert.equal(watcher.allows("browser"), true);
  assert.equal(watcher.allows("crm"), true, "a plugin the platform does not answer for stays on");
  assert.deepEqual(watcher.workspaceOf("browser"), { enabled: true, switchable: true, platformId: "plugin:browser-use" });
  assert.deepEqual(watcher.workspaceOf("apps"), { enabled: true, switchable: false, platformId: "mac:apps" });

  fail = true;
  await watcher.check();
  assert.equal(watcher.allows("computer-use"), false, "a failed read keeps the last answer");

  fail = false;
  states["mac:computer-use"] = { id: "mac:computer-use", preinstalled: { state: "enabled" } };
  states["mac:browser"] = { id: "plugin:browser-use", preinstalled: { state: "uninstalled" } };
  await watcher.check();
  assert.deepEqual(changes.slice(1), [["computer-use", true], ["browser", false]]);

  signedIn = false;
  await watcher.check();
  assert.equal(watcher.allows("browser"), true, "signed out, no workspace governs this Mac");
  assert.deepEqual(changes.at(-1), ["browser", true]);
  watcher.stop();
});

test("answers read for a workspace that is no longer selected are dropped and read again", async () => {
  const { watchWorkspacePlugins } = require("../src/main/workspace-plugins");
  let selected = "ws_a";
  const seen = [];
  const api = { request: async (method, route, body, options) => {
    seen.push(options.workspace);
    if (seen.length === 1) selected = "ws_b";
    return { preinstalled: { state: options.workspace === "ws_a" ? "disabled" : "enabled" } };
  } };
  const watcher = watchWorkspacePlugins({ api: () => api, workspace: () => selected, ids: ["computer-use"], setTimer: () => 1, clearTimer: () => {} });
  await watcher.check();
  while (seen.length < 2) await new Promise((resolve) => setImmediate(resolve));
  await watcher.check();
  assert.equal(seen[0], "ws_a");
  assert.ok(seen.slice(1).every((workspace) => workspace === "ws_b"));
  assert.equal(watcher.allows("computer-use"), true, "workspace A's off never applied to workspace B");
  watcher.stop();
});

test("agents' local Computer history reads are refused while the workspace has it off; status and pause stay open", async () => {
  const historyTools = require("../src/main/local-tools/history-tools");
  let paused = 0;
  const history = {
    status: () => ({ enabled: true, state: "recording", recording: true, paused: false }),
    chatAllowed: () => true,
    list: () => [],
    account: () => ({ segments: () => [] }),
    pause: () => { paused += 1; return { state: "paused" }; },
  };
  const ctx = { history, chatId: "chat_1", chatTitle: "Plan", workspaceAllows: () => false };
  const search = await historyTools.callTool("search_computer_history", {}, ctx);
  assert.equal(search.isError, true);
  assert.match(search.content[0].text, /off in this workspace/);
  assert.equal((await historyTools.callTool("read_computer_history", { id: "x" }, ctx)).isError, true);
  assert.equal((await historyTools.callTool("computer_history_status", {}, ctx)).isError, undefined);
  assert.equal((await historyTools.callTool("pause_computer_history", {}, ctx)).isError, undefined);
  assert.equal(paused, 1, "the workspace never takes away pausing, and the recording itself is the person's");
  assert.equal((await historyTools.callTool("search_computer_history", {}, { ...ctx, workspaceAllows: () => true })).isError, undefined);
});

test("the CRM is a workspace's own plugin: listed only where that workspace installed one, with its own switch", async () => {
  assert.deepEqual(WORKSPACE_PLUGINS.map((p) => p.id), ["crm"]);
  assert.ok(!PLUGINS.includes(CRM_MANIFEST), "never in the public catalog");
  assert.deepEqual(CRM_MANIFEST.toggle, { setting: "crm.enabled" });
  assert.equal(pluginEnabled(CRM_MANIFEST, {}), true);
  assert.equal(pluginEnabled(CRM_MANIFEST, { crm: { enabled: false } }), false);
  assert.deepEqual(CRM_MANIFEST.requires.map((r) => [r.id, r.kind, r.required]), [["crm", "workspace-connector", true]]);

  const api = (connectors) => ({ request: async (method, path) => {
    if (path === "/plugins?view=yours&source=app&include=services") return { services: connectors };
    return path === "/hook_rules" ? { hook_rules: [] } : { connections: [] };
  } });
  const without = await collectStatus({ plugins: CATALOG, enabled: () => true, api: api([]), workspace: () => "agentsky" });
  assert.ok(!without.some((status) => status.id === "crm"));
  const withCrm = await collectStatus({ plugins: CATALOG, enabled: () => true, api: api([{ id: "w1", kind: "crm", name: "agenticCRM" }]), workspace: () => "data-business" });
  const crm = withCrm.find((status) => status.id === "crm");
  assert.equal(crm.ready, true);
  assert.equal(byId(crm)["crm"].note, "agenticCRM");
});

test("a configured CRM target is visible while the current workspace stays unchanged", async () => {
  const calls = [];
  const statuses = await collectStatus({
    plugins: [pluginById("crm"), pluginById("meetings")], enabled: () => true,
    workspace: () => "", workspaceFor: (manifest) => manifest.id === "crm" ? "data-business" : undefined,
    api: { request: async (method, route, body, options) => {
      calls.push({ route, workspace: options?.workspace });
      if (route === "/plugins?view=yours&source=app&include=services") return { services: options?.workspace === "data-business" ? [{ kind: "crm" }] : [] };
      if (route === "/hook_rules") return { hook_rules: [] };
      return { connections: [] };
    } }, permissions: async () => ({}), probes: async () => ({}),
  });
  assert.ok(statuses.some((status) => status.id === "crm"));
  assert.ok(statuses.some((status) => status.id === "meetings"));
  assert.ok(calls.filter((call) => call.route === "/plugins?view=yours&source=app&include=services").every((call) => call.workspace === "data-business"));
});

test("a configured CRM destination stays visible for recovery when its connection is missing", async () => {
  const statuses = await collectStatus({ plugins: [pluginById("crm")], enabled: () => true,
    workspace: () => "", workspaceFor: () => "data-business", configured: () => true,
    api: { request: async (method, route) => route === "/plugins?view=yours&source=app&include=services" ? { services: [] } : {} },
  });
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].ready, false);
  assert.ok(statuses[0].missing.includes("crm"));
});

test("explicitly unhealthy accounts cannot satisfy a plugin, but a healthy or unknown second account can", () => {
  const state = connections => byId(resolveStatus({ manifest: MEETINGS_MANIFEST, enabled: true, answers: { permissions: {}, connections, workspaceConnectors: [], rules: [], gateway: {} } }))["calendar"].state;
  const bad = { id: "bad", app: "google_calendar", healthy: false, dead: true };
  assert.equal(state([bad]), "missing");
  assert.equal(state([bad, { id: "good", app: "google_calendar", healthy: true }]), "connected");
  assert.equal(state([{ id: "unknown", app: "google_calendar" }]), "connected");
});
});

coreGroup("settings-store", () => {
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SettingsStore } = require("../src/main/settings-store");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-settings-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "settings.json");
  const original = JSON.stringify({ wechat: { enabled: false, readAll: true, account: "fixture" }, language: "en", volume: 0.5 });
  fs.writeFileSync(file, original);
  return { directory, file, original, store: new SettingsStore(file) };
}

test("settings writes preserve shallow merge semantics and install a private complete file", (t) => {
  const { directory, file, store } = fixture(t);
  const next = store.write({ wechat: { enabled: false }, volume: 0.25 });
  assert.deepEqual(next, { wechat: { enabled: false }, language: "en", volume: 0.25 });
  assert.deepEqual(store.read(), next);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(directory), ["settings.json"]);
});

test("settings can initialize their directory and file through the same writer", (t) => {
  const { directory } = fixture(t);
  const file = path.join(directory, "new", "settings.json");
  const store = new SettingsStore(file);
  assert.deepEqual(store.write({ wechat: { enabled: false } }), { wechat: { enabled: false } });
  assert.deepEqual(store.read(), { wechat: { enabled: false } });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["settings.json"]);
});

test("a partial write failure preserves disabled WeChat and all original settings bytes", (t) => {
  const { directory, file, original, store } = fixture(t);
  const write = fs.writeFileSync;
  const diskFull = Object.assign(new Error("fixture disk full"), { code: "ENOSPC" });
  let attempted;
  t.mock.method(fs, "writeFileSync", (target, data, options) => {
    attempted = { target, options };
    write(target, String(data).slice(0, 12), options);
    throw diskFull;
  });
  assert.throws(() => store.write({ wechat: { enabled: false } }), (error) => error === diskFull);
  assert.equal(fs.readFileSync(file, "utf8"), original);
  assert.deepEqual(store.read(), JSON.parse(original));
  assert.equal(store.read().wechat.enabled, false);
  assert.equal(path.dirname(attempted.target), directory);
  assert.notEqual(attempted.target, file);
  assert.equal(attempted.options.flag, "wx");
  assert.equal(attempted.options.mode, 0o600);
  assert.deepEqual(fs.readdirSync(directory), ["settings.json"]);
});

test("a rename failure preserves disabled WeChat and removes the uncommitted complete file", (t) => {
  const { directory, file, original, store } = fixture(t);
  const renameDenied = Object.assign(new Error("fixture rename denied"), { code: "EACCES" });
  let temporary;
  t.mock.method(fs, "renameSync", (source, target) => {
    temporary = source;
    assert.equal(target, file);
    assert.equal(path.dirname(source), directory);
    assert.notEqual(source, target);
    assert.deepEqual(JSON.parse(fs.readFileSync(source, "utf8")), { wechat: { enabled: false }, language: "en", volume: 0.5 });
    assert.equal(fs.statSync(source).mode & 0o777, 0o600);
    throw renameDenied;
  });
  assert.throws(() => store.write({ wechat: { enabled: false } }), (error) => error === renameDenied);
  assert.equal(fs.readFileSync(file, "utf8"), original);
  assert.deepEqual(store.read(), JSON.parse(original));
  assert.equal(store.read().wechat.enabled, false);
  assert.equal(fs.existsSync(temporary), false);
  assert.deepEqual(fs.readdirSync(directory), ["settings.json"]);
});
});

coreGroup("settings-handlers", () => {
const test = require("node:test");
const assert = require("node:assert/strict");

const { register, routineBody, planRow, webPage, interfaceLanguage } = require("../src/main/settings-handlers");

function fakeApi(answer = () => ({}), { signedOut = false } = {}) {
  const calls = [];
  return { calls, token: () => (signedOut ? null : "ast_x"), request: async (method, path, body) => { calls.push({ method, path, body }); return answer(method, path, body); } };
}

function registered({ api = fakeApi(), threadsApi = fakeApi(), agree = true, saved = {}, selected = "", onAccent, onMacOnlyMode, systemLanguages, onLanguage, onChanged, authGeneration, rendererSender } = {}) {
  const handlers = {};
  const opened = [];
  const asked = [];
  const nativeTheme = { themeSource: "system" };
  const store = { read: () => saved, write: (patch) => Object.assign(saved, patch) };
  const page = register({
    handle: (channel, handler) => { handlers[channel] = handler; },
    api, threadsApi, authorized: (work) => work(), openOutside: (url) => { opened.push(url); return { opened: true }; },
    dialog: { showMessageBox: async (_window, options) => { asked.push(options); return { response: agree ? 0 : 1 }; } },
    window: () => null, nativeTheme, store: () => store, appBase: "https://app.example", consoleBase: "https://console.example",
    selectedWorkspace: () => selected, onAccent, onMacOnlyMode, systemLanguages, onLanguage, onChanged, authGeneration, rendererSender,
  });
  return { handlers, api, threadsApi, opened, asked, nativeTheme, saved, page };
}

test("Settings reaches the selected workspace through the renderer's actual preload call", () => {
  const path = require("node:path");
  const { loadPreload } = require("../scripts/shell-contract");
  const { exposed } = loadPreload(path.join(__dirname, "..", "src", "preload.js"));
  const request = exposed.agentsky.settings.workspaceSlug();
  const { handlers } = registered({ selected: "fixture-workspace" });
  assert.deepEqual(handlers[request.channel](request.payload), { slug: "fixture-workspace" });
});

test("a routine's fields become the platform's routine body, and nothing else gets through", () => {
  assert.deepEqual(routineBody({ name: "Digest", prompt: "Summarise", description: null, budgetCents: "250", schedule: { expression: " 0 9 * * * ", timezone: "UTC" }, target: { type: "session" }, status: "paused" }), {
    name: "Digest",
    description: null,
    budget: { type: "limit", max_list_cost: { amount: "250", currency: "USD" } },
    schedule: { type: "cron", expression: "0 9 * * *", timezone: "UTC" },
    initial_events: [{ type: "user.message", content: [{ type: "text", text: "Summarise" }] }],
  });
  assert.deepEqual(routineBody({ budgetCents: null, schedule: null }), { budget: null, schedule: null });
  assert.deepEqual(routineBody({ budgetCents: "1.5" }), {});
});

test("a plan row carries what Settings shows and never a credential", () => {
  assert.deepEqual(planRow({ provider: "anthropic", accountId: "acc_1", label: "Claude", status: "connected", useForNewAgents: true, credential: "secret", agents: [{}, {}], credentialRevision: "rev_1" }), {
    provider: "anthropic", accountId: "acc_1", label: "Claude", status: "connected", useForNewAgents: true, expiresAt: null, lastUsedAt: null, observedLimits: null, agents: 2, credentialRevision: "rev_1",
  });
});

test("a plan row carries the account's observed windows for the shared allowance meter", () => {
  const observedLimits = { observedAt: "2026-11-03T21:22:06.231Z", windows: [
    { window: "seven_day", usedPercent: 30, resetsAt: "2026-11-08T05:00:00Z", windowMinutes: 10080, observedAt: "2026-11-03T21:22:06.231Z" },
  ] };
  assert.deepEqual(planRow({ provider: "anthropic", observedLimits, credential: "never-forward" }).observedLimits, observedLimits);
  assert.equal(planRow({ provider: "anthropic" }).observedLimits, null);
  assert.ok(!Object.hasOwn(planRow({ provider: "anthropic", credential: "never-forward" }), "credential"));
});

test("a web hand-off opens only a page Settings knows, on the right site", async () => {
  const bases = { appBase: "https://app.example", consoleBase: "https://console.example" };
  assert.equal(webPage("vaults", bases), "https://console.example/settings/vaults");
  assert.equal(webPage("channels", bases), "https://app.example/channels");
  assert.equal(webPage("constructor", bases), null);
  const { handlers, opened } = registered();
  await handlers["settings:open-web"]({ page: "channels" });
  assert.deepEqual(opened, ["https://app.example/channels"]);
  await assert.rejects(() => Promise.resolve().then(() => handlers["settings:open-web"]({ page: "https://evil.example" })), /unknown page/);
});

test("saving settings sends only the kinds of change the consumer route takes", async () => {
  const { handlers, api: threadsApi } = registered();
  await handlers["settings:save"]({ defaultBudgetUsd: 5, emails: { done: true, other: "x" }, stray: 1 });
  assert.deepEqual(threadsApi.calls[0], { method: "PATCH", path: "/settings", body: { defaultBudgetUsd: "5", emails: { done: true } } });
  await handlers["settings:save"]({ defaultBudgetUsd: null, modelImprovement: false });
  assert.deepEqual(threadsApi.calls[1].body, { defaultBudgetUsd: null, modelImprovement: false });
});

test("the balance is the consumer app's, the card state the platform's, and a failed balance read falls back", async () => {
  const wallet = (consumer) => fakeApi((_method, path) => (path === "/consumer/billing" ? consumer() : { balance_usd: "7.5", card_on_file: true }));
  const { handlers } = registered({ api: wallet(() => ({ balanceUsd: 19.25 })) });
  assert.deepEqual(await handlers["settings:billing"]({}), { balanceUsd: 19.25, cardOnFile: true });
  const down = registered({ api: wallet(() => { throw Object.assign(new Error("down"), { status: 503 }); }) });
  assert.deepEqual(await down.handlers["settings:billing"]({}), { balanceUsd: 7.5, cardOnFile: true });
});

test("appearance is kept with this Mac's settings and applied to the windows", async () => {
  const { handlers, nativeTheme, saved, page } = registered({ saved: { appearance: "dark" } });
  page.applyAppearance();
  assert.equal(nativeTheme.themeSource, "dark");
  assert.equal(await handlers["settings:set-appearance"]({ appearance: "light" }), "light");
  assert.equal(saved.appearance, "light");
  assert.equal(nativeTheme.themeSource, "light");
  assert.throws(() => handlers["settings:set-appearance"]({ appearance: "neon" }), /invalid appearance/);
});

test("the accent is kept with this Mac's settings and handed to the other windows at start and on every change", async () => {
  const heard = [];
  const { handlers, saved, page } = registered({ saved: { accent: "emerald" }, onAccent: (accent) => heard.push(accent) });
  page.applyAppearance();
  assert.deepEqual(heard, ["emerald"]);
  assert.equal(await handlers["settings:accent"](), "emerald");
  assert.equal(await handlers["settings:set-accent"]({ accent: "blue" }), "blue");
  assert.equal(saved.accent, "blue");
  assert.deepEqual(heard, ["emerald", "blue"]);
  assert.throws(() => handlers["settings:set-accent"]({ accent: "#fff" }), /invalid accent/);
  assert.deepEqual(heard, ["emerald", "blue"]);
});

test("a new automation runs in a chat, or in a new conversation with that chat's agent", async () => {
  const api = fakeApi((method, path) => (path === "/threads/th%201" || path === "/threads/th1" ? { columns: [{ sessionId: "sess_1" }] } : path === "/sessions/sess_1" ? { session: { agent: { id: "agent_9" } } } : { routine: { id: "rt_1" } }));
  const { handlers } = registered({ api });
  await handlers["routines:save"]({ id: null, fields: { name: "A", prompt: "Go" }, target: { kind: "chat", chatId: "th 1" } });
  assert.equal(api.calls[0].path, "/threads/th%201");
  assert.deepEqual(api.calls[1].body.target, { type: "session", session_id: "sess_1" });
  assert.equal(api.calls[1].path, "/routines");
  await handlers["routines:save"]({ id: "rt_1", fields: {}, target: { kind: "new", chatId: "th1" } });
  assert.deepEqual(api.calls.at(-1), { method: "PATCH", path: "/routines/rt_1", body: { target: { type: "new_session", agent: "agent_9", reuse_session: true } } });
});

test("picking an automation's agent again keeps its environment and vaults and says to keep one conversation", async () => {
  const saved = { id: "rt_1", target: { type: "new_session", agent: "agent_old", environment_id: "env_1", vault_ids: ["vlt_1", "vlt_2"] } };
  const api = fakeApi((method, path) => (method === "GET" ? { routine: saved } : { routine: { id: "rt_1" } }));
  const { handlers } = registered({ api });
  await handlers["routines:save"]({ id: "rt_1", fields: {}, target: { kind: "new", agentId: "agent_new" } });
  assert.deepEqual(api.calls.at(-1).body.target, { environment_id: "env_1", vault_ids: ["vlt_1", "vlt_2"], type: "new_session", agent: "agent_new", reuse_session: true });
});

test("a saved agent is the automation's exact platform target without starting or inspecting a chat", async () => {
  const api = fakeApi(() => ({ routine: { id: "rtn_saved" } }));
  const { handlers, threadsApi } = registered({ api });
  await handlers["routines:save"]({ id: null, fields: { prompt: "Weekly review" }, target: { kind: "new", agentId: "agt_saved" } });
  assert.deepEqual(api.calls, [{ method: "POST", path: "/routines", body: { initial_events: [{ type: "user.message", content: [{ type: "text", text: "Weekly review" }] }], target: { type: "new_session", agent: "agt_saved", reuse_session: true } } }]);
  assert.equal(threadsApi.calls.length, 0);
  await assert.rejects(() => handlers["routines:save"]({ fields: {}, target: { kind: "new", agentId: "" } }), /Choose a saved agent/);
  assert.equal(api.calls.length, 1);
});

test("a refused saved-agent target stays refused without falling back to another agent", async () => {
  const api = fakeApi(() => { throw new Error("This saved agent is unavailable."); });
  const { handlers } = registered({ api });
  await assert.rejects(() => handlers["routines:save"]({ fields: { prompt: "Weekly review" }, target: { kind: "new", agentId: "agt_refused" } }), /saved agent is unavailable/);
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].path, "/routines");
  assert.deepEqual(api.calls[0].body.target, { type: "new_session", agent: "agt_refused", reuse_session: true });
});

test("a new automation with no chat uses the first platform agent as the target", async () => {
  const api = fakeApi((method, path) => {
    if (path === "/agents?limit=1") return { agents: [{ id: "agent_default" }] };
    return { routine: { id: "rt_new" } };
  });
  const { handlers } = registered({ api });
  await handlers["routines:save"]({ id: null, fields: { name: "Daily", prompt: "Summarise" }, target: { kind: "new" } });
  assert.deepEqual(api.calls[0], { method: "GET", path: "/agents?limit=1", body: undefined });
  assert.deepEqual(api.calls[1].body.target, { type: "new_session", agent: "agent_default", reuse_session: true });
});

test("deleting an automation asks first; other actions go straight to the platform", async () => {
  const refused = registered({ agree: false });
  assert.deepEqual(await refused.handlers["routines:action"]({ id: "rt_1", verb: "archive" }), { cancelled: true });
  assert.equal(refused.api.calls.length, 0);
  const { handlers, api } = registered();
  await handlers["routines:action"]({ id: "rt_1", verb: "run" });
  assert.deepEqual(api.calls[0], { method: "POST", path: "/routines/rt_1/run", body: undefined });
  await assert.rejects(() => handlers["routines:action"]({ id: "rt_1", verb: "inbound-url" }), /unknown action/);
  await handlers["routines:action"]({ id: "rt_1", verb: "run", input: "  the newest invoice " });
  assert.deepEqual(api.calls.at(-1), { method: "POST", path: "/routines/rt_1/run", body: { input: "the newest invoice" } });
  await handlers["routines:action"]({ id: "rt_1", verb: "run", input: "   " });
  assert.deepEqual(api.calls.at(-1), { method: "POST", path: "/routines/rt_1/run", body: undefined });
  await handlers["routines:action"]({ id: "rt_1", verb: "delete" });
  assert.deepEqual(api.calls.at(-1), { method: "DELETE", path: "/routines/rt_1?permanent=true", body: undefined });
});

test("members follow the workspace the app has selected, and fall back to the person's own", async () => {
  const api = fakeApi((method, path) => {
    if (path === "/universes") return { universes: [{ slug: "team", name: "Team" }, { slug: "mine", name: "Mine", isDefault: true }] };
    return { role: "owner", members: [{ user_id: "u1" }], invites: [] };
  });
  assert.deepEqual((await registered({ api, selected: "team" }).handlers["members:list"]({})).workspace, { slug: "team", name: "Team", personal: false });
  assert.equal(api.calls.at(-1).path, "/universes/team/members");
  assert.deepEqual((await registered({ api, selected: "gone" }).handlers["members:list"]({})).workspace, { slug: "mine", name: "Mine", personal: true });
});

test("members are read from the person's own workspace, and invitations are emailed with a join link", async () => {
  const api = fakeApi((method, path) => {
    if (path === "/universes") return { universes: [{ slug: "team", name: "Team" }, { slug: "mine", name: "Mine", isDefault: true }] };
    if (path === "/universes/mine/members") return { role: "owner", can: { invite: true, leave: false }, members: [{ user_id: "u1" }], invites: [] };
    return { links: [{ email: "a@example.test", token: "tok/1" }], delivery: [{ email: "a@example.test", status: "sent" }] };
  });
  const { handlers } = registered({ api });
  assert.deepEqual(await handlers["members:list"]({}), { workspace: { slug: "mine", name: "Mine", personal: true }, role: "owner", can: { invite: true, leave: false }, members: [{ user_id: "u1" }], invites: [] });
  assert.deepEqual(await handlers["members:invite"]({ slug: "mine", emails: ["a@example.test"], role: "owner" }), { links: [{ email: "a@example.test", url: "https://app.example/join/tok%2F1", delivery: "sent" }], skipped: [] });
  assert.deepEqual(api.calls.at(-1).body, { emails: ["a@example.test"], role: "member", send_email: true });
});

test("an API without can leaves it absent, so the page derives the controls from the role", async () => {
  const api = fakeApi((method, path) => path === "/universes" ? { universes: [{ slug: "mine", name: "Mine", isDefault: true }] } : { role: "admin", members: [], invites: [] });
  assert.equal((await registered({ api }).handlers["members:list"]({})).can, undefined);
});

test("a whole team is invited fifty at a time, and people already in the workspace are named rather than dropped", async () => {
  const team = Array.from({ length: 120 }, (_, index) => `p${index}@example.test`);
  const api = fakeApi((_method, _path, body) => ({ links: body.emails.filter((email) => email !== "p7@example.test").map((email) => ({ email, token: email })) }));
  const { handlers } = registered({ api });
  const made = await handlers["members:invite"]({ slug: "mine", emails: [...team, " P1@Example.test "], role: "member" });
  assert.deepEqual(api.calls.map((call) => call.body.emails.length), [50, 50, 20]);
  assert.equal(made.links.length, 119);
  assert.deepEqual(made.skipped, ["p7@example.test"]);
});

test("when a later batch fails, the error says how many people were already invited", async () => {
  const api = fakeApi((_method, _path, body) => {
    if (body.emails[0] === "p50@example.test") throw new Error("a workspace can have at most 200 invitations waiting");
    return { links: body.emails.map((email) => ({ email, token: email })) };
  });
  const { handlers } = registered({ api });
  await assert.rejects(() => handlers["members:invite"]({ slug: "mine", emails: Array.from({ length: 60 }, (_, index) => `p${index}@example.test`) }), /^Error: 50 invited; the rest could not be: a workspace can have at most 200/);
});

test("channels carry when each was connected and the chat it replies in, so identical platforms can be told apart", async () => {
  const api = fakeApi(() => ({ connections: [
    { id: "c1", platform: "api", label: "API", status: "CONNECTED", created_at: "2026-10-01T10:00:00Z", bound_session: { id: "s1", label: "Weekly digest" } },
    { id: "c2", platform: "api", label: "API", status: "CONNECTED", created_at: "2026-10-03T10:00:00Z", bound_session: null },
    { id: "c3", platform: "telegram", status: "PENDING" },
  ] }));
  const { handlers } = registered({ api });
  assert.deepEqual(await handlers["settings:channels"](), [
    { id: "c1", platform: "API", label: "API", createdAt: "2026-10-01T10:00:00Z", boundTo: "Weekly digest" },
    { id: "c2", platform: "API", label: "API", createdAt: "2026-10-03T10:00:00Z", boundTo: null },
  ]);
});

test("nothing is asked of the platform while signed out", async () => {
  const { handlers, api } = registered({ api: fakeApi(() => ({}), { signedOut: true }) });
  await assert.rejects(() => handlers["settings:plans"]({}), /Sign in/);
  assert.equal(api.calls.length, 0);
});

test("an automation's settings reach only the platform paths and verbs the web uses, with only their own fields", async () => {
  const { handlers, api } = registered();
  await handlers["routines:setting"]({ id: "rtn_1", which: "precheck", method: "PUT", body: { url: " https://example.com/x ", other: 1 } });
  await handlers["routines:setting"]({ id: "rtn_1", which: "channel-trigger", method: "PUT", body: { connection_id: "chn_1", text_prefix: "  ", stray: true } });
  await handlers["routines:setting"]({ id: "rtn_1", which: "deliver-to", method: "PUT", body: { connection_id: "chn_2" } });
  await handlers["routines:setting"]({ id: "rtn_1", which: "inbound-url", method: "POST" });
  await handlers["routines:setting"]({ id: "rtn_1", which: "result-email", method: "DELETE" });
  assert.deepEqual(api.calls, [
    { method: "PUT", path: "/routines/rtn_1/precheck", body: { url: "https://example.com/x" } },
    { method: "PUT", path: "/routines/rtn_1/channel-trigger", body: { connection_id: "chn_1" } },
    { method: "PUT", path: "/routines/rtn_1/deliver-to", body: { type: "channel_thread", connection_id: "chn_2" } },
    { method: "POST", path: "/routines/rtn_1/inbound-url", body: undefined },
    { method: "DELETE", path: "/routines/rtn_1/result-email", body: undefined },
  ]);
  await assert.rejects(() => handlers["routines:setting"]({ id: "rtn_1", which: "inbound-url", method: "PUT" }), /unknown setting/);
  await assert.rejects(() => handlers["routines:setting"]({ id: "rtn_1", which: "archive", method: "POST" }), /unknown setting/);
});

test("every rule is read from /rules, switched one at a time, and a tool use is checked against them (F30)", async () => {
  const api = fakeApi((method, path) => (path === "/rules" ? { rules: [], rollout: [] } : path === "/rules/explain" ? { verdict: "allow" } : { id: "r1", enabled: false }));
  const { handlers } = registered({ api });
  assert.deepEqual(await handlers["rules:all"](), { rules: [], rollout: [] });
  await handlers["rules:update"]({ id: "r1", enabled: false });
  assert.deepEqual(api.calls.at(-1), { method: "PATCH", path: "/rules/r1", body: { enabled: false } });
  await assert.rejects(() => handlers["rules:update"]({ id: "../x", enabled: true }), /invalid rule change/);
  await assert.rejects(() => handlers["rules:update"]({ id: "r1", config: {} }), /invalid rule change/);
  await handlers["rules:explain"]({ tool: " slack " });
  assert.deepEqual(api.calls.at(-1), { method: "POST", path: "/rules/explain", body: { decision: "tool_call", connector_app: "slack", tool: "slack" } });
  await handlers["rules:explain"]({ tool: "Bash" });
  assert.deepEqual(api.calls.at(-1), { method: "POST", path: "/rules/explain", body: { decision: "tool_call", tool: "Bash" } });
  await assert.rejects(() => handlers["rules:explain"]({ tool: "  " }), /name a tool or app/);
});

test("rules are read with their webhooks, saved as the platform takes them, and a webhook is made for the rule events", async () => {
  const api = fakeApi((method, path) => (path === "/hook_rules" ? { hook_rules: [], enabled: true, can_edit: true } : path === "/webhooks" && method === "GET" ? { webhooks: [{ id: "wh_1", url: "https://h.example", status: "active", secret: "x" }] } : {}));
  const { handlers } = registered({ api });
  assert.deepEqual(await handlers["rules:read"](), { hook_rules: [], enabled: true, can_edit: true, webhooks: [{ id: "wh_1", url: "https://h.example", status: "active" }] });
  await handlers["rules:save"]({ rules: [{ id: "hkr_1", point: "spend", match: { amount: "500", evil: "x" }, action: "notify", webhook_id: "wh_1", enabled: false }] });
  assert.deepEqual(api.calls.at(-1), { method: "PUT", path: "/hook_rules", body: { rules: [{ id: "hkr_1", point: "spend", match: { amount: "500" }, action: "notify", webhook_id: "wh_1", enabled: false }] } });
  await assert.rejects(() => handlers["rules:save"]({ rules: [{ point: "anything", action: "notify" }] }), /invalid rule/);
  await handlers["rules:add-webhook"]({ url: " https://h.example/new " });
  assert.deepEqual(api.calls.at(-1), { method: "POST", path: "/webhooks", body: { url: "https://h.example/new", events: ["hook.session_start", "hook.tool_call", "hook.spend", "hook.turn_end"] } });
});

test("leaving a workspace asks first and removes only the person themself", async () => {
  const declined = registered({ agree: false });
  assert.deepEqual(await declined.handlers["members:leave"]({ slug: "team", name: "Team" }), { left: false });
  assert.deepEqual(declined.api.calls, []);
  const { handlers, api, asked } = registered();
  assert.deepEqual(await handlers["members:leave"]({ slug: "team", name: "Team" }), { left: true });
  assert.equal(asked[0].message, "Leave Team?");
  assert.deepEqual(api.calls, [{ method: "DELETE", path: "/universes/team/members/me", body: undefined }]);
});

test("deleting a workspace reads what it holds, then deletes it through the app's own route", async () => {
  const api = fakeApi((method) => (method === "GET" ? { preview: { can_delete: true, removes: { sessions: 2 } } } : { deleted: { slug: "team", sessions_stopped: 1, wallet_returned_micros: 0 } }));
  const { handlers } = registered({ api });
  assert.deepEqual(await handlers["members:deletion"]({ slug: "team" }), { can_delete: true, removes: { sessions: 2 } });
  assert.deepEqual(await handlers["members:delete-workspace"]({ slug: "team" }), { slug: "team", sessions_stopped: 1, wallet_returned_micros: 0 });
  assert.deepEqual(api.calls, [
    { method: "GET", path: "/consumer/workspaces/team/deletion", body: undefined },
    { method: "DELETE", path: "/consumer/workspaces/team", body: undefined },
  ]);
});

test("the interface language is the saved choice, then macOS's preferred languages, then English", async () => {
  assert.equal(interfaceLanguage("zh", ["en-US"]), "zh");
  assert.equal(interfaceLanguage(undefined, ["ja-JP", "zh-Hans-CN", "en-US"]), "zh");
  assert.equal(interfaceLanguage("fr", ["de-DE"]), "en");
  const { handlers, saved } = registered({ systemLanguages: () => ["zh-Hant-TW"] });
  assert.equal(await handlers["settings:set-language"]({ language: "en" }), "en");
  assert.equal(saved.language, "en");
  assert.throws(() => handlers["settings:set-language"]({ language: "fr" }), /invalid language/);
});

test("the renderer saves the language through the preload settings call", () => {
  const path = require("node:path");
  const { loadPreload } = require("../scripts/shell-contract");
  const { exposed } = loadPreload(path.join(__dirname, "..", "src", "preload.js"));
  const write = exposed.agentsky.settings.setLanguage({ language: "en" });
  assert.equal(write.channel, "settings:set-language");
});

test("a language chosen here is saved on the account, and one chosen on the web is taken up when the window comes forward", async () => {
  const shown = [];
  let account = { language: null };
  const threadsApi = fakeApi((method, _path, body) => (method === "PATCH" ? (account = { ...account, ...body }) : account));
  const { handlers, saved, page } = registered({ api: threadsApi, onLanguage: (language) => shown.push(language) });

  assert.equal(await handlers["settings:set-language"]({ language: "zh" }), "zh");
  assert.deepEqual(threadsApi.calls.at(-1), { method: "PATCH", path: "/settings", body: { language: "zh" } });
  assert.equal(await page.refreshLanguage(), null);

  account = { language: "en" };
  assert.equal(await page.refreshLanguage(), "en");
  assert.equal(saved.language, "en");
  assert.equal(await page.refreshLanguage(), null);
  assert.deepEqual(shown, ["zh", "en"]);
});

test("the account's language is kept without reloading the window when it is already the one shown, as on a first sign-in", async () => {
  const shown = [];
  const threadsApi = fakeApi(() => ({ language: "en" }));
  const { saved, page } = registered({ api: threadsApi, systemLanguages: () => ["en-US"], onLanguage: (language) => shown.push(language) });
  assert.equal(await page.refreshLanguage(), null);
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, [], "a reload here would restart first-run setup halfway through");
});

test("signed out, the Mac keeps its own language without an account request", async () => {
  const signedOut = registered({ api: fakeApi(() => ({}), { signedOut: true }), saved: { language: "zh" } });
  assert.equal(await signedOut.handlers["settings:set-language"]({ language: "en" }), "en");
  assert.equal(await signedOut.page.refreshLanguage(), null);
  assert.equal(signedOut.api.calls.length, 0);
});



test("host settings reuse the exact IPC owners and preserve native and broadcast side effects", () => {
  const accents = [], modes = [];
  const { page, handlers, saved, nativeTheme } = registered({ onAccent: value => accents.push(value), onMacOnlyMode: value => modes.push(value), selected: "workspace-a" });
  for (const [method, channel] of [["getAppearance", "appearance"], ["setAppearance", "set-appearance"], ["getAccent", "accent"], ["setAccent", "set-accent"], ["getMacOnlyMode", "mac-only-mode"], ["setMacOnlyMode", "set-mac-only-mode"], ["getCloudWhenNeeded", "cloud-when-needed"], ["setCloudWhenNeeded", "set-cloud-when-needed"]]) {
    assert.equal(page[method], handlers[`settings:${channel}`]);
  }
  const opts = { isCurrent: () => true, context: { workspace: "workspace-b", bearerToken: "ast_x" } };
  assert.equal(page.setAppearance({ appearance: "dark" }, opts), "dark");
  assert.equal(page.setAccent({ accent: "blue" }, opts), "blue");
  assert.equal(page.setMacOnlyMode({ on: true }, opts), true);
  assert.equal(page.setCloudWhenNeeded({ on: false }, opts), false);
  assert.equal(nativeTheme.themeSource, "dark");
  assert.deepEqual(accents, ["blue"]);
  assert.deepEqual(modes, [true]);
  assert.deepEqual(saved, { appearance: "dark", accent: "blue", macOnlyMode: true, cloudWhenNeeded: false });
  assert.deepEqual([page.getAppearance(), page.getAccent(), page.getMacOnlyMode(), page.getCloudWhenNeeded()], ["dark", "blue", true, false]);
});

test("stale host setting writes are rejected before persistence or native effects", () => {
  const effects = [];
  const { page, saved, nativeTheme } = registered({ onAccent: value => effects.push(value), onMacOnlyMode: value => effects.push(value), selected: "workspace-a" });
  for (const opts of [{ isCurrent: () => false }, { context: { bearerToken: "retired-token" } }]) {
    for (const [method, input] of [["setAppearance", { appearance: "dark" }], ["setAccent", { accent: "blue" }], ["setMacOnlyMode", { on: true }], ["setCloudWhenNeeded", { on: false }]]) {
      assert.throws(() => page[method](input, opts), error => error.code === "scope_changed");
    }
  }
  assert.deepEqual(saved, {});
  assert.deepEqual(effects, []);
  assert.equal(nativeTheme.themeSource, "system");
});


test("host settings web handoff uses the same allowlisted owner and refuses stale scopes", async () => {
  const { page, handlers, opened } = registered();
  assert.equal(page.openWeb, handlers["settings:open-web"]);
  await assert.rejects(page.openWeb({ page: "help" }, { isCurrent: () => false }), error => error.code === "scope_changed");
  assert.deepEqual(opened, []);
  await page.openWeb({ page: "help" }, { isCurrent: () => true });
  assert.deepEqual(opened, ["https://app.example/help"]);
  await assert.rejects(page.openWeb({ page: "https://elsewhere.test" }), /unknown page/);
});

for (const [operation, input, expected] of [
  ["setMacOnlyMode", { on: true }, { macOnlyMode: true }],
  ["setCloudWhenNeeded", { on: false }, { cloudWhenNeeded: false }],
  ["setAccent", { accent: "blue" }, { accent: "blue" }],
  ["setAppearance", { appearance: "dark" }, { appearance: "dark" }],
]) {
  test(`${operation} publishes the committed preference for existing windows, regardless of caller`, () => {
    const changes = [];
    const { page, saved } = registered({ onChanged: patch => { assert.deepEqual(Object.fromEntries(Object.keys(patch).map(key => [key, saved[key]])), patch); changes.push(patch); } });
    page[operation](input);
    assert.deepEqual(changes, [expected]);
    assert.throws(() => page[operation](input, { isCurrent: () => false }), /account or workspace changed/);
    assert.equal(changes.length, 1);
  });
}

function deferredLanguage() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("a local language choice notifies other windows after its account write while retaining the caller's reload", async () => {
  const pending = deferredLanguage();
  const shown = [];
  const sender = {};
  const { handlers, saved } = registered({ saved: { language: "en" }, api: fakeApi(() => pending.promise), rendererSender: () => sender, onLanguage: (...args) => shown.push(args) });
  const write = handlers["settings:set-language"]({ language: "zh", sender: "untrusted-payload" }, { sender });
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, []);
  pending.resolve({ language: "zh" });
  assert.equal(await write, "zh");
  assert.deepEqual(shown, [["zh", sender]]);
});

test("focus cannot restore an old account language during a local language write", async () => {
  const pending = deferredLanguage();
  const threadsApi = fakeApi(method => method === "PATCH" ? pending.promise : { language: "en" });
  const { handlers, saved, page } = registered({ saved: { language: "en" }, api: threadsApi });
  const write = handlers["settings:set-language"]({ language: "zh" });
  assert.equal(await page.refreshLanguage(), null);
  assert.equal(saved.language, "en");
  pending.resolve({ language: "zh" });
  await write;
});

test("a remote language read started before a local choice cannot replace that choice", async () => {
  const pending = deferredLanguage();
  const threadsApi = fakeApi(method => method === "GET" ? pending.promise : {});
  const { handlers, saved, page } = registered({ saved: { language: "en" }, api: threadsApi });
  const read = page.refreshLanguage();
  await handlers["settings:set-language"]({ language: "zh" });
  pending.resolve({ language: "en" });
  assert.equal(await read, null);
  assert.equal(saved.language, "zh");
});

test("a language read cannot cross an authentication generation even when the same key is reused", async () => {
  const pending = deferredLanguage();
  let generation = 1;
  const { saved, page } = registered({ saved: { language: "en" }, api: fakeApi(() => pending.promise), authGeneration: () => generation });
  const read = page.refreshLanguage();
  generation += 1;
  pending.resolve({ language: "zh" });
  assert.equal(await read, null);
  assert.equal(saved.language, "en");
});

test("after an unconfirmed language save the previous choice remains and account reads retain authority", async () => {
  const shown = [];
  const threadsApi = fakeApi(method => {
    if (method === "PATCH") throw new Error("offline");
    return { language: "zh" };
  });
  const { handlers, saved, page } = registered({ saved: { language: "en" }, api: threadsApi, onLanguage: value => shown.push(value) });
  await assert.rejects(handlers["settings:set-language"]({ language: "zh" }), error => error.code === "language_save_unconfirmed");
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, []);
  assert.equal(await page.refreshLanguage(), "zh");
  assert.equal(saved.language, "zh");
  assert.deepEqual(shown, ["zh"]);
  assert.equal(threadsApi.calls.filter(call => call.method === "PATCH").length, 1);
});

test("language PATCHes are serialized and an earlier caller cannot reload its superseded choice", async () => {
  const pending = deferredLanguage();
  const started = deferredLanguage();
  const shown = [];
  let account = "en";
  const threadsApi = fakeApi(async (_method, _path, body) => {
    if (body.language === "zh") { started.resolve(); await pending.promise; }
    account = body.language;
    return { language: account };
  });
  const { handlers, saved } = registered({ api: threadsApi, onLanguage: (...args) => shown.push(args) });
  const first = handlers["settings:set-language"]({ language: "zh" });
  const refused = assert.rejects(first, error => error.code === "scope_changed");
  await started.promise;
  const latest = handlers["settings:set-language"]({ language: "en" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(threadsApi.calls.length, 1);
  pending.resolve();
  await refused;
  assert.equal(await latest, "en");
  assert.equal(account, "en");
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, [["en", undefined]]);
});

test("a queued language choice cannot dispatch or reload under another credential", async () => {
  let token = "synthetic-a";
  const shown = [];
  const api = fakeApi();
  api.token = () => token;
  const { handlers } = registered({ api, onLanguage: value => shown.push(value) });
  const write = handlers["settings:set-language"]({ language: "zh" });
  token = "synthetic-b";
  await assert.rejects(write, error => error.code === "scope_changed");
  assert.equal(api.calls.length, 0);
  assert.deepEqual(shown, []);
});

test("a sent language write cannot reload after sign-out and same-key sign-in", async () => {
  const started = deferredLanguage();
  const pending = deferredLanguage();
  let generation = 1;
  const shown = [];
  const { handlers } = registered({ authGeneration: () => generation, api: fakeApi(() => { started.resolve(); return pending.promise; }), onLanguage: value => shown.push(value) });
  const write = handlers["settings:set-language"]({ language: "zh" });
  const refused = assert.rejects(write, error => error.code === "scope_changed");
  await started.promise;
  generation += 1;
  pending.resolve({ language: "zh" });
  await refused;
  assert.deepEqual(shown, []);
});

test("an older remote read cannot overwrite a later remote language receipt", async () => {
  const pending = deferredLanguage();
  let reads = 0;
  const shown = [];
  const { saved, page } = registered({ saved: { language: "en" }, api: fakeApi(() => ++reads === 1 ? pending.promise : { language: "zh" }), onLanguage: value => shown.push(value) });
  const old = page.refreshLanguage();
  assert.equal(await page.refreshLanguage(), "zh");
  pending.resolve({ language: "en" });
  assert.equal(await old, null);
  assert.equal(saved.language, "zh");
  assert.deepEqual(shown, ["zh"]);
});

test("language account requests use the captured credential, default scope and finite lifetime", async () => {
  const options = [];
  const threadsApi = { token: () => "ast_x", request: async (_method, _path, _body, context) => { options.push(context); return { language: "zh" }; } };
  const { handlers, page } = registered({ api: threadsApi });
  await handlers["settings:set-language"]({ language: "zh" });
  await page.refreshLanguage();
  assert.equal(options.length, 2);
  for (const context of options) {
    assert.equal(context.bearerToken, "ast_x");
    assert.equal(context.workspace, null);
    assert.ok(context.signal instanceof AbortSignal);
    assert.equal(context.signal.aborted, false);
  }
});

function languageWindowCallback(windows, menus = []) {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
  const callback = source.match(/onLanguage: (\(language(?:, exceptSender)?\) => \{[\s\S]*?\n\}), onMacOnlyMode:/);
  assert.ok(callback);
  return vm.runInNewContext(`(${callback[1]})`, { quickAsk: { setLanguage() {} }, buildMenu: () => menus.push("app"), updateTray: () => menus.push("tray"), appWindows: windows, URL, ORIGIN: "http://127.0.0.1" });
}

test("the actual main language callback excludes only the exact initiating web contents and remote refresh reloads all", () => {
  const makeWindow = (name, destroyed = false) => ({
    isDestroyed: () => destroyed,
    webContents: { getURL: () => `http://127.0.0.1/index.html?lang=en&draft=${name}` },
    loads: [], loadURL(url) { this.loads.push(url); },
  });
  const a = makeWindow("new"), b = makeWindow("new:second"), gone = makeWindow("gone", true);
  const menus = [];
  const reload = languageWindowCallback(new Set([a, b, gone]), menus);
  reload("zh", a.webContents);
  assert.deepEqual(menus, ["app", "tray"]);
  assert.equal(a.loads.length, 0);
  assert.equal(new URL(b.loads[0]).searchParams.get("lang"), "zh");
  assert.equal(new URL(b.loads[0]).searchParams.get("draft"), "new:second");
  assert.equal(gone.loads.length, 0);
  reload("en");
  assert.equal(a.loads.length, 1);
  assert.equal(b.loads.length, 2);
});

test("the legacy LanguageRow reload contract reloads its own page while the native owner reloads its peer", async () => {
  const vm = require("node:vm");
  const source = `function LanguageRow() {
    const choose = async language => {
      if (language === LANGUAGE) return;
      await bridge.settings.setLanguage({ language });
      const url = new URL(window.location.href);
      url.searchParams.set("lang", language);
      window.location.replace(url.href);
    };
    return html([""], event => void choose(event.target.value).catch(() => {}));
  }`;
  const ownReload = deferredLanguage();
  const sender = {};
  const a = { isDestroyed: () => false, webContents: sender, loads: [], loadURL(url) { this.loads.push(url); } };
  const b = { isDestroyed: () => false, webContents: { getURL: () => "http://127.0.0.1/index.html?lang=en&draft=new:second" }, loads: [], loadURL(url) { this.loads.push(url); } };
  const rendererCall = new (require("node:async_hooks").AsyncLocalStorage)();
  const { handlers, saved } = registered({ onLanguage: languageWindowCallback(new Set([a, b])), rendererSender: () => rendererCall.getStore() });
  const context = {
    URL, LANGUAGE: "en", LANGUAGES: [], t: text => text,
    html: (strings, ...values) => ({ strings, values }),
    bridge: { settings: { setLanguage: input => rendererCall.run(sender, () => handlers["settings:set-language"](input)) } },
    window: { location: { href: "http://127.0.0.1/index.html?lang=en&draft=new", replace: url => { a.loads.push(url); ownReload.resolve(); } } },
  };
  vm.createContext(context);
  vm.runInContext(source + "\nglobalThis.rendered = LanguageRow();", context);
  const change = context.rendered.values.find(value => typeof value === "function");
  assert.ok(change);
  change({ target: { value: "zh" } });
  await ownReload.promise;
  assert.equal(saved.language, "zh");
  assert.equal(a.loads.length, 1);
  assert.equal(b.loads.length, 1);
  assert.equal(new URL(a.loads[0]).searchParams.get("draft"), "new");
  assert.equal(new URL(b.loads[0]).searchParams.get("draft"), "new:second");
  assert.equal(new URL(a.loads[0]).searchParams.get("lang"), "zh");
  assert.equal(new URL(b.loads[0]).searchParams.get("lang"), "zh");
});


test("a signed-in language choice waits for a confirmed account receipt before changing local state", async () => {
  const pending = deferredLanguage(), started = deferredLanguage(), shown = [];
  const { handlers, saved } = registered({ saved: { language: "en" }, api: fakeApi(() => { started.resolve(); return pending.promise; }), onLanguage: value => shown.push(value) });
  const write = handlers["settings:set-language"]({ language: "zh" });
  await started.promise;
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, []);
  pending.resolve({ language: "zh" });
  assert.equal(await write, "zh");
  assert.equal(saved.language, "zh");
  assert.deepEqual(shown, ["zh"]);
});

test("a refused or unconfirmed account language save leaves the prior choice intact and retries only explicitly", async () => {
  for (const cause of [...[403, 500, 502, 503, 504, 408, 499].map(status => Object.assign(new Error("private response"), { status })), Object.assign(new Error("private network"), { status: 0, code: "unreachable" }), new DOMException("private timeout", "TimeoutError"), new Error("private transport")]) {
    let attempts = 0;
    const shown = [];
    const { handlers, saved } = registered({ saved: { language: "en" }, api: fakeApi(() => { if (++attempts === 1) throw cause; return { language: "zh" }; }), onLanguage: value => shown.push(value) });
    await assert.rejects(handlers["settings:set-language"]({ language: "zh" }), error => error.code === (cause.status >= 400 && cause.status < 500 && ![408, 499].includes(cause.status) ? "language_save_failed" : "language_save_unconfirmed") && !error.message.includes("private"));
    assert.equal(saved.language, "en");
    assert.deepEqual(shown, []);
    assert.equal(attempts, 1);
    assert.equal(await handlers["settings:set-language"]({ language: "zh" }), "zh");
    assert.equal(saved.language, "zh");
    assert.equal(attempts, 2);
  }
});

for (const phase of ["before", "inflight"]) test(`a delegated language setter revoked ${phase} dispatch cannot mutate the preference or report a commit`, async () => {
  const pending = deferredLanguage(), started = deferredLanguage(), shown = [];
  let current = phase !== "before";
  const { page, saved, api: threadsApi } = registered({ saved: { language: "en" }, api: fakeApi(() => { started.resolve(); return pending.promise; }), onLanguage: value => shown.push(value) });
  const options = { context: { bearerToken: "ast_x" }, isCurrent: () => current };
  const write = Promise.resolve().then(() => page.setLanguage({ language: "zh" }, options));
  const rejected = assert.rejects(write, error => error.code === "scope_changed");
  if (phase === "inflight") { await started.promise; current = false; pending.resolve({ language: "zh" }); }
  await rejected;
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, []);
  assert.equal(threadsApi.calls.length, phase === "before" ? 0 : 1);
});

test("the device language setter reuses the exact IPC writer and reloads all app windows", async () => {
  const shown = [];
  const { page, handlers, saved } = registered({ saved: { language: "en" }, rendererSender: () => ({ id: "unrelated-ui" }), onLanguage: (...args) => shown.push(args) });
  assert.equal(page.setLanguage, handlers["settings:set-language"]);
  assert.equal(page.getLanguage({ isCurrent: () => true }), "en");
  assert.throws(() => page.getLanguage({ isCurrent: () => false }), error => error.code === "scope_changed");
  assert.equal(await page.setLanguage({ language: "zh" }, { isCurrent: () => true, context: { bearerToken: "ast_x" } }), "zh");
  assert.equal(saved.language, "zh");
  assert.deepEqual(shown, [["zh", undefined]]);
});


test("an account commit followed by HTTP 500 is unconfirmed; a fresh account read retains its authority", async () => {
  let account = "en", writes = 0;
  const shown = [];
  const threadsApi = fakeApi(method => {
    if (method === "PATCH") { account = "zh"; writes += 1; throw Object.assign(new Error("private upstream failure after commit"), { status: 500 }); }
    return { language: account };
  });
  const { handlers, saved, page } = registered({ saved: { language: "en" }, api: threadsApi, onLanguage: value => shown.push(value) });
  await assert.rejects(handlers["settings:set-language"]({ language: "zh" }), error => error.code === "language_save_unconfirmed");
  assert.equal(account, "zh");
  assert.equal(saved.language, "en");
  assert.deepEqual(shown, []);
  assert.equal(writes, 1);
  assert.equal(await page.refreshLanguage(), "zh");
  assert.equal(saved.language, "zh");
  assert.deepEqual(shown, ["zh"]);
  assert.equal(writes, 1);
});
});

coreGroup("settings-contract", () => {
/**
 * Mechanism tests for Settings invariants.
 * Each failure corresponds to a rule in docs/code-review-rules/rules.md (E18–E20).
 *
 * E18 — No "personal/team workspace" wording in user-facing strings
 * E19 — Each Settings description is at most 80 characters
 * E20 — Every web Settings key has a matching Mac Settings id
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const DESKTOP_UI_SRC = path.join(__dirname, "..", "ui", "src");
const WEB_NAV_FILE = path.join(REPO_ROOT, "ts", "packages", "uikit-components", "src", "workspace-navigation.ts");

// ─── E18: No "personal workspace" / "team workspace" in user-facing copy ────

/** Strip JS/TS line and block comments from source text. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, "");
}

const FORBIDDEN_PHRASES = [
  "personal workspace",
  "team workspace",
  "Switch to a team workspace",
];

function collectMjsFiles(dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...collectMjsFiles(full));
    else if (entry.name.endsWith(".mjs")) result.push(full);
  }
  return result;
}

test("E18 — no 'personal workspace' or 'team workspace' in user-facing Mac UI strings", () => {
  const mjsFiles = collectMjsFiles(DESKTOP_UI_SRC);
  const violations = [];
  for (const file of mjsFiles) {
    const src = stripComments(fs.readFileSync(file, "utf8"));
    for (const phrase of FORBIDDEN_PHRASES) {
      if (src.toLowerCase().includes(phrase.toLowerCase())) {
        violations.push({ file: path.relative(REPO_ROOT, file), phrase });
      }
    }
  }
  assert.deepEqual(violations, [], `Forbidden workspace wording found — replace with neutral copy (E18):\n${violations.map(v => `  ${v.file}: "${v.phrase}"`).join("\n")}`);
});

// ─── E19: Every SECTION detail string is at most 80 characters ──────────────

/** The Mac's own Settings rows (This Mac); the workspace rows are the web's, generated into web-app-copy.mjs. */
function loadMacSectionDetails() {
  const src = fs.readFileSync(path.join(DESKTOP_UI_SRC, "settings.mjs"), "utf8");
  const sectionsMatch = src.match(/export\s+const\s+SECTIONS\s*=\s*\[[\s\S]*?\n\];\s*\n/);
  if (!sectionsMatch) throw new Error("Could not find SECTIONS in settings.mjs");
  return [...sectionsMatch[0].matchAll(/\bdetail:\s*"([^"\\]*)"/g)].map((m) => m[1]);
}

/** Extract description strings from the SETTINGS const in workspace-navigation.ts (not DEVELOPER). */
function loadWebSettingsDescriptions() {
  const src = fs.readFileSync(WEB_NAV_FILE, "utf8");
  // Extract only the SETTINGS block (private const at line ~36)
  const settingsMatch = src.match(/(?:^|\n)const SETTINGS[^=]*=[\s\S]*?\n\];\s*\n/m);
  if (!settingsMatch) throw new Error("Could not find SETTINGS in workspace-navigation.ts");
  const block = settingsMatch[0];
  const descriptions = [];
  for (const m of block.matchAll(/\bdescription:\s*"([^"\\]*)"/g)) descriptions.push(m[1]);
  return descriptions;
}

test("E19 — each Mac Settings row description is at most 80 characters", () => {
  const details = loadMacSectionDetails();
  const over = details.filter((d) => d.length > 80);
  assert.deepEqual(over, [], `Mac Settings description(s) exceed 80 characters (E19):\n${over.map(d => `  ${d.length} chars: "${d}"`).join("\n")}`);
});

// desktop/ is also built on its own (the release and open-source repos copy only desktop/),
// where the web source is absent; the web side is then checked in the monorepo only.
const WEB_SOURCE = { skip: fs.existsSync(WEB_NAV_FILE) ? false : "web source not in this checkout" };

test("E19 — each web Settings row description is at most 80 characters", WEB_SOURCE, () => {
  const descriptions = loadWebSettingsDescriptions();
  const over = descriptions.filter((d) => d.length > 80);
  assert.deepEqual(over, [], `Web Settings description(s) exceed 80 characters (E19):\n${over.map(d => `  ${d.length} chars: "${d}"`).join("\n")}`);
});

// ─── E20: Every web Settings key opens a Mac Settings page ──────────────────

/** The Mac renames two web keys (settings.mjs SECTION_IDS); every other key is its own Mac id. */
function macIdsByWebKey() {
  const src = fs.readFileSync(path.join(DESKTOP_UI_SRC, "settings.mjs"), "utf8");
  const block = src.match(/const SECTION_IDS = \{([^}]*)\}/)?.[1];
  if (block === undefined) throw new Error("Could not find SECTION_IDS in settings.mjs");
  return Object.fromEntries([...block.matchAll(/"?([\w-]+)"?:\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]));
}

test("E20 — every web Settings key opens a page in Mac Settings", async () => {
  const { SETTINGS_SECTIONS } = await import(path.join(DESKTOP_UI_SRC, "web-app-copy.mjs"));
  const renames = macIdsByWebKey();
  const body = fs.readFileSync(path.join(DESKTOP_UI_SRC, "settings.mjs"), "utf8");
  const missing = SETTINGS_SECTIONS.flatMap((group) => group.items)
    .map(({ key }) => renames[key] ?? key)
    .filter((id) => !body.includes(`if (section === "${id}") return`));
  assert.deepEqual(missing, [], `Mac Settings has no page for: ${missing.join(", ")} (E20)`);
});
});

coreGroup("billing", () => {
const test = require("node:test");
const assert = require("node:assert/strict");

const { register, checkoutStep, usageQuery } = require("../src/main/billing");

const bases = { appBase: "https://agentsky.dev", consoleBase: "https://platform.agentsky.dev" };

function fakeApi(answer = () => ({})) {
  const calls = [];
  return { calls, request: async (method, path, body) => { calls.push({ method, path, body }); return answer(method, path, body); } };
}

function registered({ api = fakeApi(), checkout = async () => ({ type: "canceled" }) } = {}) {
  const handlers = {};
  const opened = [];
  register({
    handle: (channel, handler) => { handlers[channel] = handler; },
    api, authorized: (work) => work(),
    openCheckout: async (url, title) => { opened.push({ url, title }); return checkout(url); },
  });
  return { handlers, api, opened };
}

test("the payment window stays on Stripe and stops where Stripe sends the person back", () => {
  assert.deepEqual(checkoutStep("https://checkout.stripe.com/c/pay/cs_test_1#abc", bases), { type: "stay" });
  assert.deepEqual(checkoutStep("https://hooks.stripe.com/3d_secure", bases), { type: "stay" });
  assert.deepEqual(checkoutStep("https://agentsky.dev/api/billing/topup/return?session_id=cs_test_9", bases), { type: "paid", sessionId: "cs_test_9" });
  assert.deepEqual(checkoutStep("https://agentsky.dev/settings?tab=billing&topup=canceled", bases), { type: "canceled" });
  assert.deepEqual(checkoutStep("https://platform.agentsky.dev/api/billing/card-setup/done?session_id=cs_test_2", bases), { type: "card", outcome: "added" });
  assert.deepEqual(checkoutStep("https://platform.agentsky.dev/api/billing/card-setup/done?app=canceled", bases), { type: "card", outcome: "canceled" });
  assert.deepEqual(checkoutStep("https://platform.agentsky.dev/api/billing/card-setup/done?app=weird", bases), { type: "card", outcome: "error" });
});

test("anything that is not Stripe or a way back opens outside the payment window", () => {
  for (const address of ["http://checkout.stripe.com/x", "https://stripe.com.evil.example/", "https://evil.example/api/billing/topup/return?session_id=cs_1", "https://agentsky.dev/settings", "javascript:alert(1)", "not a url"]) {
    assert.deepEqual(checkoutStep(address, bases), { type: "outside" }, address);
  }
});

test("buying credit charges a saved card without a window, or confirms the payment Stripe returned", async () => {
  const charged = registered({ api: fakeApi(() => ({ charged: true, balanceUsd: 42.5 })) });
  assert.deepEqual(await charged.handlers["billing:top-up"]({ amountUsd: 20 }), { state: "success", amountUsd: 20, balanceUsd: 42.5 });
  assert.deepEqual(charged.opened, []);

  const paid = registered({
    api: fakeApi((_method, _path, body) => (body.sessionId ? { state: "success", amountUsd: 50 } : { url: "https://checkout.stripe.com/c/pay/cs_test_5" })),
    checkout: async () => ({ type: "paid", sessionId: "cs_test_5" }),
  });
  assert.deepEqual(await paid.handlers["billing:top-up"]({ amountUsd: 50 }), { state: "success", amountUsd: 50 });
  assert.deepEqual(paid.opened, [{ url: "https://checkout.stripe.com/c/pay/cs_test_5", title: "Add credits" }]);
  assert.deepEqual(paid.api.calls.map((call) => [call.path, call.body]), [["/consumer/billing/topup", { amountUsd: 50 }], ["/consumer/billing/topup", { sessionId: "cs_test_5" }]]);
});

test("a closed payment window charges nothing more, and an amount the web does not sell is refused before any call", async () => {
  const closed = registered({ api: fakeApi(() => ({ url: "https://checkout.stripe.com/c/pay/cs_test_6" })) });
  assert.deepEqual(await closed.handlers["billing:top-up"]({ amountUsd: 10 }), { state: "canceled" });
  assert.equal(closed.api.calls.length, 1);
  await assert.rejects(() => closed.handlers["billing:top-up"]({ amountUsd: 7 }), /amounts shown/);
  assert.equal(closed.api.calls.length, 1);
});

test("a confirmation the platform could not give is reported as unconfirmed, not as a failure to pay", async () => {
  const flaky = registered({
    api: fakeApi((_method, _path, body) => { if (body.sessionId) throw new Error("timeout"); return { url: "https://checkout.stripe.com/c/pay/cs_test_7" }; }),
    checkout: async () => ({ type: "paid", sessionId: "cs_test_7" }),
  });
  assert.deepEqual(await flaky.handlers["billing:top-up"]({ amountUsd: 10 }), { state: "error" });
});

test("a card is saved on Stripe's form in the payment window", async () => {
  const card = registered({ api: fakeApi(() => ({ url: "https://checkout.stripe.com/c/pay/cs_test_setup" })), checkout: async () => ({ type: "card", outcome: "added" }) });
  assert.deepEqual(await card.handlers["billing:add-card"]({}), { outcome: "added" });
  assert.deepEqual(card.api.calls, [{ method: "POST", path: "/billing/card-setup", body: {} }]);
  assert.deepEqual(card.opened, [{ url: "https://checkout.stripe.com/c/pay/cs_test_setup", title: "Add a card" }]);
});

test("auto top-up sends only its own fields, and usage only a well-formed range", async () => {
  const { handlers, api } = registered();
  await handlers["billing:auto-topup"]({ enabled: false, thresholdUsd: 10, userId: "someone" });
  assert.deepEqual(api.calls[0], { method: "PATCH", path: "/billing/auto-topup", body: { enabled: false, threshold_usd: 10 } });
  await handlers["billing:usage"]({ from: "2026-10-01", groupBy: "kind" });
  await handlers["billing:account"]();
  assert.deepEqual(api.calls.slice(1).map((call) => call.path), ["/billing/usage?from=2026-10-01&group_by=kind", "/consumer/billing/account"]);
  assert.equal(usageQuery({ from: "2026-10-01", to: "2026-10-20", groupBy: "kind", source: "session" }), "?from=2026-10-01&to=2026-10-20&group_by=kind&source=session");
  assert.equal(usageQuery({ from: "yesterday", groupBy: "everything", source: "x" }), "");
});

// One billing read: the first run, Settings › Billing, the account menu and the composer's credit notice all show the
// consumer app's balance, so they cannot disagree the way the platform and consumer numbers used to.
test("every billing reader shows the same balance from one read", async () => {
  const { readBilling } = require("../src/main/billing");
  const wallet = (consumer) => fakeApi((_method, path) => (path === "/consumer/billing" ? consumer() : { balance_usd: "7.5", card_on_file: true }));
  const api = wallet(() => ({ balanceUsd: 19.25 }));
  assert.deepEqual(await readBilling({ api }), { balanceUsd: 19.25, cardOnFile: true });
  assert.deepEqual(await readBilling({ api, card: false }), { balanceUsd: 19.25, spendableUsd: 19.25 });
  assert.deepEqual(api.calls.map((call) => call.path), ["/consumer/billing", "/billing", "/consumer/billing"]);
  assert.deepEqual(await readBilling({ api: wallet(() => ({ balanceUsd: 19.25, spendableUsd: 0 })), card: false }), { balanceUsd: 19.25, spendableUsd: 0 }, "a held bonus is not spendable");
  assert.deepEqual(await readBilling({ api: wallet(() => { throw new Error("offline"); }) }), { balanceUsd: 7.5, cardOnFile: true }, "the platform's balance stands in");
  await assert.rejects(readBilling({ api: wallet(() => { throw Object.assign(new Error("signed out"), { status: 401 }); }) }), { status: 401 });
  const source = ["settings-handlers.js", "transcript.js"].map((name) => require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "src", "main", name), "utf8")).join("\n");
  assert.doesNotMatch(source, /request\("GET", "\/billing"\)/, "read billing through readBilling, not a request of its own");
});

test("Export CSV saves the platform's own usage export for the range and source shown, streamed to the chosen file", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { saveUsageExport, exportQuery } = require("../src/main/billing");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "usage-export-"));
  t_cleanup.push(() => fs.rmSync(directory, { recursive: true, force: true }));
  const asked = [];
  const fetched = [];
  const csv = "date,source,calls,billed_cost_usd\n2026-10-01,session,3,0.42\n";
  const api = {
    apiBase: "https://api.agentsky.dev/v1",
    headers: (extra) => ({ authorization: "Bearer t", ...extra }),
    fetch: async (url, init) => { fetched.push([url, init.headers.accept]); return new Response(csv, { status: 200, headers: { "content-type": "text/csv" } }); },
  };
  const target = path.join(directory, "usage.csv");
  const saved = await saveUsageExport({ api, range: { from: "2026-10-01", to: "2026-10-31", source: "session", groupBy: "kind" }, choose: async (name) => { asked.push(name); return target; } });
  assert.equal(saved, target);
  assert.deepEqual(asked, ["agentsky-usage-2026-10-01-2026-10-31.csv"]);
  assert.deepEqual(fetched, [["https://api.agentsky.dev/v1/billing/usage/export?from=2026-10-01&to=2026-10-31&source=session&format=csv", "text/csv"]]);
  assert.equal(fs.readFileSync(target, "utf8"), csv);
  assert.equal(exportQuery({ from: "bad", source: "everything" }), "?format=csv");

  fetched.length = 0;
  assert.equal(await saveUsageExport({ api, range: {}, choose: async () => null }), null);
  assert.equal(fetched.length, 0, "a cancelled save downloads nothing");

  const refused = { ...api, fetch: async () => new Response(JSON.stringify({ error: { code: "invalid_request", message: "the range is longer than 366 days" } }), { status: 400 }) };
  await assert.rejects(saveUsageExport({ api: refused, range: {}, choose: async () => target }), /longer than 366 days/);
});

test("the usage export is registered behind sign-in and answers where it saved", async () => {
  const { register } = require("../src/main/billing");
  const handlers = new Map();
  const api = { apiBase: "https://api.agentsky.dev/v1", headers: () => ({}), fetch: async () => new Response("a,b\n", { status: 200 }), request: async () => ({}) };
  register({ handle: (name, fn) => handlers.set(name, fn), api, authorized: (work) => work(), openCheckout: async () => ({}), chooseSaveFile: async () => null });
  assert.deepEqual(await handlers.get("billing:export-usage")({ from: "2026-10-01", to: "2026-10-31" }), { saved: null });
});

const t_cleanup = [];
test.after(() => t_cleanup.forEach((clean) => clean()));
});

coreGroup("agent-permissions", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { register } = require("../src/main/agents");

function agentHandlers(agent) {
  const handlers = new Map();
  const sent = [];
  const api = { token: () => "ast_test", request: async (method, path, body) => {
    sent.push([method, path, body]);
    return method === "GET" && path.startsWith("/agents/") ? { agent } : { permissions: [] };
  } };
  register({ handle: (name, fn) => handlers.set(name, fn), api, authorized: (work) => work(), confirm: async () => false, openOutside: () => {}, appBase: "", timezone: () => "UTC" });
  return { handlers, sent };
}

test("an agent's permissions are read for that agent from GET /permissions", async () => {
  const { handlers, sent } = agentHandlers(null);
  await handlers.get("agents:permissions")({ id: "agent_1" });
  assert.deepEqual(sent, [["GET", "/permissions?agent=agent_1", undefined]]);
});

test("setting one rewrites the agent's own list at its version, and the workspace setting drops it", async () => {
  const agent = { version: 7, permissions: [{ target: "tool.create_api_key", permission: "deny" }, { target: "tool.buy_credit", permission: "ask" }] };
  const loosened = agentHandlers(agent);
  await loosened.handlers.get("agents:set-permission")({ id: "agent_1", target: "tool.buy_credit", permission: "allow" });
  assert.deepEqual(loosened.sent.at(-1), ["PATCH", "/agents/agent_1", { expectedVersion: 7, permissions: [{ target: "tool.create_api_key", permission: "deny" }, { target: "tool.buy_credit", permission: "allow" }] }]);
  const inherited = agentHandlers(agent);
  await inherited.handlers.get("agents:set-permission")({ id: "agent_1", target: "tool.create_api_key", permission: null });
  assert.deepEqual(inherited.sent.at(-1), ["PATCH", "/agents/agent_1", { expectedVersion: 7, permissions: [{ target: "tool.buy_credit", permission: "ask" }] }]);
});

test("a change that is not a setting is refused before anything is sent", async () => {
  const { handlers, sent } = agentHandlers({ version: 1, permissions: [] });
  for (const payload of [{ id: "agent_1", target: "plugin:acme/x", permission: "allow" }, { id: "agent_1", target: "tool.buy_credit", permission: "always" }, { id: "", target: "tool.buy_credit", permission: "ask" }]) {
    await assert.rejects(handlers.get("agents:set-permission")(payload), /That is not a setting/);
  }
  assert.deepEqual(sent, []);
});
});

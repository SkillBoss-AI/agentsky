"use strict";
const test = require("node:test");
const { registerForTest } = require("./fixtures/meetings-host");
const assert = require("node:assert/strict");
const { LocalRunRegistry } = require("../src/main/local-run-registry");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
const { TOOLS } = require("../src/main/local-tools/device-control-tools");
function fixture() {
  let live = true;
  const auth = { ownerId: "owner", machineId: "mac_fixture", machineWorkspaceId: "enrollment", workspaceId: "workspace", workspace: "bound" };
  const saved = { token: "fixture-token", userId: "owner" };
  const writes = [];
  const no = () => ({});
  let reminderState = {};
  const reminders = new (require("../src/main/reminders").Reminders)({ store: { read: () => reminderState, write: (patch) => { reminderState = { ...reminderState, ...patch }; } }, notify: () => true, now: () => 1000000 });
  const context = { require: require("node:module").createRequire(path.join(__dirname, "../src/main/index.js")), fs, path, os: require("node:os"), api: {}, authGeneration: 1, authStore: { read: () => saved }, thisMac: { link: { authorization: auth }, showBrowser: no }, hostFunctions: {} };
  for (const name of ["configureMeetings", "enrollDeviceSpeaker", "forgetDeviceSpeaker", "configurePlugin", "configureNotifications", "configureDictationVoice", "downloadSpeechModel", "cancelSpeechDownload", "deleteSpeechModel", "configureDictationLanguage", "relaunchApp", "openAppWindow", "meetingNotesState", "pluginsStatus", "notifyPrefs", "dictationVoice", "listInputs", "dictationLanguage", "openOutside", "screenState", "permissionState", "setupState", "defaultLocalFolder"]) context[name] = no;
  const { meetings } = registerForTest({ speakerStore: { speakers: () => [{ id: "speaker", name: "Fixture", vector: [1, 2] }] } });
  context.meetings = { state: no, configure: no, device: { ...meetings.device, enrollSpeaker: no, forgetSpeaker: no } };
  Object.assign(context, {
    openView() {}, activeLocalRuns: new LocalRunRegistry(), pendingLocalStarts: new Map(), sendToPage() {}, localChats: { listChats: () => [] },
    pageView: require("../src/main/native-entry").pageView,
    requireExternalOpen: require("../src/main/external-browser").requireExternalOpen,
    openOutside: async () => ({ opened: true }),
    requireReminders: () => reminders,
    wechatReader: { locate: async () => ({ access: null, accounts: [] }), configure: (patch, options) => { writes.push({ patch, options }); return { committed: true, receipt: { status: "configured" } }; }, forget: () => ({ committed: true, receipt: { status: "keys_removed", removed: 2 } }) },
    localAccounts: { list: () => [], mode: () => "auto", setMode: (mode) => { writes.push({ accountMode: mode }); return { mode }; }, add: async () => ({ id: "acct_1" }), remove: async () => ({ removed: true }) },
    setChatAccount: (chatId, accountId) => { writes.push({ chatId, accountId }); return { chatId, accountId }; },
    localSync: { configure: (patch) => { writes.push(patch); return patch; } }, driveUploads: { retry: no, retryAll: no, cancel: no, cancelAll: no }, app: { getVersion: () => "fixture", getPath: () => "/fixture" }, globalShortcut: { isRegistered: () => false }, QUICK_ASK_SHORTCUT: "fixture", apiBase: "https://api.invalid", appBase: "https://app.invalid",
    updates: { ready: () => false, state: () => ({ ready: null, restarting: false, failure: null }), restartToInstall: no }, browserTabs: { command: no, close: no }, artifactPreview: { reload: no }, appAccess: { list: () => [] }, settings: { read: () => ({}) }, folderFinder: { warm: no }, localRepos: { recordingStates: () => [] },
    settingsPage: Object.fromEntries(["openWeb", "getLanguage", "setLanguage", "getAppearance", "setAppearance", "getAccent", "setAccent", "getMacOnlyMode", "setMacOnlyMode", "getCloudWhenNeeded", "setCloudWhenNeeded"].map((name) => [name, no])),
    macStatus: () => ({ status: "online", machineId: "mac_fixture", mounts: [{ id: "mount", mcp_url: "https://secret-token.example", root: "/private/path" }], pending: [{ token: "secret" }] }),
  });
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("async function removeLocalAccount("), source.indexOf('handle("localAccounts:list"')), context);
  vm.runInContext(source.slice(source.indexOf("function assertDeviceCurrent("), source.indexOf("const hostFunctions = {")) + "\n" + source.slice(source.indexOf("function deviceOwner("), source.indexOf('\ndictation.on("end"')), context);
  context.deviceDictation = { start: no, stop: no, cancel: no, read: no };
  const bindingStart = source.indexOf("Object.assign(hostFunctions.deviceControls, {");
  vm.runInContext(source.slice(bindingStart, source.indexOf("\n});", bindingStart) + 4), context);
  const opts = { authorization: auth, isCurrent: () => live, pathAllowed: () => true, folderRoots: ["/fixture"], destinationAllowed: (workspace) => workspace === "bound" };
  return { owners: context.hostFunctions.deviceControls, context, opts, saved, auth, writes, reminders, revoke: () => { live = false; } };
}
test("all advertised device operations bind actual main owners and stop before effects after revocation", () => {
  const f = fixture(); f.revoke();
  for (const entry of Object.values(TOOLS)) {
    assert.equal(typeof f.owners[entry.owner], "function", entry.owner);
    assert.throws(() => f.owners[entry.owner]({}, f.opts), (error) => error.code === "required_action", entry.owner);
  }
  assert.equal(f.writes.length, 0);
});

test("device external/setup navigation awaits the real browser owner and returns refusals through the host tool", async () => {
  const { createExternalOpener } = require("../src/main/external-browser");
  const { run } = require("../src/main/local-tools/device-control-tools");
  for (const [tool, args] of [["device_open_external", { url: "https://example.test/" }], ["device_open_setup_site", {}]]) {
    const f = fixture();
    let finish, calls = 0;
    f.context.openOutside = createExternalOpener({ openExternal: () => { calls++; return new Promise((resolve, reject) => { finish = { resolve, reject }; }); } });
    const host = { deviceControls: f.owners };
    let settled = false;
    const attempt = run(tool, args, host, f.opts).finally(() => { settled = true; });
    const refused = assert.rejects(attempt, error => error.code === "browser_open_failed");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    finish.reject(Error("synthetic OS refusal"));
    await refused;
    const retry = run(tool, args, host, f.opts);
    finish.resolve();
    assert.equal(await retry, undefined);
    assert.equal(calls, 2);
  }
});

test("the device Settings tool invokes the same allowlisted async Settings owner", async () => {
  const f = fixture();
  const { createExternalOpener } = require("../src/main/external-browser");
  const { run } = require("../src/main/local-tools/device-control-tools");
  let accept = false, calls = 0;
  f.context.settingsPage = require("../src/main/settings-handlers").register({
    handle() {}, api: { token: () => f.saved.token }, authorized: fn => fn(), dialog: {},
    window: () => null, nativeTheme: {}, store: () => ({ read: () => ({}) }), appBase: "https://example.test", consoleBase: "https://console.example.test",
    openOutside: createExternalOpener({ openExternal: async () => { calls++; if (!accept) throw Error("synthetic OS refusal"); } }),
  });
  const host = { deviceControls: f.owners };
  await assert.rejects(run("device_open_settings_page", { page: "api-keys" }, host, f.opts), error => error.code === "browser_open_failed");
  accept = true;
  assert.deepEqual(await run("device_open_settings_page", { page: "api-keys" }, host, f.opts), { opened: true });
  await assert.rejects(run("device_open_settings_page", { page: "https://example.test" }, host, f.opts));
  assert.equal(calls, 2, "an arbitrary page never reaches the OS");
});
test("the WeChat owner receives fixed credentials and preserves its truthful committed receipt", () => {
  const f = fixture(); assert.equal(f.owners.configureWechat({ enabled: true }, f.opts).committed, true);
  assert.equal(f.writes[0].options.context.workspace, "bound");
  assert.equal(f.writes[0].options.context.bearerToken, "fixture-token");
  assert.equal(f.owners.forgetWechat({}, f.opts).receipt.removed, 2);
  f.saved.token = "next-token"; assert.equal(f.writes[0].options.isCurrent(), false);
});
test("Terminal's implicit destination is fixed; an outside destination cannot mutate sync", () => {
  const f = fixture(); assert.equal(f.owners.configureLocalSync({ terminal: true }, f.opts).terminalWorkspace, "bound");
  assert.throws(() => f.owners.configureLocalSync({ terminalWorkspace: "other" }, f.opts), /outside/); assert.equal(f.writes.length, 1);
});
test("agent status strips mount bearer URLs, private root paths, pending secrets and biometric vectors", () => {
  const f = fixture(); assert.doesNotMatch(JSON.stringify(f.owners.macStatus({}, f.opts)), /secret|private\/path|mcp_url|pending/);
  assert.equal(JSON.stringify(f.owners.listSpeakers({}, f.opts)), '[{"id":"speaker","name":"Fixture"}]');
});
test("caller arguments cannot replace the independent relay identity", () => {
  const f = fixture(); assert.throws(() => f.owners.configureWechat({ enabled: true, authorization: f.auth }, { ...f.opts, authorization: { ...f.auth, ownerId: "attacker" } }), /identity changed/); assert.equal(f.writes.length, 0);
});


test("every exact injected device owner actually executes its binding on isolated services or refuses before sensitive IO", async () => {
  const f = fixture();
  const snoozable = f.reminders.create({ title: "QA snoozable", everyMinutes: 60 });
  const input = {
    localAccounts: { agent: "claude_code" }, setLocalAccountMode: { mode: "ask" }, setChatLocalAccount: { chatId: "c1", accountId: "default" }, addLocalAccount: { agent: "claude_code", label: "Work" }, removeLocalAccount: { agent: "claude_code", id: "acct_1" },
    configureMeetings: { enabled: false }, enrollSpeaker: { id: "speaker", name: "Fixture", voiceIndex: { voice: 1 }, noteFile: "/fixture/note" }, forgetSpeaker: { id: "speaker" },
    configureWechat: { enabled: false }, importWechatKeys: { file: "/fixture/keys.json" }, configurePlugin: { id: "meetings", enabled: false }, configureNotifications: { finished: "never" },
    configureDictationVoice: { engine: "apple" }, downloadSpeechModel: { id: "fixture" }, cancelSpeechDownload: { id: "fixture" }, deleteSpeechModel: { id: "fixture" }, configureDictationLanguage: { language: "auto" },
    configureLocalSync: { terminal: false }, retryUpload: { key: "fixture" }, cancelUpload: { key: "fixture" }, saveOfficeDraft: { office: "fixture", kind: "word", filePath: "/fixture/output.docx" },
    openDocument: { artifactId: "fixture" }, openPage: { page: "files" }, selectWorkspace: { slug: "" }, panel: { action: "open" },
    openWindow: { view: "new" }, openExternal: { url: "https://example.invalid" }, openSettingsPage: { page: "help" }, showBrowser: { id: "fixture" }, browserCommand: { tabId: "fixture", command: "reload" }, closeBrowserTab: { tabId: "fixture" },
    setInterfaceLanguage: { language: "zh" }, setAppearance: { appearance: "system" }, setAccent: { accent: "blue" }, setMacOnlyMode: { on: true }, setCloudWhenNeeded: { on: false },
    startDictation: { id: "fixture" }, stopDictation: { id: "fixture" }, cancelDictation: { id: "fixture" }, dictationResult: { id: "fixture" },
    createReminder: { title: "QA", every_minutes: 60, enabled: false }, updateReminder: { id: "water", enabled: false }, deleteReminder: { id: "water" }, testReminder: { id: "water" }, snoozeReminder: { id: snoozable.id }, pauseReminders: { minutes: 0 },
  };
  for (const entry of Object.values(TOOLS)) {
    if (entry.owner === "skipCall") continue;
    if (["importWechatKeys", "saveOfficeDraft", "restartToUpdate", "relaunch"].includes(entry.owner)) {
      await assert.rejects(Promise.resolve().then(() => f.owners[entry.owner](input[entry.owner], { ...f.opts, pathAllowed: () => false })), (error) => error.code === "required_action", entry.owner);
    } else {
      const result = await f.owners[entry.owner](input[entry.owner] ?? {}, f.opts);
      if (["openExternal", "openSetupSite"].includes(entry.owner)) assert.equal(result, undefined, entry.owner);
      else assert.notEqual(result, undefined, entry.owner);
    }
  }
});

test("delegated reminder writes and the UI scheduler share one store and stop after revocation", async () => {
  const f = fixture();
  const device = require("../src/main/local-tools/device-control-tools");
  for (const action of ["list_reminders", "create_reminder", "update_reminder", "delete_reminder", "snooze_reminder", "test_reminder", "pause_reminders"]) assert.ok(device.TOOLS[`device_${action}`], action);
  const host = { deviceControls: f.owners };
  const refused = await require("../src/main/local-tools/host-tools").callTool("device_create_reminder", { title: "No permission", every_minutes: 60, enabled: false }, { host, confirm: () => assert.fail("device administration cannot fall back to a click") });
  assert.equal(refused.isError, true);
  assert.equal(f.reminders.list().reminders.length, 3);
  const created = await device.run("device_create_reminder", { title: "QA same reminder", every_minutes: 60, enabled: false }, host, f.opts);
  assert.equal(created.enabled, false);
  assert.equal(created.nextAt, null);
  assert.equal(f.reminders.list().reminders.find(({ id }) => id === created.id).title, created.title);
  await device.run("device_update_reminder", { id: created.id, title: "QA updated", enabled: false }, host, f.opts);
  assert.equal(f.reminders.list().reminders.find(({ id }) => id === created.id).title, "QA updated");
  const paused = await device.run("device_pause_reminders", { minutes: 10 }, host, f.opts);
  assert.equal(paused.pausedUntil, 1600000);
  await device.run("device_delete_reminder", { id: created.id }, host, f.opts);
  assert.equal(f.reminders.list().reminders.some(({ id }) => id === created.id), false);
  const before = JSON.stringify(f.reminders.list());
  f.revoke();
  await assert.rejects(device.run("device_create_reminder", { title: "No write", every_minutes: 60, enabled: false }, host, f.opts), /authorization changed/);
  assert.equal(JSON.stringify(f.reminders.list()), before);
});

test("WeChat import securely reads the authorized original and admits only its exact private staged file to the canonical key owner", async (t) => {
  const os = require("node:os");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "device-key-owner-fixture-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const original = path.join(directory, "keys.json");
  fs.writeFileSync(original, '{"fixture":"no-real-keys"}', { mode: 0o600 });
  const f = fixture(); let staged;
  f.context.wechatReader.importKeys = async (file, options) => {
    staged = file;
    assert.notEqual(file, original);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(file, "utf8"), fs.readFileSync(original, "utf8"));
    assert.equal(options.pathAllowed(file), true);
    assert.equal(options.pathAllowed(original), false);
    assert.equal(options.pathAllowed(path.join(path.dirname(file), "other.json")), false);
    return { committed: true, receipt: { status: "keys_imported", imported: 1 } };
  };
  const result = await f.owners.importWechatKeys({ file: original }, { ...f.opts, folderRoots: [directory], pathAllowed: (file) => file === directory || file.startsWith(`${directory}/`) });
  assert.equal(result.receipt.imported, 1);
  assert.equal(fs.existsSync(staged), false);
  assert.equal(fs.readFileSync(original, "utf8"), '{"fixture":"no-real-keys"}');
});

test("Office saves use the real authorized root descriptor and canonical writer, with explicit replacement only", async (t) => {
  const os = require("node:os"); const directory = fs.mkdtempSync(path.join(os.tmpdir(), "device-office-owner-fixture-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const f = fixture(); const filePath = path.join(directory, "fixture.docx");
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00]);
  const options = { ...f.opts, folderRoots: [directory], pathAllowed: (file) => file === directory || file.startsWith(`${directory}/`) };
  const input = { filePath, office: bytes.toString("base64"), kind: "word" };
  const saved = await f.owners.saveOfficeDraft(input, options);
  assert.equal(saved.committed, true); assert.equal(saved.saved, filePath); assert.deepEqual(fs.readFileSync(filePath), bytes);
  await assert.rejects(f.owners.saveOfficeDraft(input, options), /already exists/);
  const replacement = Buffer.from([0x50, 0x4b, 0xff, 0xfe]);
  await f.owners.saveOfficeDraft({ ...input, office: replacement.toString("base64"), replaceExisting: true }, options);
  assert.deepEqual(fs.readFileSync(filePath), replacement);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "device-office-outside-fixture-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.symlinkSync(outside, path.join(directory, "escape"));
  await assert.rejects(f.owners.saveOfficeDraft({ ...input, filePath: path.join(directory, "escape", "blocked.docx") }, options), /symbolic|symlink|link|folder|directory/i);
  assert.equal(fs.existsSync(path.join(outside, "blocked.docx")), false);
});

test("queue cancellation and renewed retries carry the same immutable authority and API context as admission", async () => {
  const f = fixture(); const calls = [];
  for (const name of ["retry", "retryAll", "cancel", "cancelAll"]) f.context.driveUploads[name] = (...args) => { calls.push([name, args.at(-1)]); return { committed: true, receipt: { status: name } }; };
  await f.owners.retryUpload({ key: "fixture" }, f.opts); await f.owners.retryUploads({}, f.opts);
  await f.owners.cancelUpload({ key: "fixture" }, f.opts); await f.owners.cancelUploads({}, f.opts);
  assert.equal(calls.length, 4);
  for (const [name, options] of calls) { assert.equal(options.authorization, f.auth, name); assert.equal(options.context.workspace, "bound", name); assert.equal(options.context.bearerToken, "fixture-token", name); }
});

test("delegated Snooze uses the actual native owner and refuses invalid, foreign and revoked requests", async () => {
  const f = fixture(), tools = require("../src/main/local-tools/host-tools");
  f.reminders.update("water", { enabled: true }); f.reminders.update("stand", { enabled: true });
  const before = f.reminders.list(), host = { deviceControls: f.owners };
  const context = { host, confirm: () => assert.fail("a delegated Snooze does not ask for another click"), authorize: async () => ({ ...f.opts, current: f.opts.isCurrent }) };
  const result = await tools.callTool("device_snooze_reminder", { id: "water" }, context);
  assert.notEqual(result.isError, true); const receipt = JSON.parse(result.content[0].text);
  assert.equal(receipt.id, "water"); assert.equal(f.reminders.read().items.find(item => item.id === "water").nextAt, 1600000); assert.equal(receipt.nextAt, f.reminders.list().reminders.find(item => item.id === "water").nextAt); assert.equal(receipt.everyMinutes, 60); assert.equal(receipt.committed, true);
  assert.deepEqual(f.reminders.list().reminders.find(item => item.id === "stand"), before.reminders.find(item => item.id === "stand"));
  const saved = JSON.stringify(f.reminders.list());
  for (const args of [{}, { id: "" }, { id: "missing" }, { id: "eyes" }, { id: "water", every_minutes: 5 }]) {
    assert.equal((await tools.callTool("device_snooze_reminder", args, context)).isError, true);
    assert.equal(JSON.stringify(f.reminders.list()), saved);
  }
  const foreign = { ...context, authorize: async () => ({ ...f.opts, current: f.opts.isCurrent, authorization: { ...f.auth, ownerId: "other" } }) };
  assert.equal((await tools.callTool("device_snooze_reminder", { id: "water" }, foreign)).isError, true);
  f.revoke(); assert.equal((await tools.callTool("device_snooze_reminder", { id: "water" }, context)).isError, true);
  assert.equal(JSON.stringify(f.reminders.list()), saved);
});

const { WechatReader } = require("../src/main/closed-features");

function wechatFixture(t) {
  const f = fixture();
  const dataDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "wechat-sweep-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const reader = new WechatReader({
    dataDir, helperBin: process.execPath, user: () => "owner", workspace: () => "sidebar",
    api: { token: () => f.saved.token, request: async () => ({}) },
    settings: { read: () => ({ wechat: { enabled: true, allowlist: ["chat_1"] } }), write: () => {} },
    timers: { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {} },
  });
  reader.state.scope = { user: "owner", workspace: "bound", source: "device_configuration" };
  reader.state.lastSentAt = "2026-11-15T00:00:00.000Z";
  reader.running = true;
  const passes = [];
  reader.pass = async (operation) => { operation.check(); passes.push(operation.context.workspace); };
  f.context.wechatReader = reader;
  const { callTool } = require("../src/main/local-tools/host-tools");
  const host = { pluginOn: async () => true, wechat: () => reader, wechatSweepNow: f.context.hostFunctions.wechatSweepNow };
  const call = (authorization) => callTool("wechat_sweep_now", {}, {
    host, confirm: async () => false,
    authorize: async () => ({ authorization, current: () => true, sameOwner: () => true, destinationAllowed: (workspace) => workspace === authorization.workspace }),
  });
  return { f, reader, passes, call };
}

test("an agent's wechat_sweep_now runs for the reader's own workspace through the device relay", { skip: !WechatReader && require("./support/closed-features").SKIP_WITHOUT }, async (t) => {
  const { f, reader, passes, call } = wechatFixture(t);
  const answer = await call(f.auth);
  assert.equal(answer.isError, undefined, answer.content[0].text);
  assert.deepEqual(passes, ["bound"]);
  assert.equal(reader.status().lastError, null);
});

test("an agent's wechat_sweep_now for another workspace is refused, says why, and leaves the reader's status alone", { skip: !WechatReader && require("./support/closed-features").SKIP_WITHOUT }, async (t) => {
  const { f, reader, passes, call } = wechatFixture(t);
  const before = JSON.stringify(reader.status());
  const answer = await call({ ...f.auth, workspace: "other" });
  assert.equal(answer.isError, true);
  const { error } = JSON.parse(answer.content[0].text);
  assert.equal(error.code, "required_action");
  assert.match(error.message, /sends to workspace bound, but this request is authorized for other/);
  assert.deepEqual(passes, []);
  assert.equal(JSON.stringify(reader.status()), before);
});

test("a background WeChat pass cut short by a settings change is not recorded as the reader's error", { skip: !WechatReader && require("./support/closed-features").SKIP_WITHOUT }, async (t) => {
  const { reader } = wechatFixture(t);
  let release;
  reader.pass = async (operation) => { await new Promise((resolve) => { release = resolve; }); operation.check(); };
  const pending = reader.sweep();
  await new Promise((resolve) => setImmediate(resolve));
  reader.configurationGeneration += 1;
  release();
  await pending;
  assert.equal(reader.status().lastError, null);
});

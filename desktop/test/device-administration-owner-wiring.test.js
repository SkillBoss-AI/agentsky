"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../src/main/index.js"), "utf8");
const tools = require("../src/main/local-tools/device-control-tools");
const png = Buffer.from([137,80,78,71,13,10,26,10,0,0]);
const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
function between(start, end) { const from = source.indexOf(start); assert.ok(from >= 0, start); const to = source.indexOf(end, from); assert.ok(to > from, end); return source.slice(from, to); }
function fixture() {
  let live = true; let settings = {}; const effects = [];
  const auth = { ownerId: "owner", machineId: "mac_fixture", machineWorkspaceId: "enrollment", workspaceId: "operation-B", workspace: "bound-B", authority: "owner-administration", administrationWorkspaces: ["bound-B", "other-C", null] };
  const saved = { userId: "owner", token: "fixture-token" };
  const no = () => ({});
  const c = { linkWatch: { stop() {} }, Buffer, fs, path, os, Object, crypto: require("node:crypto"), require: require("node:module").createRequire(path.join(__dirname, "../src/main/index.js")), authGeneration: 1,
    authStore: { read: () => saved }, thisMac: { link: { authorization: auth }, revokeOwnRegistration: async () => { effects.push(["revoke-own-registration"]); return { status: "confirmed" }; } }, hostFunctions: {}, handle: no,
    settings: { read: () => settings, write: (patch) => { settings = { ...settings, ...patch }; effects.push(["settings", patch]); } },
    appAccess: { configure: (patch) => { effects.push(["app", patch]); return patch; } },
    screenApps: { remove: (id) => effects.push(["screen", id]) }, chromeSites: { remove: (id) => effects.push(["chrome", id]) },
    macOnly: () => false, diskLevel: () => ({ full: false }),
    cliInstaller: { prepare: options => { effects.push(["prepare", options]); return { status: "checking", engines: [] }; } },
    screenState: () => ({ allowed: settings.screenReach === true }), setupState: () => ({ files: settings.files }),
    setScreenReach: async (allowed) => { effects.push(["reach", allowed]); },
    authAttempt: 0, keyLogin: { abort: () => effects.push(["abort"]) }, login: { cancel: () => effects.push(["cancel"]) }, sendToPage: no,
    authState: () => ({ signedIn: true, email: "fixture@example.invalid", userId: saved.userId, signingIn: false, token: "must-not-leak" }),
    signOutWithRevocation: async () => effects.push(["sign_out"]), api: {}, signOut: no,
    planSignIn: { available: () => ({ providers: ["openai"] }), cancel: (provider) => { effects.push(["cancel-plan", provider]); return true; } },
    relaunchApp: () => effects.push(["relaunch"]), updates: { ready: () => true, restartToInstall: () => effects.push(["restart_to_update"]) },
    localSync: { configure: (patch, options) => { effects.push(["local-sync", patch, options]); return patch; } },
    legacyDraftRecovery: { list: (input, options) => { effects.push(["legacy-list", input, options]); return { drafts: [{ id: "a".repeat(64) }] }; }, adopt: (input, options) => { effects.push(["legacy-adopt", input, options]); return { committed: true, receipt: { status: "adopted", id: input.id } }; } },
  };
  for (const name of ["configureMeetings", "enrollDeviceSpeaker", "forgetDeviceSpeaker", "configurePlugin", "configureNotifications", "configureDictationVoice", "downloadSpeechModel", "cancelSpeechDownload", "deleteSpeechModel", "configureDictationLanguage", "openAppWindow"]) c[name] = no;
  c.meetings = { state: no, configure: c.configureMeetings, device: { speakers: no, enrollSpeaker: c.enrollDeviceSpeaker, forgetSpeaker: c.forgetDeviceSpeaker, skipCall: no } };
  vm.createContext(c);
  vm.runInContext(between("function assertDeviceCurrent(", "const hostFunctions = {"), c);
  vm.runInContext(between("function prepareLocalAgents(", "const notifications = "), c);
  // Actual shared native UI owners, not substitutes for device bindings.
  for (const [start, end] of [["function configureDeviceAppAccess(", 'handle("thisMac:folder-block"'], ["function forgetDeviceScreenApp(", "async function setScreenReach("], ["async function configureDeviceScreenReach(", 'handle("thisMac:screen-allow"'], ["function configureDeviceSetupFiles(", 'handle("setup:allow-files"'], ["function cancelDeviceSignIn(", 'handle("auth:sign-out", signOutApp);']]) vm.runInContext(between(start, end), c);
  vm.runInContext(between("function deviceOwner(", '\ndictation.on("end"'), c);
  vm.runInContext("var saveChart = " + between("  saveChart: async (bytes", "  timezone: () => timezone(),").trim().replace(/^saveChart: /, "").replace(/,$/, "") + ";", c);
  c.agentsPage = require("../src/main/agents").register({ handle: no, captureChart: async (rect) => { effects.push(["capture", rect]); return dataUrl; }, saveChart: c.saveChart });
  const adminStart = source.indexOf("Object.assign(hostFunctions.deviceControls, {", source.indexOf('handle("app:legacy-recovery-reply"'));
  vm.runInContext(source.slice(adminStart, source.indexOf('\nipcMain.on("dictation:start"', adminStart)), c);
  const request = (operation, args = {}, authorization = auth) => c.administerDevice({ method: "POST", path: `/device/administration/${operation}`, body: JSON.stringify({ arguments: args, request_id: "fixture_request_123456" }) }, authorization, { isCurrent: () => live });
  return { c, auth, saved, effects, request, revoke: () => { live = false; } };
}
test("all 20 administration entries invoke the actual injected native bindings or closed lifecycle admission", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "admin-owner-fixture-"))); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = fixture(); const args = {
    device_configure_app_access: { app: "mail", blocked: true }, device_configure_blocked_folder: { path: dir, blocked: true },
    device_configure_screen_reach: { allowed: false }, device_forget_screen_app: { bundleId: "example.fixture" }, device_forget_chrome_site: { origin: "https://example.invalid" },
    device_configure_setup_files: { allow: false }, device_cancel_plan_sign_in: { provider: "openai" },
    device_capture_arena_chart: { rect: { x: 0, y: 0, width: 12, height: 14 } }, device_save_arena_chart: { dataUrl, filePath: path.join(dir, "chart.png") },
    device_configure_local_sync: { terminal: true }, legacy_drafts_adopt: { id: "a".repeat(64) },
  };
  assert.equal(Object.keys(tools.ADMINISTRATION_TOOLS).length, 20);
  for (const name of Object.keys(tools.ADMINISTRATION_TOOLS)) {
    const result = await f.request(name, args[name] ?? {}); assert.ok(result, name);
    if (tools.ADMINISTRATION_TOOLS[name].afterAcknowledgement) assert.equal(result.value.completion, "pending", name);
  }
  assert.deepEqual(fs.readFileSync(path.join(dir, "chart.png")), png);
  const sync = f.effects.find(([name]) => name === "local-sync"); assert.equal(sync[1].terminalWorkspace, "bound-B"); assert.equal(sync[2].ownerAdministration, true); assert.equal(sync[2].context.workspace, "bound-B");
  for (const name of ["app", "settings", "reach", "screen", "chrome", "abort", "cancel", "cancel-plan", "capture", "legacy-list", "legacy-adopt"]) assert.ok(f.effects.some(([actual]) => actual === name), name);
  assert.equal(f.effects.some(([name]) => ["sign_out", "relaunch", "restart_to_update"].includes(name)), false);
  assert.equal(JSON.stringify(await f.request("device_auth_state")).includes("must-not-leak"), false);
});
test("closed lifecycle actions execute only via the acknowledged callback and remain owner bound", async () => {
  const f = fixture();
  for (const [op, action] of [["device_sign_out", "sign_out"], ["device_relaunch", "relaunch"], ["device_restart_to_update", "restart_to_update"]]) {
    const admission = await f.request(op); assert.equal(f.effects.length, 0); assert.equal(admission.afterAcknowledgedAction, action);
  }
  for (const action of ["sign_out", "relaunch", "restart_to_update"]) await f.c.performAcknowledgedDeviceAction(action, f.auth);
  assert.deepEqual(f.effects.map(([name]) => name), ["revoke-own-registration", "sign_out", "relaunch", "restart_to_update"]);
  await f.c.performAcknowledgedDeviceAction("invented", f.auth); f.saved.userId = "other"; await f.c.performAcknowledgedDeviceAction("relaunch", f.auth); assert.equal(f.effects.length, 4);
});
test("missing stable metadata, delegated role and expired admission never reach native effects", async () => {
  const f = fixture();
  await f.request("device_auth_state");
  for (const authorization of [{ ...f.auth, authority: "delegated" }, { ...f.auth, machineWorkspaceId: undefined }, { ...f.auth, workspaceId: undefined }, { ...f.auth, administrationWorkspaces: undefined }]) await assert.rejects(f.request("device_configure_setup_files", { allow: true }, authorization), { code: "required_action" });
  f.revoke(); await assert.rejects(f.request("device_configure_setup_files", { allow: true }), { code: "required_action" }); assert.equal(f.effects.length, 0);
});
for (const mode of ["read", "error", "receipt", "large-receipt", "changed-account-receipt"]) test(`held owner operation: ${mode} after authority changes`, async () => {
  const f = fixture(); let release; let entered;
  const enteredPromise = new Promise((resolve) => { entered = resolve; });
  f.c.legacyDraftRecovery.list = async () => { entered(); return new Promise((resolve, reject) => { release = () => mode === "error" ? reject(new Error("private identifier secret-details")) : resolve(mode.includes("receipt") ? { committed: true, receipt: { status: "adopted", id: "private-id", ...(mode === "large-receipt" ? { content: "x".repeat(5000) } : {}) } } : { drafts: [{ id: "private-id" }] }); }); };
  const pending = f.request("legacy_drafts_list"); await enteredPromise;
  if (mode === "changed-account-receipt") f.saved.userId = "changed-owner"; else f.revoke(); release();
  if (["read", "error"].includes(mode)) await assert.rejects(pending, (error) => error.code === "required_action" && !/private|secret/.test(error.message));
  else { const result = await pending; assert.equal(result.committed, true); assert.equal(JSON.stringify(result).includes("private-id"), mode === "receipt"); assert.ok(JSON.stringify(result).length <= 4096); }
});
test("chart writes follow the actual canonical export owner: no implicit overwrite or symlink escape", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "admin-chart-fixture-"))); const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "admin-chart-outside-")));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  const f = fixture(); const args = { dataUrl, filePath: path.join(dir, "chart.png") };
  await f.request("device_save_arena_chart", args); await assert.rejects(f.request("device_save_arena_chart", args), /already exists/);
  await f.request("device_save_arena_chart", { ...args, replaceExisting: true });
  fs.symlinkSync(outside, path.join(dir, "escape")); await assert.rejects(f.request("device_save_arena_chart", { ...args, filePath: path.join(dir, "escape", "blocked.png") }), { code: "required_action" });
  assert.equal(fs.existsSync(path.join(outside, "blocked.png")), false);
});
test("the administration envelope rejects caller authority injection and unknown operations before effects", async () => {
  const f = fixture();
  for (const body of [{ arguments: { allow: true }, request_id: "short" }, { arguments: { allow: true }, request_id: "fixture_request_123456", authorization: f.auth }, { arguments: { allow: true, ownerAdministration: true }, request_id: "fixture_request_123456" }]) {
    await assert.rejects(f.c.administerDevice({ method: "POST", path: "/device/administration/device_configure_setup_files", body: JSON.stringify(body) }, f.auth, { isCurrent: () => true }));
  }
  await assert.rejects(f.request("unknown_operation")); assert.equal(f.effects.length, 0);
});
test("LocalSync destinations use the independent server allowlist rather than the currently selected sidebar", async () => {
  const f = fixture(); await f.request("device_configure_local_sync", { terminal: true, terminalWorkspace: "other-C" });
  assert.equal(f.effects[0][1].terminalWorkspace, "other-C");
  await assert.rejects(f.request("device_configure_local_sync", { terminal: true, terminalWorkspace: "outside-D" }), { code: "required_action" }); assert.equal(f.effects.length, 1);
});
test("large chart reads fail explicitly instead of silently truncating a data URL", async () => {
  const f = fixture(); f.c.agentsPage.captureArenaChart = async () => ({ dataUrl: "x".repeat(901 * 1024) });
  await assert.rejects(f.request("device_capture_arena_chart", { rect: { x: 0, y: 0, width: 1, height: 1 } }), { code: "response_too_large" });
});
test("committed errors retain bounded truthful effect facts after revocation", async () => {
  const f = fixture(); let release; let entered; const waiting = new Promise((resolve) => { entered = resolve; });
  f.c.legacyDraftRecovery.adopt = async () => { entered(); await new Promise((resolve) => { release = resolve; }); throw Object.assign(new Error("private diagnostic"), { committed: true, receipt: { status: "adopted", id: "opaque-fixture" } }); };
  const pending = f.request("legacy_drafts_adopt", { id: "a".repeat(64) }); await waiting; f.revoke(); release();
  const result = await pending; assert.equal(result.receipt.status, "adopted"); assert.equal(JSON.stringify(result).includes("private diagnostic"), false);
});


test("preparation uses the owner binding and stops future admission after the account changes", async () => {
  const f = fixture();
  assert.equal((await f.request("device_prepare_local_agents")).status, "checking");
  const preparation = f.effects.find(effect => effect[0] === "prepare")[1];
  assert.equal(preparation.isCurrent(), true);
  f.saved.token = "different-account-token";
  assert.equal(preparation.isCurrent(), false);
});

test("preparation refuses delegated callers, expired requests and unavailable local setup", async () => {
  const f = fixture();
  await assert.rejects(f.request("device_prepare_local_agents", {}, { ...f.auth, authority: "delegated" }), { code: "required_action" });
  f.c.diskLevel = () => ({ full: true });
  await assert.rejects(f.request("device_prepare_local_agents"), { code: "required_action" });
  assert.equal(f.effects.some(effect => effect[0] === "prepare"), false);
  f.c.diskLevel = () => ({ full: false });
  f.revoke();
  await assert.rejects(f.request("device_prepare_local_agents"), { code: "required_action" });
});

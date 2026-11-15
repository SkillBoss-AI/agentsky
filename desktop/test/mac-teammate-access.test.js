"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SettingsStore } = require("../src/main/settings-store");
const { MacAutomationPolicy } = require("../src/main/mac-automation-policy");
const { MacTeammateAccess, signInSite, HOST_TOOLS } = require("../src/main/mac-teammate-access");
const { MacTeammateActivity } = require("../src/main/mac-teammate-activity");
const hostTools = require("../src/main/local-tools/host-tools");

const SITE = "https://example.com";

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-teammate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = fs.realpathSync(fs.mkdirSync(path.join(dir, "approved"), { recursive: true }) ?? path.join(dir, "approved"));
  const inner = path.join(root, "project");
  fs.mkdirSync(inner);
  let identity = { ownerId: "owner_1", machineId: "mac_1", workspaceId: "universe_1", epoch: 1 };
  let enabled = true;
  const settings = new SettingsStore(path.join(dir, "settings.json"));
  settings.write({ theme: "dark" });
  const automation = new MacAutomationPolicy({ settings, identity: () => identity });
  const access = new MacTeammateAccess({ settings, identity: () => identity, automation, enabled: () => enabled });
  const owner = (patch = {}) => automation.configure({ enabled: true, workspaces: ["team"], reachKinds: ["host", "folder", "browser", "screen"], hostTools: ["read_notes", "list_notes", "start_local_chat", "device_configure_plugin"], folderRoots: [root], browserOrigins: [SITE], deviceAuthorities: ["data_sharing_administration"], ...patch }, { expectedRevision: automation.read().revision });
  const authorization = (userId = "mate_1", extra = {}) => ({ ownerId: "owner_1", machineId: "mac_1", machineWorkspaceId: "universe_1", workspaceId: "universe_team", workspace: "team", authority: "delegated", actor: { userId, name: "Ana", email: "ana@example.com" }, ...extra });
  const set = (patch) => access.configure({ user_id: "mate_1", workspace: "team", ...patch }, { expectedRevision: access.read().revision });
  const capture = (scope = {}) => access.capture({ kind: "host", tool: "read_notes", authorization: authorization(), ...scope });
  return { dir, root, inner, settings, automation, access, owner, authorization, set, capture, setEnabled: (value) => { enabled = value; }, replaceIdentity: (next) => { identity = { ...identity, ...next }; } };
}

test("a teammate with no saved choice is at Never and every capture refuses", (t) => {
  const h = setup(t);
  h.owner();
  assert.deepEqual(h.access.read().teammates, []);
  assert.deepEqual(h.access.published(), []);
  for (const kind of ["host", "folder", "browser", "screen"]) assert.equal(h.access.capture({ kind, authorization: h.authorization() }), null);
});

test("the owner's own policy refuses any call carrying a teammate, so the owner's approval cannot serve one", (t) => {
  const h = setup(t);
  h.owner();
  const { actor: _actor, ...ownerCall } = h.authorization();
  assert.ok(h.automation.capture({ kind: "host", tool: "read_notes", authorization: ownerCall }));
  assert.equal(h.automation.capture({ kind: "host", tool: "read_notes", authorization: h.authorization() }), null);
  assert.equal(h.automation.capture({ kind: "host", tool: "read_notes", authorization: { ...ownerCall, actor: null } }), null);
});

test("Allowed holds exactly its explicit scope, inside what the owner has, and nothing more", (t) => {
  const h = setup(t);
  h.owner();
  h.set({ tier: "allowed", scope: { hostTools: ["read_notes"], folderRoots: [h.inner], browserOrigins: [SITE] } });
  const permit = h.capture();
  assert.equal(permit.ask, false);
  assert.equal(permit.teammate.actor.userId, "mate_1");
  assert.equal(permit.personalDefault, false);
  assert.equal(permit.hasAuthority("data_sharing_administration"), false);
  assert.equal(permit.originAllowed(SITE), true);
  assert.equal(permit.pathAllowed(h.inner), true);
  assert.equal(permit.pathAllowed(h.root), false);
  assert.equal(h.capture({ tool: "list_notes" }), null);
  assert.equal(h.capture({ tool: "start_local_chat" }), null);
  assert.equal(h.capture({ authorities: ["data_sharing_administration"] }), null);
  assert.equal(h.capture({ destinations: ["elsewhere"] }), null);
  assert.equal(h.capture({ kind: "screen", tool: undefined }), null);
  assert.equal(h.access.capture({ kind: "host", tool: "read_notes", authorization: h.authorization("mate_2") }), null);
  assert.equal(h.access.capture({ kind: "host", tool: "read_notes", authorization: h.authorization("mate_1", { workspace: "other" }) }), null);
});

test("a scope wider than the owner's, or naming sign-in, keychain or agent-running reach, is refused when saved", (t) => {
  const h = setup(t);
  h.owner();
  const refused = (scope) => assert.throws(() => h.set({ tier: "allowed", scope }), (error) => error.code === "required_action");
  refused({ hostTools: ["read_mail"] });
  refused({ hostTools: ["start_local_chat"] });
  refused({ hostTools: ["device_configure_plugin"] });
  refused({ folderRoots: [path.dirname(h.root)] });
  refused({ folderRoots: [path.join(os.homedir(), "Library", "Keychains")] });
  refused({ browserOrigins: ["https://other.example"] });
  refused({});
  assert.deepEqual(h.access.read().teammates, []);
  h.owner({ browserOrigins: ["https://accounts.google.com", "https://my.1password.com", "https://appleid.apple.com"] });
  for (const site of ["https://accounts.google.com", "https://my.1password.com", "https://appleid.apple.com"]) {
    assert.equal(signInSite(site), true);
    refused({ browserOrigins: [site] });
  }
  assert.throws(() => h.set({ tier: "ask", scope: { hostTools: ["read_notes"] } }), /Only Allowed takes a scope/);
  assert.throws(() => h.access.configure({ user_id: "owner_1", workspace: "team", tier: "ask" }, { expectedRevision: h.access.read().revision }), /Choose a teammate/);
});

test("no tool on offer to a teammate can run an agent, administer the device or reach chats", () => {
  for (const tool of HOST_TOOLS) {
    assert.ok(hostTools.TOOLS[tool], tool);
    assert.equal(hostTools.TOOLS[tool].authority, undefined, tool);
    assert.doesNotMatch(tool, /local_chat|wechat|device_|sync|pull_request|apply_changes/);
  }
});

test("Ask me each time captures inside the owner's approval, and a site opens only for the call the owner allowed", (t) => {
  const h = setup(t);
  h.owner();
  h.set({ tier: "ask" });
  const approved = new Set();
  const permit = h.capture({ approved });
  assert.equal(permit.ask, true);
  assert.equal(h.capture({ tool: "start_local_chat" }), null);
  assert.equal(h.capture({ kind: "screen", tool: undefined }), null);
  assert.equal(permit.originAllowed(SITE), false);
  approved.add(SITE);
  assert.equal(permit.originAllowed(SITE), true);
  assert.equal(permit.siteOpen("https://other.example"), false);
  assert.equal(permit.siteOpen("https://accounts.google.com"), false);
});

test("an owner on the all-tools default still gives a teammate only an explicit list, and never a sign-in site", (t) => {
  const h = setup(t);
  assert.equal(h.automation.read().personalDefault, true);
  h.set({ tier: "allowed", scope: { hostTools: ["read_notes"], browserOrigins: ["https://other.example"] } });
  const permit = h.capture();
  assert.equal(permit.originAllowed("https://other.example"), true);
  assert.equal(permit.originAllowed(SITE), false);
  assert.equal(h.capture({ tool: "list_notes" }), null);
  assert.throws(() => h.set({ tier: "allowed", scope: { browserOrigins: ["https://accounts.google.com"] } }), (error) => error.code === "required_action");
});

test("an owner who allows everything gives a teammate nothing more than their explicit list", (t) => {
  const h = setup(t);
  h.owner();
  h.set({ tier: "allowed", scope: { hostTools: ["read_notes"] } });
  const held = h.capture();
  h.automation.configure({ everything: true }, { expectedRevision: h.automation.read().revision });
  assert.equal(h.automation.read().everything, true);
  assert.equal(held.current(), true);
  const { actor: _actor, ...ownerCall } = h.authorization();
  assert.ok(h.automation.capture({ kind: "host", tool: "start_local_chat", authorization: ownerCall }));
  assert.equal(h.automation.capture({ kind: "host", tool: "read_notes", authorization: h.authorization() }), null);
  assert.equal(h.automation.capture({ kind: "host", tool: "start_local_chat", authorization: h.authorization() }), null);
  assert.equal(h.automation.capture({ kind: "screen", authorization: h.authorization() }), null);
  const permit = h.capture();
  assert.ok(permit);
  assert.equal(permit.originAllowed("https://other.example"), false);
  for (const tool of ["list_notes", "start_local_chat", "device_configure_plugin", "read_mail"]) assert.equal(h.capture({ tool }), null, tool);
  assert.equal(h.capture({ kind: "screen", tool: undefined }), null);
  assert.equal(h.capture({ kind: "folder", tool: "read_file" }), null);
  h.set({ tier: "ask" });
  for (const tool of ["start_local_chat", "device_configure_plugin"]) assert.equal(h.capture({ tool }), null, tool);
  assert.equal(h.capture({ kind: "screen", tool: undefined }), null);
});

test("changing one teammate ends only that teammate, and the owner narrowing ends whoever it touches", (t) => {
  const h = setup(t);
  h.owner();
  h.set({ tier: "allowed", scope: { hostTools: ["read_notes"] } });
  h.access.configure({ user_id: "mate_2", workspace: "team", tier: "allowed", scope: { hostTools: ["list_notes"] } }, { expectedRevision: h.access.read().revision });
  const first = h.capture();
  const second = h.access.capture({ kind: "host", tool: "list_notes", authorization: h.authorization("mate_2") });
  const ownerRevision = h.automation.read().revision;
  assert.equal(first.current(), true);
  let changed = 0;
  h.access.on("changed", () => { changed += 1; });
  h.set({ tier: "never" });
  assert.equal(changed, 1);
  assert.equal(first.current(), false);
  assert.equal(second.current(), true);
  assert.equal(h.automation.read().revision, ownerRevision);
  h.owner({ hostTools: ["read_notes"] });
  assert.equal(second.current(), false);
  assert.equal(h.access.capture({ kind: "host", tool: "list_notes", authorization: h.authorization("mate_2") }), null);
  h.automation.revoke({ expectedRevision: h.automation.read().revision });
  assert.equal(h.capture({ tool: "read_notes" }), null);
});

test("a permit ends with the connection, the account, the platform switch and a departed teammate", (t) => {
  const h = setup(t);
  h.owner();
  h.set({ tier: "allowed", scope: { hostTools: ["read_notes"] } });
  const held = h.capture();
  h.access.invalidate();
  assert.equal(held.current(), false);
  const fresh = h.capture();
  h.setEnabled(false);
  assert.equal(fresh.current(), false);
  assert.equal(h.capture(), null);
  assert.throws(() => h.set({ tier: "ask" }), (error) => error.code === "required_action");
  assert.equal(h.access.read().available, false);
  h.setEnabled(true);
  const again = h.capture();
  assert.deepEqual(h.access.published(), [{ user_id: "mate_1", workspace: "team" }]);
  assert.deepEqual(h.access.end([{ user_id: "mate_1", workspace: "team" }]).map((entry) => entry.userId), ["mate_1"]);
  assert.equal(again.current(), false);
  assert.deepEqual(h.access.published(), []);
  assert.equal(h.capture(), null);
  h.set({ tier: "ask" });
  h.replaceIdentity({ ownerId: "owner_2" });
  assert.deepEqual(h.access.read().teammates, []);
  assert.equal(h.access.capture({ kind: "host", tool: "read_notes", authorization: h.authorization("mate_1", { ownerId: "owner_2" }) }), null);
});

test("a stale revision is refused and a call without a verified teammate never captures", (t) => {
  const h = setup(t);
  h.owner();
  assert.throws(() => h.access.configure({ user_id: "mate_1", workspace: "team", tier: "ask" }, { expectedRevision: 9 }), (error) => error.code === "version_conflict");
  h.set({ tier: "ask" });
  assert.equal(h.capture({ authorization: h.authorization("owner_1") }), null);
  assert.equal(h.capture({ authorization: h.authorization("mate_1", { authority: "owner-administration" }) }), null);
  assert.equal(h.capture({ authorization: h.authorization("mate_1", { personalOwner: true }) }), null);
  assert.equal(h.capture({ authorization: h.authorization("mate_1", { personalOwner: false }) }), null);
  assert.equal(h.capture({ authorization: h.authorization("mate_1", { ownerKey: true }) }), null);
  assert.equal(h.capture({ authorization: h.authorization("mate_1", { ownerKey: false }) }), null);
  assert.equal(h.capture({ authorization: h.authorization("mate_1", { machineId: "mac_2" }) }), null);
  const { actor: _actor, ...plain } = h.authorization();
  assert.equal(h.capture({ authorization: plain }), null);
});

test("activity keeps who, what and when for this owner only, without call contents, and a failed write throws", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-activity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = new MacTeammateActivity({ file: path.join(dir, "activity.jsonl"), now: () => new Date("2026-11-05T00:00:00Z") });
  log.record({ ownerId: "owner_1", teammateId: "mate_1", teammate: "Ana", email: "ana@example.com", workspace: "team", tool: "read_notes", target: "This Mac", action: "Read", decision: "allowed", arguments: "secret" });
  log.record({ ownerId: "owner_2", teammateId: "mate_9", tool: "x", decision: "denied" });
  const [entry, ...rest] = log.list({ ownerId: "owner_1" });
  assert.deepEqual(rest, []);
  assert.deepEqual(entry, { at: "2026-11-05T00:00:00.000Z", decision: "allowed", teammateId: "mate_1", teammate: "Ana", email: "ana@example.com", workspace: "team", tool: "read_notes", target: "This Mac", action: "Read" });
  assert.equal(fs.statSync(log.file).mode & 0o777, 0o600);
  assert.throws(() => log.record({ ownerId: "owner_1", decision: "maybe" }));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(dir, "");
  t.after(() => fs.rmSync(dir, { force: true }));
  assert.throws(() => log.record({ ownerId: "owner_1", decision: "allowed" }));
});

test("allowing everything reads as every workspace, also after this Mac is registered again", (t) => {
  const h = setup(t);
  h.automation.configure({ everything: true }, { expectedRevision: h.automation.read().revision });
  assert.deepEqual(h.automation.read().workspaces, ["*"]);
  h.replaceIdentity({ machineId: "mac_2" });
  const state = h.automation.read();
  assert.equal(state.everything, true);
  assert.deepEqual(state.workspaces, ["*"]);
});

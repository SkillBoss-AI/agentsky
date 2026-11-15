"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

let supported = true;
let nextEvent = "show";
const badges = [];
const bounces = [];

class NativeNotification extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
  }
  static isSupported() { return supported; }
  show() {
    if (nextEvent === "throw") throw new Error("native notifications unavailable");
    queueMicrotask(() => this.emit(nextEvent));
  }
  close() { this.emit("close"); }
}

const originalLoad = Module._load;
Module._load = function load(request) {
  if (request === "electron") return {
    Notification: NativeNotification,
    app: { dock: { setBadge: (value) => badges.push(value), bounce: (value) => bounces.push(value) } },
  };
  return originalLoad.apply(this, arguments);
};
const { NotificationCenter, macNotificationState, noticeChoices } = require("../src/main/notifications");
const { noticeDelivery } = require("../src/main/web-notifications");
Module._load = originalLoad;

test.beforeEach(() => {
  supported = true;
  nextEvent = "show";
  badges.length = 0;
  bounces.length = 0;
});

const center = () => new NotificationCenter({ onClick() {}, isWindowFocused: () => false });
const payload = { id: "welcome", title: "AgentSky", body: "Ready", tag: "welcome" };

test("the permission probe reports a notification that macOS showed", async () => {
  assert.equal(await center().showAndWait(payload), "granted");
  assert.deepEqual(badges, ["1"]);
  assert.deepEqual(bounces, ["informational"]);
});

test("the permission probe reports native delivery failure as denied", async () => {
  nextEvent = "failed";
  assert.equal(await center().showAndWait(payload), "denied");
  assert.deepEqual(badges, []);
  assert.deepEqual(bounces, []);
});

test("the permission probe reports an unsupported notification center as restricted", async () => {
  supported = false;
  assert.equal(await center().showAndWait(payload), "restricted");
  assert.deepEqual(badges, []);
});

test("the permission probe treats a missing native result as unanswered, not denied", async () => {
  nextEvent = "ignored";
  assert.equal(await center().showAndWait(payload, 1), "not-determined");
  assert.deepEqual(badges, []);
});

test("the permission probe reports a synchronous native failure as denied", async () => {
  nextEvent = "throw";
  assert.equal(await center().showAndWait(payload), "denied");
  assert.deepEqual(badges, []);
});

const memoryStore = (initial = {}) => {
  let saved = { ...initial };
  return { read: () => ({ ...saved }), write: (patch) => { saved = { ...saved, ...patch }; return saved; }, get saved() { return saved; } };
};

test("the first task on this Mac asks for the grant once and keeps a grant", async () => {
  const store = memoryStore();
  assert.equal(await center().askOnce(store), "granted");
  assert.deepEqual(store.saved, { notificationsAsked: true, notifications: "granted" });
  nextEvent = "failed";
  assert.equal(await center().askOnce(store), "granted");
});

test("a refusal or timeout on the first task is not kept, and the question is not asked again by itself", async () => {
  nextEvent = "failed";
  const store = memoryStore();
  assert.equal(await center().askOnce(store), "denied");
  assert.deepEqual(store.saved, { notificationsAsked: true });
  nextEvent = "show";
  assert.equal(await center().askOnce(store), null);
  assert.deepEqual(store.saved, { notificationsAsked: true });
});

test("a grant already answered in Settings is left alone by the first task", async () => {
  const store = memoryStore({ notifications: "denied" });
  nextEvent = "show";
  assert.equal(await center().askOnce(store), "denied");
  assert.deepEqual(store.saved, { notifications: "denied" });
});

test("the Settings probe keeps whatever macOS answered", async () => {
  const store = memoryStore();
  nextEvent = "failed";
  assert.equal(await center().probe(store), "denied");
  assert.deepEqual(store.saved, { notifications: "denied" });
});

test("every delivery reports what macOS did, so Settings shows the real state", async () => {
  const states = [];
  const watched = new NotificationCenter({ onClick() {}, isWindowFocused: () => true, onState: (state) => states.push(state) });
  await watched.showAndWait(payload);
  nextEvent = "failed";
  await watched.showAndWait({ ...payload, id: "second" });
  assert.deepEqual(states, ["granted", "denied"]);
  assert.deepEqual(badges, []);
});

test("an unanswered Settings probe keeps the earlier answer", async () => {
  const store = memoryStore({ notifications: "granted" });
  nextEvent = "ignored";
  const slow = center();
  slow.showAndWait = (probe) => NotificationCenter.prototype.showAndWait.call(slow, probe, 1);
  assert.equal(await slow.probe(store), "not-determined");
  assert.deepEqual(store.saved, { notifications: "granted" });
});

test("the notifications grant is what System Settings records for the app, not what a notification last did", async () => {
  const prefs = (apps) => (_cmd, _args, _options, done) => done(null, `<plist><array>${apps.map((app) => `<dict><key>bundle-id</key><string>${app["bundle-id"]}</string><key>content_visibility</key><integer>0</integer><key>flags</key><integer>${app.flags}</integer></dict>`).join("")}</array></plist>`);
  const allowed = 0x1080200e;
  const turnedOff = allowed & ~(1 << 23);
  assert.equal(await macNotificationState("dev.agentsky.desktop", { run: prefs([{ "bundle-id": "dev.agentsky.desktop", flags: allowed }]) }), "granted");
  assert.equal(await macNotificationState("dev.agentsky.desktop", { run: prefs([{ "bundle-id": "dev.agentsky.desktop", flags: turnedOff }]) }), "denied");
  assert.equal(await macNotificationState("dev.agentsky.desktop", { run: prefs([{ "bundle-id": "com.other.app", flags: allowed }]) }), null);
  assert.equal(await macNotificationState("dev.agentsky.desktop", { run: (_c, _a, _o, done) => done(new Error("no file")) }), null);
  assert.equal(await macNotificationState("dev.agentsky.desktop", { run: (_c, _a, _o, done) => done(null, "not a plist") }), null);
});

test("what a Mac saved reads as the same three choices, older on-off and unfocused values included", () => {
  assert.deepEqual(noticeChoices({}), { popup: { needs_you: "always", done: "away", shared: "always" }, sound: true });
  assert.deepEqual(noticeChoices({ notifyFinished: "unfocused", notifyNeedsYou: true, notifyShared: false, notifySound: false }), { popup: { needs_you: "always", done: "away", shared: "never" }, sound: false });
  assert.deepEqual(noticeChoices({ notifyFinished: "always", notifyNeedsYou: false, notifyShared: "away" }).popup, { needs_you: "never", done: "always", shared: "away" });
});

test("a wait pops up in the window and goes to the system when away; a finish stays quiet in front by default", () => {
  const choices = noticeChoices({});
  assert.deepEqual(noticeDelivery("needs_you", { choices, inFront: true }), { popup: true, system: false, sound: true });
  assert.deepEqual(noticeDelivery("needs_you", { choices, inFront: false }), { popup: false, system: true, sound: true });
  assert.deepEqual(noticeDelivery("done", { choices, inFront: true }), { popup: false, system: false, sound: true });
  assert.deepEqual(noticeDelivery("done", { choices: noticeChoices({ notifyFinished: "never" }), inFront: false }), { popup: false, system: false, sound: false });
});

test("break reminders reuse native delivery without unread badges or opening the app", async () => {
  let activated = 0;
  const center = new NotificationCenter({ onClick: () => { activated += 1; }, isWindowFocused: () => false });
  const reports = [];
  center.show({ ...payload, attention: false, activate: false, actions: ["Done", "Snooze 10 min"] }, (_id, type, index) => reports.push([type, index]));
  await new Promise(queueMicrotask);
  const note = center.open.get(payload.id).notification;
  note.emit("action", {}, 1);
  note.emit("click");
  assert.equal(activated, 0);
  assert.deepEqual(badges, []);
  assert.deepEqual(bounces, []);
  assert.ok(reports.some(([type, index]) => type === "action" && index === 1));
  center.close(payload.id);
});

test("an answerable notice takes Allow and Deny as buttons and Reply inline, without opening the app", async () => {
  let activated = 0;
  const center = new NotificationCenter({ onClick: () => { activated += 1; }, isWindowFocused: () => false });
  const reports = [];
  center.show({ ...payload, actions: ["Allow", "Deny"], reply: true, activate: false, kind: "needs_you" }, (_id, type, detail) => reports.push([type, detail]));
  await new Promise(queueMicrotask);
  const note = center.open.get(payload.id).notification;
  assert.deepEqual(note.options.actions, [{ type: "button", text: "Allow" }, { type: "button", text: "Deny" }]);
  assert.equal(note.options.hasReply, true);
  note.emit("action", {}, 0);
  note.emit("reply", {}, "Blue, like the header");
  assert.equal(activated, 0);
  assert.deepEqual(reports.filter(([type]) => type === "action" || type === "reply"), [["action", 0], ["reply", "Blue, like the header"]]);
  center.close(payload.id);
});

test("the line after an answer is shown without a sound", async () => {
  const center = new NotificationCenter({ onClick() {}, isWindowFocused: () => false });
  center.show({ ...payload, id: "after", body: "Allowed", quiet: true, attention: false, activate: false }, () => {});
  await new Promise(queueMicrotask);
  const note = center.open.get("after").notification;
  assert.equal(note.options.silent, true);
  assert.equal(note.options.sound, undefined);
  assert.equal(note.options.hasReply, undefined);
  assert.deepEqual(badges, []);
  center.close("after");
});

test("a finish and a request for the person sound different, and off plays nothing", () => {
  const played = [];
  const on = new NotificationCenter({ onClick() {}, isWindowFocused: () => true, play: (name) => played.push(name) });
  on.chime("finished");
  on.chime("needs_you");
  assert.deepEqual(played, ["Glass", "Ping"]);
  const off = new NotificationCenter({ onClick() {}, isWindowFocused: () => true, soundOn: () => false, play: (name) => played.push(name) });
  off.chime("finished");
  assert.equal(played.length, 2);
});

test("what agents tell a person is read with the window in the background too, when it matters most", () => {
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  const loop = main.slice(main.lastIndexOf("setInterval(", main.indexOf("}, BACKGROUND_LIST_MS);")), main.indexOf("}, BACKGROUND_LIST_MS);"));
  assert.ok(loop.indexOf("readNotices()") !== -1 && loop.indexOf("readNotices()") < loop.indexOf("windowInBackground()"));
});

test("the permission probe says its words in the person's language", async () => {
  const bodies = [];
  const translated = new NotificationCenter({ onClick() {}, isWindowFocused: () => false, t: (text) => `ZH:${text}` });
  const original = translated.showAndWait.bind(translated);
  translated.showAndWait = (probe) => { bodies.push(probe.body); return original(probe); };
  await translated.probe({ write() {} });
  assert.deepEqual(bodies, ["ZH:You will hear here when an agent finishes."]);
});

test("during quiet hours or a snooze, news of a finished task waits on the Mac too, but news that needs the person does not", () => {
  const { noticeHeldUntil } = require("../src/main/notice-hold");
  const hold = { quietHours: { start: "22:00", end: "08:00", timeZone: "America/Los_Angeles" }, snoozeUntil: null };
  const lateNight = new Date("2026-11-12T06:30:00Z");
  assert.equal(noticeHeldUntil(hold, "done", lateNight)?.toISOString(), "2026-11-12T16:00:00.000Z");
  assert.equal(noticeHeldUntil(hold, "needs_you", lateNight), null);
  assert.equal(noticeHeldUntil({ quietHours: null, snoozeUntil: "2026-11-12T08:00:00Z" }, "done", lateNight)?.toISOString(), "2026-11-12T08:00:00.000Z");
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  const tell = main.slice(main.indexOf("function tell("), main.indexOf("function tell(") + 1200);
  assert.ok(tell.includes("noticeHeldUntil(saved.noticeHold, look.kind"), "every Mac notice passes the hold rule");
});

test("with a digest chosen, news of a finished task waits on the Mac for it, and the Mac keeps the digest it reads", () => {
  const { noticeHeldUntil } = require("../src/main/notice-hold");
  const midday = new Date("2026-11-12T20:20:00Z");
  assert.equal(noticeHeldUntil({ quietHours: null, snoozeUntil: null, digest: { every: "hour" } }, "done", midday)?.toISOString(), "2026-11-12T21:00:00.000Z");
  assert.equal(noticeHeldUntil({ quietHours: null, snoozeUntil: null, digest: { every: "day", at: "09:00", timeZone: "America/Los_Angeles" } }, "needs_you", midday), null);
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/main/index.js"), "utf8");
  assert.ok(main.includes('digest: !hold.digest ? null : hold.digest.every === "hour"'), "the Mac stores the digest with the rest of the hold");
});

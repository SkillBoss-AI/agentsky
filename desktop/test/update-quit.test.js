"use strict";

// A quit for an update ends within seconds so the installer runs before anyone opens the app again, without cutting a
// draft short; a recorded call holds it only briefly and is finished from its recording at the next launch.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { UPDATE_EXIT_DEADLINE_MS, UPDATE_QUIT_LIMIT_MS, updateQuitDeadline } = require("../src/main/update-quit");

function harness(t, { installing = true, waiting = false, timers = true } = {}) {
  if (timers) t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = { installing, waiting, effects: [] };
  const deadline = updateQuitDeadline({
    installing: () => state.installing,
    waitingOnPerson: () => state.waiting,
    release: () => state.effects.push("release"),
    exit: (code) => state.effects.push(`exit:${code}`),
  });
  return { state, deadline };
}

test("a quit for an update that is still here at the deadline releases everything and exits", (t) => {
  const { state, deadline } = harness(t);
  assert.equal(deadline.arm(), true);
  assert.equal(deadline.arm(), false, "armed once however often the quit is asked again");
  t.mock.timers.tick(UPDATE_EXIT_DEADLINE_MS - 1);
  assert.deepEqual(state.effects, []);
  t.mock.timers.tick(1);
  assert.deepEqual(state.effects, ["release", "exit:0"]);
  assert.ok(UPDATE_EXIT_DEADLINE_MS <= 15_000, "the quit ends within seconds");
});

test("an ordinary quit is never cut short", (t) => {
  const { state, deadline } = harness(t, { installing: false });
  assert.equal(deadline.arm(), false);
  t.mock.timers.tick(10 * 60 * 1000);
  assert.deepEqual(state.effects, []);
});

test("a window still keeping a draft is waited for, and a quit it calls off is honoured", (t) => {
  const { state, deadline } = harness(t, { waiting: true });
  deadline.arm();
  t.mock.timers.tick(UPDATE_EXIT_DEADLINE_MS + 20_000);
  assert.deepEqual(state.effects, [], "never exits while the draft is being kept");
  state.waiting = false;
  t.mock.timers.tick(1000);
  assert.deepEqual(state.effects, ["release", "exit:0"]);

  const other = harness(t, { waiting: true, timers: false });
  other.deadline.arm();
  other.state.installing = false;
  other.state.waiting = false;
  t.mock.timers.tick(UPDATE_EXIT_DEADLINE_MS * 2);
  assert.deepEqual(other.state.effects, [], "the window called the quit off");
});

test("the app arms the deadline and shortens a recording's hold only when quitting for an update", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.match(source, /const forUpdate = updates\.installing\(\);\s*if \(forUpdate\) updateQuit\.arm\(\);\s*meetings\.beforeQuit\(event, \(\) => app\.quit\(\), forUpdate \? \{ limitMs: UPDATE_QUIT_LIMIT_MS \} : undefined\);/);
  assert.match(source, /failed: \(message\) => \{\s*quittingApp = false;\s*updateQuit\.disarm\(\);\s*updates\.quitCancelled\(\);/, "a draft that calls the quit off leaves the update ready");
  assert.match(source, /waitingOnPerson: \(\) => \[\.\.\.appWindows\]\.some\(\(win\) => windowCloseGuards\.get\(win\)\?\.waiting\(\)\)/);
  assert.match(source, /installMarker: path\.join\(app\.getPath\("userData"\), "update-install\.json"\)/);
  assert.ok(UPDATE_QUIT_LIMIT_MS > 3000 && UPDATE_QUIT_LIMIT_MS < UPDATE_EXIT_DEADLINE_MS, "the recorder's 3 s hang-up fits, and the deadline comes after");
  const meetings = fs.readFileSync(path.join(__dirname, "..", "..", "device-plugins", "meetings", "src", "index.js"), "utf8");
  assert.match(meetings, /beforeQuit\(event, quit, \{ limitMs = QUIT_LIMIT_MS \} = \{\}\)/);
  assert.match(meetings, /setTimeout\(resolve, Math\.min\(limitMs, QUIT_LIMIT_MS\)\)/);
});

test("a window keeping a draft says so while it waits", () => {
  const { EventEmitter } = require("node:events");
  const { guardWindowClose } = require("../src/main/window-close");
  const window = Object.assign(new EventEmitter(), { webContents: Object.assign(new EventEmitter(), { sent: [], send(channel, payload) { this.sent.push(payload); } }), isDestroyed: () => false });
  const guard = guardWindowClose({ window, quitting: () => true, quit: () => {}, failed: () => {}, timeoutMs: 60_000 });
  assert.equal(guard.waiting(), false);
  window.emit("close", { defaultPrevented: false });
  window.webContents.emit("will-prevent-unload");
  assert.equal(guard.waiting(), true);
  guard.reply({ requestId: window.webContents.sent[0].requestId, ready: true });
  assert.equal(guard.waiting(), false);
});

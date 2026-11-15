"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src/sidebar.mjs"), "utf8");
const pick = (name, until) => source.slice(source.indexOf(name), source.indexOf(until, source.indexOf(name))).replace(/^export /, "");
const strongestState = (states) => ["needs_you", "working", "done"].find((state) => states.includes(state)) ?? null;
const context = vm.createContext({ strongestState, Date });
vm.runInContext([
  pick("const stamp =", "\n"),
  pick("export function foldedState", "\n}\n") + "\n}",
  pick("export function newestRun", "\n}\n") + "\n}",
  pick("export function routineState", "\n}\n") + "\n}",
  pick("const MEETING_FOLLOW_UP", "\n"),
  pick("export function foldMeetingFollowUps", "\n}\n") + "\n}",
  "this.foldedState = foldedState; this.foldMeetingFollowUps = foldMeetingFollowUps; this.newestRun = newestRun; this.routineState = routineState;",
].join("\n"), context);
const plain = (value) => JSON.parse(JSON.stringify(value));
const { foldedState, newestRun, routineState } = context;
const foldMeetingFollowUps = (locals, title) => { const rows = context.foldMeetingFollowUps(locals, title); return rows === locals ? locals : plain(rows); };

const meeting = (chatId, updatedAt, needsYou = null) => ({ chatId: `meeting-${chatId}`, updatedAt, needsYou, folder: "/Users/me/Library/Application Support/AgentSky/meeting-notes" });

test("a folded row lights for needs you, failed or working, never for a run that merely finished", () => {
  assert.equal(foldedState(["done", "done", null]), null);
  assert.equal(foldedState(["done", "needs_you"]), "needs_you");
  assert.equal(foldedState(["done", "working"]), "working");
  assert.equal(foldedState(["failed", "done"]), "failed");
});

test("meeting follow-ups on this Mac fold into one row placed by the newest, with one needs-you mark", () => {
  const locals = [{ chatId: "mine", updatedAt: 500, folder: "/Users/me/guild" }, meeting("m1", 400, "确认通话对方身份"), meeting("m2", 300), { chatId: "old", updatedAt: 100, folder: "/tmp" }];
  const rows = foldMeetingFollowUps(locals, "Meeting follow-ups");
  assert.deepEqual(rows.map((row) => row.chatId ?? row.runsKey), ["mine", "local:meeting-follow-ups", "old"]);
  assert.deepEqual(rows[1].localRuns.map((lc) => lc.chatId), ["meeting-m1", "meeting-m2"]);
  assert.equal(rows[1].needsYou, true);
  assert.equal(rows[1].updatedAt, 400);
});

test("a single meeting follow-up stays a row of its own", () => {
  const locals = [meeting("m1", 400), { chatId: "mine", updatedAt: 300, folder: "/Users/me/guild" }];
  assert.equal(foldMeetingFollowUps(locals, "Meeting follow-ups"), locals);
});

test("a chat the person started in the meeting-notes folder stays out of the meeting follow-ups", () => {
  const folder = "/Users/me/Library/Application Support/AgentSky/meeting-notes";
  const locals = [{ chatId: "1794362548000-abc", updatedAt: 500, folder }, meeting("m1", 400), meeting("m2", 300)];
  const rows = foldMeetingFollowUps(locals, "Meeting follow-ups");
  assert.deepEqual(rows.map((row) => row.chatId ?? row.runsKey), ["1794362548000-abc", "local:meeting-follow-ups"]);
  assert.deepEqual(rows[1].localRuns.map((lc) => lc.chatId), ["meeting-m1", "meeting-m2"]);
});

test("a routine's folded row needs you only from its newest run: a later run replaces an older failure or ask", () => {
  const runs = [{ id: "old", updatedAt: "2026-11-10T01:00:00Z" }, { id: "new", updatedAt: "2026-11-11T09:00:00Z" }, { id: "mid", updatedAt: "2026-11-10T20:00:00Z" }];
  assert.equal(newestRun(runs).id, "new");
  assert.equal(newestRun([{ id: "only", createdAt: 5 }]).id, "only");
  // 160 hourly runs, one failed two days ago, the newest finished: nothing is waiting.
  assert.equal(routineState(["failed", "done", "done"], "done"), null);
  assert.equal(routineState(["failed", "done", null], null), null);
  assert.equal(routineState(["done", "failed"], "failed"), "failed");
  assert.equal(routineState(["done", "needs_you"], "needs_you"), "needs_you");
  assert.equal(routineState(["working", "failed"], null), "working");
});

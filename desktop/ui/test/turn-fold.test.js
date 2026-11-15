"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "thread.mjs")).href);
const at = (s) => new Date(Date.UTC(2026, 10, 11, 2, 50, s)).toISOString();
const tool = (id, s) => [
  { type: "agent.tool_use", id: `tool:${id}`, part: { call_id: id, tool_name: "Bash", args: { command: "ls" } }, at: at(s) },
  { type: "agent.tool_result", id: `toolr:${id}`, part: { call_id: id, done: true, result: "ok", status: "ok" }, at: at(s + 1) },
];
// The calculator chat as a Mac recorded it: words between steps, the answer, then the Mac's own end-of-reach row after idle.
const TURN = [
  { type: "user.message", id: "u1", content: [{ type: "text", text: "open Calculator" }], at: at(0) },
  ...tool("a", 2),
  { type: "agent.message", id: "m1", text: "Typing didn't register, so I'll click the buttons instead.", at: at(5) },
  ...tool("b", 6),
  { type: "agent.message", id: "m2", text: "1234 × 5678 = 7,006,652.", at: at(40) },
  { type: "session.status_idle", at: at(41) },
  { type: "agent.tool_use", id: "tool:cu-end", part: { call_id: "computer-use:r1:1:end", tool_name: "computer_use", args: { event: "end", reason: "closed" }, done: true }, at: at(42) },
  { type: "agent.tool_result", id: "toolr:cu-end", part: { call_id: "computer-use:r1:1:end", tool_name: "computer_use", done: true, result: "Ended with the turn", status: "ok" }, at: at(42) },
];

test("a finished turn is its question, one line of steps saying how long it worked, and its answer", async () => {
  const { applyEvent, emptyThread, layout } = await load();
  const thread = TURN.reduce(applyEvent, emptyThread());
  assert.equal(thread.status, "idle", "the Mac's end-of-reach row after idle does not start the turn again");
  const rows = layout(thread.items, { running: false }).filter((row) => row.kind !== "time");
  assert.deepEqual(rows.map((row) => row.kind), ["user", "work", "agent"]);
  const [, work, answer] = rows;
  assert.equal(answer.text, "1234 × 5678 = 7,006,652.");
  assert.ok(work.items.some((item) => item.kind === "agent" && /click the buttons/.test(item.text)), "the words between steps are inside the line");
  assert.ok(work.items.some((item) => item.callId === "computer-use:r1:1:end"), "how the reach ended joins the steps, not a row after the answer");
  assert.equal(work.settled, true);
  assert.equal((new Date(work.endedAt) - new Date(work.startedAt)) / 1000, 42);
});

test("a running turn folds its words between steps too, and keeps the streaming answer out", async () => {
  const { applyEvent, emptyThread, layout } = await load();
  const live = TURN.slice(0, 6).reduce(applyEvent, emptyThread());
  const rows = layout(live.items, { running: true }).filter((row) => row.kind !== "time");
  assert.deepEqual(rows.map((row) => row.kind), ["user", "work"]);
  assert.notEqual(rows[1].settled, true, "a running line says what is being done, not how long it took");
});

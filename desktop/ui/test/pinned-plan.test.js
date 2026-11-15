"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "thread.mjs")).href);
const at = (s) => new Date(Date.UTC(2026, 10, 11, 2, 50, s)).toISOString();
const user = (id, text, s) => ({ type: "user.message", id, content: [{ type: "text", text }], at: at(s) });
const todos = (id, statuses, s, status = "ok") => [
  { type: "agent.tool_use", id: `tool:${id}`, part: { call_id: id, tool_name: "TodoWrite", args: { todos: statuses.map((state, index) => ({ content: `Step ${index + 1}`, status: state })) } }, at: at(s) },
  { type: "agent.tool_result", id: `toolr:${id}`, part: { call_id: id, done: true, result: "ok", status }, at: at(s + 1) },
];
const bash = (id, s) => [
  { type: "agent.tool_use", id: `tool:${id}`, part: { call_id: id, tool_name: "Bash", args: { command: "ls" } }, at: at(s) },
  { type: "agent.tool_result", id: `toolr:${id}`, part: { call_id: id, done: true, result: "ok", status: "ok" }, at: at(s + 1) },
];

test("the latest turn's newest plan is pinned open while it runs, and no longer drawn in the transcript", async () => {
  const { applyEvent, emptyThread, layout, threadPinnedPlan } = await load();
  const events = [user("u1", "do it", 0), ...todos("p1", ["in_progress", "pending"], 2), ...bash("b", 4), ...todos("p2", ["completed", "in_progress"], 6), ...bash("c", 8)];
  const thread = events.reduce(applyEvent, emptyThread());
  const plan = threadPinnedPlan(thread.items, true);
  assert.deepEqual(plan.steps.map((step) => step.status), ["completed", "in_progress"]);
  assert.deepEqual([plan.done, plan.total, plan.collapsed], [1, 2, false]);
  const rows = layout(thread.items, { running: true });
  assert.equal(rows.some((row) => row.kind === "plan"), false);
  const work = rows.filter((row) => row.kind === "work").flatMap((row) => row.items);
  assert.equal(work.filter((item) => item.name === "TodoWrite").length, 2, "each plan write stays a step of the work row");
});

test("a finished turn, or one with every step done, folds its plan to the count", async () => {
  const { applyEvent, emptyThread, threadPinnedPlan } = await load();
  const running = [user("u1", "do it", 0), ...todos("p1", ["completed", "in_progress"], 2)].reduce(applyEvent, emptyThread());
  assert.equal(threadPinnedPlan(running.items, false).collapsed, true);
  const done = [user("u1", "do it", 0), ...todos("p1", ["completed", "completed"], 2)].reduce(applyEvent, emptyThread());
  assert.deepEqual((({ done: count, total, collapsed }) => [count, total, collapsed])(threadPinnedPlan(done.items, true)), [2, 2, true]);
});

test("a new message with no plan yet hides it, and a failed write gives way to the turn's earlier plan", async () => {
  const { applyEvent, emptyThread, threadPinnedPlan } = await load();
  const asked = [user("u1", "do it", 0), ...todos("p1", ["completed"], 2), user("u2", "and now?", 10)].reduce(applyEvent, emptyThread());
  assert.equal(threadPinnedPlan(asked.items, true), null);
  const failed = [user("u1", "do it", 0), ...todos("p1", ["in_progress", "pending"], 2), ...todos("p2", ["completed", "completed"], 4, "error")].reduce(applyEvent, emptyThread());
  assert.deepEqual(threadPinnedPlan(failed.items, true).steps.map((step) => step.status), ["in_progress", "pending"]);
});

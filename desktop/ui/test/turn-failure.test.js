"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "thread.mjs")).href);
const at = (s) => new Date(Date.UTC(2026, 10, 12, 9, 0, s)).toISOString();

const FAILED = [
  { type: "user.message", id: "u1", content: [{ type: "text", text: "fix the build" }], at: at(0) },
  { type: "session.status_running", id: "u1#running", at: at(1) },
  { type: "session.error", id: "u1#error", error: { type: "cli_result_error", message: "API Error: 529 overloaded", retry_status: "exhausted" }, at: at(5) },
  { type: "session.status_idle", id: "u1#idle", stop_reason: { type: "retries_exhausted" }, at: at(5) },
];

const kinds = (items) => items.map((item) => item.kind);

test("a failed turn shows why it stopped, once, live", async () => {
  const { applyEvent, emptyThread } = await load();
  const thread = FAILED.reduce(applyEvent, emptyThread());
  assert.deepEqual(kinds(thread.items), ["user", "error"], "the generic stop note does not repeat a failure that has its own row");
  assert.match(thread.items[1].text, /529 overloaded/);
  assert.equal(thread.items[1].code, "cli_result_error");
});

test("a failed turn still shows why it stopped after the chat is read again", async () => {
  const { mergeHistory, emptyThread } = await load();
  const thread = mergeHistory(emptyThread(), FAILED, { status: "idle" });
  assert.deepEqual(kinds(thread.items), ["user", "error"], "a re-read keeps the failure, not only the generic stop note");
  assert.match(thread.items[1].text, /529 overloaded/);
});

test("a known failure code reads as what to do, not as the runtime's words", async () => {
  const { applyEvent, emptyThread } = await load();
  const events = FAILED.map((event) => event.type === "session.error" ? { ...event, error: { type: "engine_exited", message: "exit 137", retry_status: "exhausted" } } : event);
  const thread = events.reduce(applyEvent, emptyThread());
  assert.equal(thread.items[1].text, "The agent's process stopped unexpectedly. Try again to restart it.");
});

test("a turn that failed without a reason says what to do next", async () => {
  const { applyEvent, emptyThread } = await load();
  const thread = FAILED.filter((event) => event.type !== "session.error").reduce(applyEvent, emptyThread());
  const note = thread.items.at(-1);
  assert.equal(note.kind, "note");
  assert.equal(note.text, "The agent ran into an error and stopped. Send a message to try again.");
});

test("a retrying error does not end the turn or leave a row", async () => {
  const { applyEvent, emptyThread } = await load();
  const retrying = { type: "session.error", id: "u1#error:e1", error: { type: "engine_revived", message: "Restarting", retry_status: "retrying" }, at: at(3) };
  const thread = [...FAILED.slice(0, 2), retrying].reduce(applyEvent, emptyThread());
  assert.equal(thread.status, "running");
  assert.deepEqual(kinds(thread.items), ["user"]);
});

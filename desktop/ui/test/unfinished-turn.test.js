"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "thread.mjs")).href);

test("a turn that ended without a final reply says how far it got", async () => {
  const { emptyThread, mergeHistory } = await load();
  const note = (stop_reason) => mergeHistory(emptyThread(), [
    { type: "user.message", id: "u1", content: [{ type: "text", text: "Fix the build" }] },
    { type: "session.status_running" },
    { type: "agent.tool_use", id: "tool:1", part: { call_id: "1", tool_name: "Bash", args: { command: "npm test" }, done: false } },
    { type: "session.status_idle", id: "idle-1", stop_reason },
  ], null).items.filter((item) => item.kind === "note").map((item) => item.text);
  assert.deepEqual(note({ type: "unfinished", cause: "stopped", steps: 3 }), ["Stopped after 3 steps, before a final reply. Send a message to continue."]);
  assert.deepEqual(note({ type: "unfinished", cause: "cap", steps: 1 }), ["Reached its limit after 1 step, before a final reply. Send a message to let it continue."]);
  assert.deepEqual(note({ type: "unfinished", cause: "empty", steps: 0 }), ["Ended without a reply. Send a message to try again."]);
  assert.deepEqual(note(null), []);
  assert.deepEqual(note({ type: "unfinished", cause: "unknown", steps: 2 }), []);
});

test("the running turn's clock starts at the person's newest message", async () => {
  const { turnSince } = await load();
  assert.equal(turnSince([{ kind: "user", at: "2026-11-11T10:00:00Z" }, { kind: "agent", at: "2026-11-11T10:00:05Z" }, { kind: "user", at: "2026-11-11T10:01:00Z" }, { kind: "tool" }]), "2026-11-11T10:01:00Z");
  assert.equal(turnSince([{ kind: "user", recordedAt: "2026-11-11T10:02:00Z" }]), "2026-11-11T10:02:00Z", "a recorded message carries its time as recordedAt");
  assert.equal(turnSince([{ kind: "agent" }]), null);
});

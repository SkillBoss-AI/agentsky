"use strict";

// The Terminal tab's cloud command: one POST to the session's sandbox exec operation, refused before any request when
// there is nothing to run or the chat names no session.

const test = require("node:test");
const assert = require("node:assert/strict");
const { Workspace } = require("../src/main/workspace");

function recorder() {
  const requests = [];
  const api = { request: async (method, apiPath, body) => { requests.push({ method, apiPath, body }); return { exit_code: 0, stdout: "ok\n", stderr: "", truncated: false, timed_out: false }; } };
  return { requests, workspace: new Workspace({ api, view: null }) };
}

test("a command runs once in the session's sandbox, with a two-minute limit", async () => {
  const { requests, workspace } = recorder();
  const answer = await workspace.exec({ sessionId: "sess_1", command: "ls -la" });
  assert.equal(answer.stdout, "ok\n");
  assert.deepEqual(requests, [{ method: "POST", apiPath: "/sessions/sess_1/sandbox/exec", body: { command: "ls -la", timeout_seconds: 120 } }]);
});

test("an empty command or a chat with no session is refused before any request", async () => {
  const { requests, workspace } = recorder();
  await assert.rejects(workspace.exec({ sessionId: "sess_1", command: "   " }), /Type a command/);
  await assert.rejects(workspace.exec({ sessionId: "../x", command: "ls" }));
  assert.deepEqual(requests, []);
});

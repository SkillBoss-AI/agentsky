"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const { LocalRun } = require("../src/main/local-runner");
const { execFile } = require("node:child_process");
const { startPermissionServer } = require("../src/main/local-permission-server");

function hookCommand(settingsPath) {
  return JSON.parse(fs.readFileSync(settingsPath, "utf8")).hooks.PreToolUse[0].hooks[0].command;
}

function runHook(settingsPath, payload, command = hookCommand(settingsPath)) {
  return new Promise((resolve) => {
    const child = execFile("/bin/sh", ["-c", command], { encoding: "utf8" }, (err, out) => resolve({ code: err ? err.code : 0, out }));
    child.stdin.end(JSON.stringify(payload));
  });
}

const bash = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "mkdir x" } };

test("the hook asks the person and returns their decision", async () => {
  for (const answer of [true, false]) {
    const seen = [];
    const s = await startPermissionServer(async (req) => { seen.push(req); return answer; });
    try {
      const { code, out } = await runHook(s.settingsPath, bash);
      assert.equal(code, 0);
      assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, answer ? "allow" : "deny");
      assert.equal(seen[0].preview, "mkdir x");
    } finally { s.close(); }
  }
});

test("the hook blocks the command when AgentSky cannot be reached", async () => {
  const s = await startPermissionServer(async () => true);
  const command = hookCommand(s.settingsPath);
  s.close();
  const { code } = await runHook(null, bash, command);
  assert.equal(code, 2, "exit 2 blocks the tool in Claude Code");
});

test("a wrong path is refused", async () => {
  const s = await startPermissionServer(async () => true);
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/approve/guess`, { method: "POST", body: "{}" });
    assert.equal(res.status, 404);
  } finally { s.close(); }
});

for (const failure of ["directory", "settings"]) {
  test(`a failed ${failure} write rejects and closes the approval listener`, async () => {
    const originalCreate = http.createServer;
    const originalMkdir = fs.mkdtempSync;
    const originalWrite = fs.writeFileSync;
    let server, directory;
    const noSpace = () => Object.assign(new Error("No space left on device"), { code: "ENOSPC" });
    http.createServer = (...args) => (server = originalCreate(...args));
    fs.mkdtempSync = (...args) => {
      if (failure === "directory") throw noSpace();
      return directory = originalMkdir(...args);
    };
    fs.writeFileSync = (...args) => { originalWrite(...args); throw noSpace(); };
    try {
      await assert.rejects(startPermissionServer(async () => true), { code: "ENOSPC" });
      assert.equal(server.listening, false);
      if (directory) assert.equal(fs.existsSync(directory), false);
    } finally {
      http.createServer = originalCreate;
      fs.mkdtempSync = originalMkdir;
      fs.writeFileSync = originalWrite;
      server?.close();
      if (directory) fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}

test("a local run reports unavailable approval without spawning when disk is full", async () => {
  const original = fs.mkdtempSync;
  fs.mkdtempSync = () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); };
  const run = new LocalRun({ agent: "claude_code", folder: __dirname, text: "hello", confirm: async () => true });
  let failure;
  run.on("error", (error) => { failure = error; });
  try {
    await run.start({ resolveBinary: async () => "/unused/claude", signedIn: async () => true });
    assert.equal(failure.code, "approval_unavailable");
    assert.equal(run._proc, null);
    assert.equal(run._permServer, null);
  } finally { fs.mkdtempSync = original; }
});

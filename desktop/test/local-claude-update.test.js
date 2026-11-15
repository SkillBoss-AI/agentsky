"use strict";

// An old Claude Code runs today's models with old limits (Opus 5.5 at 200K instead of 1M), and AgentSky's headless
// turns never trigger its own updater: the app updates it once per launch, unless the person turned updates off.
const test = require("node:test");
const assert = require("node:assert/strict");
const { updateOldClaude } = require("../src/main/local-runner");

test("an old Claude Code is updated once; a current one, or updates turned off, runs nothing", async () => {
  const asked = [];
  const runner = (version) => async (bin, args) => { asked.push(args[0]); return args[0] === "--version" ? { status: 0, stdout: `${version} (Claude Code)\n` } : { status: 0, stdout: "" }; };

  assert.equal(await updateOldClaude("/c/claude", { floor: "2.1.319", run: runner("2.1.400"), env: {} }), false);
  assert.deepEqual(asked, ["--version"], "a current CLI is only asked its version");

  asked.length = 0;
  assert.equal(await updateOldClaude("/c/claude", { floor: "2.1.319", run: runner("2.1.116"), env: { DISABLE_AUTOUPDATER: "1" } }), false);
  assert.deepEqual(asked, [], "updates turned off: nothing runs");

  assert.equal(await updateOldClaude("/c/claude", { floor: "2.1.319", run: runner("2.1.116"), env: {} }), true);
  assert.deepEqual(asked, ["--version", "update"]);

  asked.length = 0;
  assert.equal(await updateOldClaude("/c/claude", { floor: "2.1.319", run: runner("2.1.116"), env: {} }), false);
  assert.deepEqual(asked, [], "only one update per launch: nothing runs again");
});

test("a failed update reports false", async () => {
  delete require.cache[require.resolve("../src/main/local-runner")];
  const fresh = require("../src/main/local-runner");
  const run = async (bin, args) => (args[0] === "--version" ? { status: 0, stdout: "2.1.10 (Claude Code)" } : { status: 1, stdout: "" });
  assert.equal(await fresh.updateOldClaude("/c/claude", { floor: "2.1.319", run, env: {} }), false);
});

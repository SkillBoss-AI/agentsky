"use strict";

// A chat stops saying Working… once its turn ends, even when the agent's events carry no run id (a cloud Codex chat):
// the runs are read again while the platform last said the Session was running.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "run-poll-model.mjs")).href);

test("runs are read again while the platform says the Session runs, even with no open run of its own", async () => {
  const { keepsReadingRuns } = await load();
  assert.equal(keepsReadingRuns(false, "running"), true);
  assert.equal(keepsReadingRuns(false, "provisioning"), true);
  assert.equal(keepsReadingRuns(true, "idle"), true);
});

test("an idle Session with no open run is not read again", async () => {
  const { keepsReadingRuns } = await load();
  assert.equal(keepsReadingRuns(false, "idle"), false);
  assert.equal(keepsReadingRuns(false, null), false);
});

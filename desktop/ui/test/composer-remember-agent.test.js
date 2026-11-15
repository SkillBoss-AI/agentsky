"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const cloudOptions = [{ agentType: "codex" }, { agentType: "claude_code" }, { agentType: "hermes" }];
const macAgents = [{ id: "claude_code", signedIn: true }, { id: "codex", signedIn: true }];

test("a new chat sent to the cloud by a full disk starts on the agent last picked on this Mac, not the stale cloud pick", async () => {
  const { defaultPlace, cloudFollowsLocalPick } = await import("../src/composer-state.mjs");
  const stored = "local:claude_code";

  assert.equal(defaultPlace({ stored, localOptions: macAgents, diskFull: true }), null);
  assert.equal(cloudFollowsLocalPick({ stored, options: cloudOptions, chosen: "codex" }), "claude_code");
});

test("the cloud choice stays when it already is the last pick, the last pick was the cloud, or the cloud lacks the agent", async () => {
  const { cloudFollowsLocalPick } = await import("../src/composer-state.mjs");

  assert.equal(cloudFollowsLocalPick({ stored: "local:claude_code", options: cloudOptions, chosen: "claude_code" }), null);
  assert.equal(cloudFollowsLocalPick({ stored: "cloud", options: cloudOptions, chosen: "codex" }), null);
  assert.equal(cloudFollowsLocalPick({ stored: null, options: cloudOptions, chosen: "codex" }), null);
  assert.equal(cloudFollowsLocalPick({ stored: "local:claude_code", options: [{ agentType: "codex" }], chosen: "codex" }), null);
});

test("with room on disk the last Mac pick is where a new chat starts", async () => {
  const { defaultPlace } = await import("../src/composer-state.mjs");

  assert.equal(defaultPlace({ stored: "local:claude_code", localOptions: [...macAgents].reverse() }), "claude_code");
});

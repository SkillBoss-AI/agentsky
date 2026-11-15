"use strict";

// When a cloud chat cannot continue on this Mac, the alert says why in the platform's or the shell's own sentence,
// and never shows an exception's message.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const source = (name) => pathToFileURL(path.join(__dirname, "..", "src", name)).href;
const FALLBACK = "Try again, or keep it in the cloud.";

async function load() {
  globalThis.window ??= { agentsky: new Proxy({}, { get: (_bridge, name) => (name === "bootstrap" ? undefined : {}) }) };
  const [{ BridgeError }, { continueHereFailure }] = await Promise.all([import(source("bridge.mjs")), import(source("continue-here-model.mjs"))]);
  return { said: (error) => continueHereFailure(new BridgeError(error)), continueHereFailure };
}

test("a refusal written for a person is what the alert says", async () => {
  const { said } = await load();
  assert.equal(said({ code: "session_running", message: "Wait for the agent to finish, or stop it, then continue on this computer." }), "Wait for the agent to finish, or stop it, then continue on this computer.");
  assert.equal(said({ code: "agent_missing", message: "Install Claude Code on this Mac to continue this chat here." }), "Install Claude Code on this Mac to continue this chat here.");
  assert.equal(said({ code: "handoff_returned", message: "This chat went on in the cloud before this Mac took it. Continue it here again to take the latest." }), "This chat went on in the cloud before this Mac took it. Continue it here again to take the latest.");
});

test("an exception's own words never reach the alert", async () => {
  const { said, continueHereFailure } = await load();
  assert.equal(said({ code: "failed", message: "Cannot read properties of undefined (reading 'status')" }), FALLBACK);
  assert.equal(said({ code: "failed", message: "ENOENT: no such file or directory, open '/Users/someone/Library/landings/x.json'" }), FALLBACK);
  assert.equal(said({ code: "failed", message: "TypeError: fetch failed" }), "Can't reach AgentSky. Check your connection and try again.");
  assert.equal(continueHereFailure(undefined), FALLBACK);
});

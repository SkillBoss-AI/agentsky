"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("a CLI signed in before answers at once after the cache ages, and is checked again behind it", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signin-"));
  const count = path.join(dir, "count");
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, `#!/bin/sh\necho x >> ${JSON.stringify(count)}\nsleep 0.3\necho '{"loggedIn":true}'\n`, { mode: 0o755 });
  const runner = require("../src/main/local-runner");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  // Seed the cache the way resolveBinary does, then check once (one CLI start).
  runner.forgetBinaries();
  runner._detectCache.set("claude_code", { bin, isSignedIn: false, signedInChecked: false, cachedAt: Date.now() });
  assert.equal(await runner.signedIn("claude_code", bin), true);
  assert.equal(fs.readFileSync(count, "utf8").trim().split("\n").length, 1);
  t.mock.timers.tick(31_000);
  const started = process.hrtime.bigint();
  assert.equal(await runner.signedIn("claude_code", bin), true);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 200, "answered from what was known, without waiting for the CLI");
  t.mock.timers.reset();
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(fs.readFileSync(count, "utf8").trim().split("\n").length, 2, "checked again in the background");
});

test("a CLI that was signed out is checked again before the turn, so signing in shows at once", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signout-"));
  const state = path.join(dir, "state");
  const bin = path.join(dir, "claude");
  fs.writeFileSync(state, "false");
  fs.writeFileSync(bin, `#!/bin/sh\necho "{\\"loggedIn\\":$(cat ${JSON.stringify(state)})}"\n`, { mode: 0o755 });
  const runner = require("../src/main/local-runner");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  runner.forgetBinaries();
  runner._detectCache.set("claude_code", { bin, isSignedIn: false, signedInChecked: false, cachedAt: Date.now() });
  assert.equal(await runner.signedIn("claude_code", bin), false);
  fs.writeFileSync(state, "true");
  t.mock.timers.tick(31_000);
  assert.equal(await runner.signedIn("claude_code", bin), true);
  t.mock.timers.reset();
});

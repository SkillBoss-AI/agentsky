"use strict";
// The rail's Filter menu owns the arrow keys while it is open: ↓ moves only the menu's highlight, never the open chat
// behind it, and Esc closes the menu with focus back on Filter.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("with Filter open, ↓ leaves the open chat alone and Esc returns focus to Filter", () => {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-rail-filter.mjs")], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
  assert.ok(out.found, "the rail draws its Filter button");
  assert.equal(out.open.menuOpen, true);
  assert.equal(out.down.selected, "first", "the chat open before the menu is still open");
  assert.deepEqual(out.down.opened, [], "no chat was opened behind the menu");
  assert.equal(out.down.focus, "filter");
  assert.equal(out.escape.menuOpen, false);
  assert.equal(out.escape.focus, "filter", "Esc puts focus back on Filter");
  assert.equal(out.escape.selected, "first");
});

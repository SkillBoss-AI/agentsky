"use strict";

// What the shared parts tell assistive tech and which keys they answer (docs/prds/design-system.md, "Each component").

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

let out;
const run = () => {
  if (out) return out;
  const result = spawnSync(process.execPath, [path.join(__dirname, "support", "render-parts-a11y.mjs")], { encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  out = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  return out;
};

test("a Button showing its spinner is aria-busy unless the caller says otherwise; a busy confirm is too", () => {
  const { busy, confirmBusy } = run();
  assert.deepEqual(busy, { spinning: "true", idle: null, told: "false" });
  assert.equal(confirmBusy, "true");
});

test("Return confirms a Confirm Dialog, never a destructive or busy one, never while composing or on a focused button", () => {
  assert.deepEqual(run().confirmed, ["plain"]);
});

test("a Popover takes focus into its first control as it opens and gives it back to the opener as it closes", () => {
  const { popoverOpenFocus, popoverCloseFocus } = run();
  assert.equal(popoverOpenFocus, "first");
  assert.equal(popoverCloseFocus, "opener");
});

test("an open Tooltip describes its trigger and Esc closes it", () => {
  const { tooltip, tooltipAfterEscape } = run();
  assert.equal(tooltip.open, true);
  assert.equal(tooltip.describedBy, tooltip.tipId);
  assert.deepEqual(tooltipAfterEscape, { open: false, describedBy: null });
});

test("the menu names its highlighted row on the focused trigger with aria-activedescendant", () => {
  const { menu } = run();
  assert.deepEqual(menu, { first: "One", focusStays: true, afterDown: "Two", afterClose: null });
});

test("focus moves to an Ask card's answer when it replaces the control that held focus", () => {
  assert.equal(run().askFocus, "answer");
});

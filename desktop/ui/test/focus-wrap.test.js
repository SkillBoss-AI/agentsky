"use strict";

// Tab from the window's last control comes back to its first, so focus never rests on the page itself.

const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../src/focus-wrap.mjs");

test("Tab past the last control comes back to the first, Shift-Tab before the first goes to the last", async () => {
  const { wrapTarget } = await load();
  const [a, b, c] = ["a", "b", "c"];
  assert.equal(wrapTarget([a, b, c], c, false), a);
  assert.equal(wrapTarget([a, b, c], a, true), c);
  assert.equal(wrapTarget([a, b, c], b, false), null, "in between, Tab goes on as usual");
  assert.equal(wrapTarget([a, b, c], b, true), null);
  assert.equal(wrapTarget([a], a, false), null, "one control has nowhere to go");
});

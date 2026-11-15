"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "this-mac-plugins.mjs")).href);

test("This Mac lists computer use once and never the Web browser's Mac half as a card", async () => {
  const { thisMacPlugins } = await load();
  const oldBrowser = { id: "mac:browser", name: "Computer use" };
  const computerUse = { id: "mac:computer-use", name: "Computer use" };
  const meetings = { id: "mac:meetings", name: "Meetings" };
  assert.deepEqual(thisMacPlugins([oldBrowser, computerUse, meetings]).map((plugin) => plugin.id), ["mac:computer-use", "mac:meetings"]);
  const current = [computerUse, meetings];
  assert.equal(thisMacPlugins(current), current, "a list without it is returned as it was");
  assert.equal(thisMacPlugins(null), null);
});

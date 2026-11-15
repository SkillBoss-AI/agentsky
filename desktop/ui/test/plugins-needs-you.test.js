"use strict";
// Every unfinished plugin setup sits in one place on the Plugins page, Needs you, above the lists: each plugin once,
// with the one thing still to do and its Finish setup. The lists below leave those plugins out, so Finish setup is
// offered nowhere else. The web page draws the same section from the same shared words (plugins-page.dom.test.ts).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "src", name), "utf8");
const plugin = (id, status, extra = {}) => ({ id, name: id, description: `${id} line`, status, parts: [], ...extra });

test("pluginSetups gathers each plugin that waits on the person once, with the one thing to do", async () => {
  const { pluginSetups, withoutSetups } = await import("../src/web-plugins.mjs");
  const lapsed = plugin("app:gmail", "needs_you");
  const told = plugin("bundle:hubspot", "needs_you", { next: { steps: ["", "Connect hubspot"] } });
  const permission = plugin("mac:computer-use", "needs_you", { parts: [{ type: "mac", name: "Screen Recording", status: "needs_you", ref: "screen" }, { type: "mac", name: "Accessibility", status: "added", ref: "ax" }] });
  const other = plugin("mcp:abc", "needs_you");
  const added = plugin("app:notion", "added");
  const list = [added, lapsed, told, permission, other, lapsed];
  assert.deepEqual(pluginSetups(list).map(({ plugin: { id }, step }) => [id, step]), [
    ["app:gmail", "Sign in again"],
    ["bundle:hubspot", "Connect hubspot"],
    ["mac:computer-use", "Screen Recording"],
    ["mcp:abc", "mcp:abc line"],
  ]);
  assert.deepEqual(withoutSetups(list).map(({ id }) => id), ["app:notion"]);
  assert.deepEqual(pluginSetups([added]), []);
});

test("the Mac Plugins page draws Needs you above both tabs and leaves its plugins out of the lists", () => {
  const page = read("plugins.mjs");
  assert.match(page, /const setups = pluginSetups\(shownAs\(yours\.data \?\? \[\]\)\);/);
  assert.match(page, /setups\.length \? section\(t\(PLUGINS_COPY\.needsYou\), setups\.map\(\(setup\) => setup\.plugin\)/);
  assert.match(page, /const mine = yours\.data && withoutSetups\(shownAs\(yours\.data\)\.filter\(onTab\)\);/);
  assert.match(page, /shownAs\(withoutSetups\(thisMacPlugins\(/, "This Mac leaves them out too");
  assert.match(read("plugin-list.mjs"), /line=\$\{lines\?\.has\(plugin\.id\) \? catalogText\(lines\.get\(plugin\.id\), t, t\) : catalogText\(plugin\.description, t, t\)\}/, "a Needs you card's line is the step, its catalog phrase in the reader's language");
});

test("the built-in browser plugin is named for what it does", async () => {
  const { PREINSTALLED_PLUGINS } = await import("../src/web-plugins.mjs");
  assert.equal(PREINSTALLED_PLUGINS.find((entry) => entry.id === "plugin:browser-use")?.name, "Web browser");
  const device = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "..", "device-plugins", "browser-use", "plugin.json"), "utf8"));
  assert.equal(device.name, "Web browser");
});

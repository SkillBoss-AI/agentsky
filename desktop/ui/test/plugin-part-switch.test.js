"use strict";
// A tool card lists each tool group as a part with its own switch, and the one Web browser lists the browsers' logins.
// The web details draw the same parts from the same shared words (partSwitchId, listsBrowserLogins).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "src", name), "utf8");
const card = { id: "tool:web-search", parts: [] };
const tool = (pluginId, status = "added") => ({ type: "tool", name: pluginId, status, ref: pluginId.slice(5), plugin_id: pluginId });

test("a tool group on a card or another plugin's card has its own switch; a device plugin's member does not", async () => {
  const { partSwitchId } = await import("../src/web-plugins.mjs");
  assert.equal(partSwitchId(card, tool("tool:exa.web")), "tool:exa.web");
  assert.equal(partSwitchId({ id: "plugin:browser-use", preinstalled: { kind: "capability", state: "enabled" } }, tool("tool:tinyfish.web")), "tool:tinyfish.web");
  assert.equal(partSwitchId({ id: "mac:meetings", preinstalled: { kind: "device", state: "enabled" } }, tool("tool:recall.meeting-record")), null);
  assert.equal(partSwitchId(card, { type: "connection", name: "x", status: "added", ref: "x", plugin_id: "browser:mine" }), null);
  assert.equal(partSwitchId({ id: "tool:exa.web" }, tool("tool:exa.web")), null);
});

test("the Web browser lists browser logins when a browser is one of its parts", async () => {
  const { listsBrowserLogins } = await import("../src/web-plugins.mjs");
  assert.equal(listsBrowserLogins({ id: "plugin:browser-use", parts: [{ type: "connection", name: "Your browser: Signed in to x", status: "added", ref: "x", plugin_id: "browser:mine" }] }), true);
  assert.equal(listsBrowserLogins({ id: "browser:mine", parts: [] }), true);
  assert.equal(listsBrowserLogins({ id: "tool:web-search", parts: [tool("tool:exa.web")] }), false);
});

test("the Mac details give each such part its switch and show the logins on the Web browser", () => {
  const source = read("plugins.mjs");
  assert.match(source, /partSwitchId\(plugin, part\) \? html`<\$\{PartSwitch\}/);
  assert.match(source, /listsBrowserLogins\(shown\) \? html`<div data-plugin-browser-logins>/);
});

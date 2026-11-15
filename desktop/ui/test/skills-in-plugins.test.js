"use strict";
// Skills live in Plugins on the Mac as on the web: Files has no Skills Type, and every old way to Skills opens the
// Plugins page's Skills tab.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "src", name), "utf8");

test("Files has no Skills Type; its old Skills section opens Plugins' Skills tab", async () => {
  const { FILE_TYPE_KEYS, SEARCH_PLACES } = await import("../src/web-app-copy.mjs");
  assert.ok(!FILE_TYPE_KEYS.includes("skills"));
  assert.deepEqual(SEARCH_PLACES.find((place) => place.key === "skills")?.mac, { page: "plugins", payload: { tab: "skills" } });
  assert.match(read("library.mjs"), /if \(asked === "skills"\) openPage\("plugins", \{ tab: "skills"/);
  assert.doesNotMatch(read("library.mjs"), /SkillsSection/);
});

test("the Plugins page has a Skills tab that draws the skills and skill packs, and its plugin tabs list no skill", async () => {
  const plugins = read("plugins.mjs");
  assert.match(plugins, /tabs=\$\{PLUGIN_TABS\.map\(/);
  assert.match(plugins, /<\$\{SkillsSection\}/);
  assert.match(plugins, /const onTab = \(plugin\) => pluginTab\(plugin\) === tab;/, "Public and Personal never list a skill or a skill pack");
  const { PLUGIN_TABS, pluginTab } = await import("../src/web-plugins.mjs");
  assert.deepEqual(PLUGIN_TABS.map((tab) => tab.id), ["public", "personal", "skills"]);
  assert.deepEqual(["skill:review", "bundle:pack", "app:slack", "mcp:linear", "mac:wechat"].map((id) => pluginTab({ id })), ["skills", "skills", "public", "public", "personal"]);
  assert.match(read("settings.mjs"), /skills: \["plugins", \{ tab: "skills" \}\]/);
});

test("agentsky://skills opens the Plugins page's Skills tab", () => {
  const { deepLinkAction } = require("../../src/main/native-entry.js");
  assert.deepEqual(deepLinkAction("agentsky://skills"), { view: { view: "page", id: "plugins", payload: { tab: "skills" } } });
});

test("a skill row says who gets it, and an owner or admin can add it for everyone", () => {
  const skills = read("library-skills.mjs");
  assert.match(skills, /const AUDIENCE_NOTES = \{ you: "Only you", member: "Only its author", nobody: "Not in new conversations" \};/);
  assert.match(skills, /entry\.canAddForEveryone \? \[\{ id: "everyone", label: t\("Add for everyone"\)/, "the action shows only when the platform says the reader may");
  assert.match(skills, /await bridge\.addSkillForEveryone\(\{ id \}\);/);
  const main = fs.readFileSync(path.join(__dirname, "..", "..", "src", "main", "library.js"), "utf8");
  assert.match(main, /handle\("library:add-skill-for-everyone", \(\{ id \}\) => authorized\(\(\) => api\.request\("POST", `\/plugins\/\$\{encodeURIComponent\(`skill:\$\{String\(id\)\}`\)\}\/add`, \{\}\)\)\);/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "..", "src", "preload.js"), "utf8"), /addSkillForEveryone: call\("library:add-skill-for-everyone"\),/);
  const zh = JSON.parse(read("web-messages-zh.json"));
  for (const words of ["Only you", "Only its author", "Not in new conversations", "Add for everyone"]) assert.ok(zh[words], `${words} has a Chinese reading`);
});

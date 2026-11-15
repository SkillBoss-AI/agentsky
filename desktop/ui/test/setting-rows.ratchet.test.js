"use strict";

// One control per job: a Settings row is SettingRow in a Section, a pick-one is Select, a pick-several is Checkbox and a
// long job's progress is Progress, all from parts.mjs. Selects, checkboxes and progress are all moved; hand-written
// `.setting` rows that remain (a conditional line, a tooltip on the name, a row without a name) are counted per file
// here. A file may lose rows but never gain one: draw a new row with SettingRow, then lower the count.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "..", "src");
const read = (name) => fs.readFileSync(path.join(SRC, name), "utf8");
const sources = () => fs.readdirSync(SRC).filter((name) => name.endsWith(".mjs") && name !== "parts.mjs").sort();
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const count = (source, pattern) => (code(source).match(pattern) ?? []).length;

const HAND_WRITTEN_SETTING_ROWS = {
  "browser-import.mjs": 4,
  "browser-logins.mjs": 2,
  "computer-history.mjs": 18,
  "engine-choice.mjs": 1,
  "fee-dispute.mjs": 4,
  "mac-permissions.mjs": 3,
  "my-agents.mjs": 11,
  "not-captured.mjs": 2,
  "plugins.mjs": 10,
  "settings-all-rules.mjs": 3,
  "settings-api-keys.mjs": 1,
  "settings-app-access.mjs": 6,
  "settings-automation-access.mjs": 6,
  "settings-automations.mjs": 5,
  "settings-billing.mjs": 10,
  "settings-cloud.mjs": 1,
  "settings-import.mjs": 2,
  "settings-language.mjs": 1,
  "settings-legacy-drafts.mjs": 1,
  "settings-local-accounts.mjs": 3,
  "settings-machines.mjs": 7,
  "settings-policies.mjs": 7,
  "settings-reminders.mjs": 3,
  "settings-remote-control.mjs": 4,
  "settings-routine-extras.mjs": 6,
  "settings-rules.mjs": 1,
  "settings-surfaces.mjs": 4,
  "settings-sync.mjs": 4,
  "settings-teammate-access.mjs": 5,
  "settings-wechat.mjs": 1,
  "settings-workspace.mjs": 3,
  "settings.mjs": 19,
  "setup.mjs": 6,
  "views.mjs": 2,
};

test("hand-written Settings rows only go down", () => {
  const found = {};
  for (const file of sources()) {
    const rows = count(read(file), /class="setting[ "]/g);
    if (rows) found[file] = rows;
  }
  const grown = Object.entries(found).filter(([file, rows]) => rows > (HAND_WRITTEN_SETTING_ROWS[file] ?? 0));
  assert.deepEqual(grown, [], "A hand-written `.setting` row. Draw it with SettingRow from parts.mjs (title, description, the control as children).");
  const stale = Object.entries(HAND_WRITTEN_SETTING_ROWS).filter(([file, rows]) => (found[file] ?? 0) < rows);
  assert.deepEqual(stale, [], "Fewer hand-written rows than allowed: lower the count here to what is left.");
});

test("every Settings card is a Section", () => {
  const cards = sources().filter((file) => count(read(file), /class="group[ "]/g));
  assert.deepEqual(cards, [], "A hand-written `.group` card. Draw it with Section from parts.mjs.");
});

test("selects, checkboxes and progress lines come from parts.mjs", () => {
  const offenders = sources().flatMap((file) => {
    const source = read(file);
    return [
      [/<select[\s>]/g, "Select"],
      [/type="checkbox"/g, "Checkbox"],
      [/role="progressbar"|<progress[\s>]/g, "Progress"],
    ].filter(([pattern]) => count(source, pattern)).map(([, part]) => `${file}: use ${part}`);
  });
  assert.deepEqual(offenders, []);
});

test("the parts draw today's markup", () => {
  const parts = read("parts.mjs");
  assert.match(parts, /export function Select\(/);
  assert.match(parts, /export function Checkbox\([\s\S]*?type="checkbox"/);
  assert.match(parts, /export function Progress\([\s\S]*?class=\$\{join\("drive-bar", extra\)\} role="progressbar"/);
  assert.match(parts, /export function SettingRow\([\s\S]*?class=\$\{join\("setting", extra\)\}[\s\S]*?<div class="setting-text"><strong>/);
  assert.match(parts, /export function Section\([\s\S]*?class=\$\{join\("group", extra\)\}/);
});

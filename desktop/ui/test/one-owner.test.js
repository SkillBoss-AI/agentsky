"use strict";
// One job, one implementation in the Mac renderer: menus go through menu.mjs, transient confirmations through
// notices.mjs notify(), copying through notices.mjs copyText(), and Settings and Developer through one frame.
// These checks fail when a second copy comes back.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = path.join(__dirname, "..", "src");
const read = (name) => fs.readFileSync(path.join(src, name), "utf8");
const renderer = fs.readdirSync(src).filter((name) => name.endsWith(".mjs"));

test("the sidebar's account, workspace and chat-apps menus are drawn by menu.mjs", () => {
  const sidebar = read("sidebar.mjs");
  assert.match(sidebar, /showMenu\(/);
  assert.doesNotMatch(sidebar, /class="menu[ "]/, "draw sidebar menus with showMenu, not hand-written .menu markup");
  assert.doesNotMatch(sidebar, /addEventListener\("mousedown"/, "menu.mjs owns outside-press closing");
});

test("copying goes through copyText, so every copy says it worked", () => {
  const offenders = renderer.filter((name) => /navigator\.clipboard/.test(read(name)));
  assert.deepEqual(offenders, []);
});

test("a pill a person presses is parts.mjs Chip, never a hand-drawn .ui-chip button", () => {
  const offenders = renderer.filter((name) => name !== "parts.mjs" && /class="ui-chip[ "]/.test(read(name)));
  assert.deepEqual(offenders, []);
});

test("one part per job: no wrapper or second name for StatePanel and AskStatus", () => {
  const offenders = renderer.filter((name) => /export (function|const) (Empty|QuestionStatus)\b/.test(read(name)));
  assert.deepEqual(offenders, []);
});

test("Settings renders through its one frame", () => {
  const source = read("settings.mjs");
  assert.match(source, /<\$\{SettingsFrame\}/, "settings.mjs renders through SettingsFrame");
  const offenders = renderer.filter((name) => name !== "settings-frame.mjs" && /class="settings-nav"/.test(read(name)));
  assert.deepEqual(offenders, [], "only SettingsFrame draws the settings nav");
});

test("segmented controls are parts.mjs Tabs; the hand-rolled .segments markup and CSS stay gone", () => {
  const styles = path.join(src, "styles");
  const markup = renderer.filter((name) => /class=["'`]segments?\b|class=\$\{`segment/.test(read(name)));
  const css = fs.readdirSync(styles).filter((name) => /\.segments?\b/.test(fs.readFileSync(path.join(styles, name), "utf8")));
  assert.deepEqual(markup, []);
  assert.deepEqual(css, []);
});

test("one back button: icon back buttons are parts.mjs BackButton", () => {
  // The browser's history Back and the editor's Undo reuse the glyph for a different job.
  const allowed = new Set(["parts.mjs", "browser-panel.mjs", "artifact-editor.mjs"]);
  const offenders = renderer.filter((name) => !allowed.has(name) && /<\$\{Icon\} name="back"/.test(read(name)));
  assert.deepEqual(offenders, []);
  assert.match(read("parts.mjs"), /<\$\{BackButton\} label=\$\{back\.label\}/, "PageFrame draws BackButton");
});

test("one toast: notify() lives in notices.mjs and nowhere else", () => {
  const owners = renderer.filter((name) => /export (async )?function (notify|copyText)\b/.test(read(name)));
  assert.deepEqual(owners, ["notices.mjs"]);
});

// Hand-drawn controls that predate Button and Textarea. A file may lose entries here but never gain
// one: draw a new control with parts.mjs, then lower the count.
const HAND_DRAWN_TEXTAREAS = {
  "artifact-editor.mjs": 1,
  "fee-dispute.mjs": 1,
  "library-memory.mjs": 2,
  "my-agents.mjs": 1,
  "settings-automation-access.mjs": 2,
  "settings-automations.mjs": 2,
  "settings-legacy-drafts.mjs": 1,
  "settings-teammate-access.mjs": 2,
  "settings.mjs": 1,
};
const HAND_DRAWN_BUTTONS = {
  "artifact-editor.mjs": 24,
  "attachment-queue.mjs": 1,
  "browser-comparison.mjs": 4,
  "browser-logins.mjs": 4,
  "browser-panel.mjs": 8,
  "channels.mjs": 2,
  "chat-plugins.mjs": 1,
  "comparison-replay.mjs": 1,
  "comparison-result.mjs": 1,
  "comparison.mjs": 3,
  "composer.mjs": 15,
  "computer-history.mjs": 4,
  "dictation.mjs": 1,
  "diff-panel.mjs": 3,
  "dock.mjs": 1,
  "fee-dispute.mjs": 2,
  "file-readers.mjs": 1,
  "files-panel.mjs": 7,
  "library-meeting-notes.mjs": 2,
  "library-memory.mjs": 10,
  "library-parts.mjs": 2,
  "library-skills.mjs": 4,
  "library-todos.mjs": 1,
  "library.mjs": 20,
  "market-hosting.mjs": 1,
  "market-listing.mjs": 3,
  "market-parts.mjs": 1,
  "market.mjs": 3,
  "my-agents.mjs": 9,
  "panel-review.mjs": 10,
  "panel-tools.mjs": 4,
  "plugin-view-tabs.mjs": 1,
  "plugins.mjs": 14,
  "preview.mjs": 1,
  "settings-all-rules.mjs": 1,
  "settings-automations.mjs": 17,
  "settings-billing.mjs": 5,
  "settings-language.mjs": 1,
  "settings-legacy-drafts.mjs": 7,
  "settings-machines.mjs": 5,
  "settings-plans.mjs": 13,
  "settings-policies.mjs": 3,
  "settings-reminders.mjs": 8,
  "settings-remote-control.mjs": 1,
  "settings-routine-extras.mjs": 7,
  "settings-rules.mjs": 6,
  "settings-surfaces.mjs": 11,
  "settings-sync.mjs": 1,
  "settings-teammate-access.mjs": 2,
  "settings-vendor-accounts.mjs": 1,
  "settings-wechat.mjs": 10,
  "settings-workspace.mjs": 7,
  "settings.mjs": 14,
  "side-chat.mjs": 3,
  "sidebar.mjs": 1,
  "skill-packs.mjs": 2,
  "task-story.mjs": 15,
  "thread-actions.mjs": 2,
  "transcript.mjs": 11,
  "views.mjs": 8,
  "vote-sheet.mjs": 6,
};

// The count of each file must equal its baseline: above it fails, and below it fails too until the baseline is
// lowered to match, so a removed control can never be added back under the old allowance.
const offBaseline = (pattern, baseline, owners) =>
  [...new Set([...renderer.filter((name) => !owners.includes(name)), ...Object.keys(baseline)])]
    .map((name) => [name, renderer.includes(name) ? (read(name).match(pattern) ?? []).length : 0])
    .filter(([name, count]) => count !== (baseline[name] ?? 0))
    .map(([name, count]) => `${name}: ${count} (baseline ${baseline[name] ?? 0}${count < (baseline[name] ?? 0) ? "; lower it" : ""})`);

test("a text box is parts.mjs Textarea or the composer: raw <textarea> may only go down", () => {
  assert.deepEqual(offBaseline(/<textarea\b/g, HAND_DRAWN_TEXTAREAS, ["parts.mjs", "composer.mjs"]), []);
});

test("a button is parts.mjs Button: hand-drawn ui-button may only go down", () => {
  assert.deepEqual(offBaseline(/\bui-button\b/g, HAND_DRAWN_BUTTONS, ["parts.mjs"]), []);
});

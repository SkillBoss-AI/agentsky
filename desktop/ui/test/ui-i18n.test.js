"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "..", "src");
const zh = JSON.parse(fs.readFileSync(path.join(SRC, "web-messages-zh.json"), "utf8"));
const uiFiles = fs.readdirSync(SRC).filter((file) => file.endsWith(".mjs") && !file.startsWith("web-"));
const read = (file) => fs.readFileSync(path.join(SRC, file), "utf8");
const PROPER_NAMES = /^(AgentSky|Claude Code|Codex|Hermes|PDF|API|Recall\.ai|[A-Z0-9_]+)$/;
/** The rail is finished on its own branch, which brings its words through t() there. */

function literalKeys(source) {
  const keys = [...source.matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1]));
  for (const match of source.matchAll(/\bt\(\s*[^()"]*?\?\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/g)) keys.push(JSON.parse(match[1]), JSON.parse(match[2]));
  return keys;
}

function drawnEnglish(source) {
  const found = [];
  for (const line of source.split("\n")) {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
    for (const match of line.matchAll(/>\s*([A-Z][a-z'’]+[^<>${}`]*?)\s*</g)) found.push(match[1]);
    for (const match of line.matchAll(/\b(?:label|title|aria-label|placeholder|data-tooltip|alt)="([A-Z][^"$]*)"/g)) found.push(match[1]);
  }
  return found.filter((text) => !PROPER_NAMES.test(text) && !text.includes("&&"));
}

test("every word any Mac interface file looks up has its Chinese", () => {
  const missing = uiFiles.flatMap((file) => literalKeys(read(file)).filter((key) => !(key in zh)).map((key) => `${file}: ${key}`));
  assert.deepEqual(missing, []);
});

test("no interface file draws English a Chinese page cannot translate", () => {
  const drawn = uiFiles.flatMap((file) => drawnEnglish(read(file)).map((text) => `${file}: ${text}`));
  assert.deepEqual(drawn, []);
});

test("a panel's title reaches the strip in the interface's language", () => {
  for (const file of ["panel-tools.mjs", "side-chat.mjs"]) {
    const titles = [...read(file).matchAll(/registerDockTab\(\{[^\n]*?title: ([^,]+),/g)].map((match) => match[1]);
    assert.ok(titles.length >= 2, file);
    for (const title of titles.filter((text) => !/"(PDF|API)"/.test(text))) assert.match(title, /^t\("/, file);
  }
});

test("one word per thing: Try again, sentence case, Folder for the working folder", () => {
  const source = uiFiles.map(read).join("\n");
  // Every retry is "Try again", the web's word (design-system.md, Failure messages).
  assert.doesNotMatch(source, /t\("Retry[^"]*"\)|"Retry"/);
  assert.doesNotMatch(source, /"(Load More|New Automation|Version History|Agent Arena|Open Full View)"/);
  assert.doesNotMatch(read("files-panel.mjs"), /t\("Workspace"\)/);
});

test("the retired Arena has no page, tab or palette row, and comparison keeps its chat", () => {
  assert.doesNotMatch(read("app.mjs"), /\.\/arena\.mjs|"arena"/);
  assert.equal(fs.existsSync(path.join(SRC, "arena.mjs")), false);
  assert.doesNotMatch(read("market.mjs"), /AgentsTabs/);
  assert.doesNotMatch(read("market-parts.mjs"), /AgentsTabs|"arena"/);
  assert.doesNotMatch(read("palette-model.mjs"), /key: "arena"/);
  assert.match(read("composer.mjs"), /CompareControl/);
});

test("one control and one entry per thing", () => {
  const views = read("views.mjs");
  assert.match(views, /<\$\{Tabs\} size="sm" label=\$\{t\("Conversation view"\)\}/);
  assert.doesNotMatch(views, /data-replay-toggle|data-browser-toggle/);
  assert.match(read("preview.mjs"), /!moreRows\.some\(\(row\) => row\.id === "versions"\)/);
  const automations = read("settings-automations.mjs");
  assert.doesNotMatch(automations, /<\$\{Rules\}/);
  assert.match(automations, /openPage\("settings", \{ section: "rules" \}\)/);
  assert.match(read("fee-dispute.mjs"), /<\$\{PageFrame\} name="fee"/);
  assert.doesNotMatch(read("plugins.mjs"), /addMenu/);
  assert.match(read("request-cards.mjs"), /openPage\("settings", \{ section: "vaults" \}\)/);
  assert.match(read("plugins.mjs"), /openPage\("settings", \{ section: "voice" \}\)/);
});

test("a change is a button, and revoking asks first", () => {
  const access = read("settings-automation-access.mjs");
  assert.match(access, /<\$\{ConfirmDialog\} title=\$\{t\("Revoke unattended actions\?"\)\}/);
  assert.doesNotMatch(access, /class="link is-danger"/);
  for (const file of ["artifact-editor.mjs", "comparison.mjs", "saved-voices.mjs", "computer-history.mjs"]) {
    assert.doesNotMatch(read(file), /class="link"|data-variant="link"|variant="link"/, file);
  }
  assert.doesNotMatch(read("views.mjs"), /class="plain"/);
});

test("small notices are StatusBar, empty and failed regions are StatePanel", () => {
  const source = uiFiles.map(read).join("\n");
  assert.doesNotMatch(source, /composer-notice(?!\.mjs)|browser-notice|preview-older|editor-note|setup-alert/, "the old hand-drawn notice classes; the composer-notice.mjs module is the one part");
  assert.doesNotMatch(source, /export function Empty/, "an empty region is StatePanel itself, never a wrapper");
  assert.doesNotMatch(read("plugins.mjs"), /<div class="empty">/);
});

test("agent and plugin details are one page type with Back, not a dialog over navigation", () => {
  assert.match(read("my-agents.mjs"), /<\$\{PageFrame\} name="detail" title=\$\{agent\.name\} back=/);
  assert.match(read("plugins.mjs"), /<\$\{PageFrame\} name="detail" title=\$\{heading\} back=/);
  assert.match(read("styles/agents.css"), /\.agents-page\[data-page="detail"\]/);
});

test("the Settings nav keeps the workspace line's height before its name loads", () => {
  assert.match(read("styles/settings.css"), /\.settings-workspace-sep \{\s*box-sizing: content-box;\s*min-height: 1lh;/);
});

test("a design system file reads in the panel like every other document", () => {
  const library = read("library.mjs");
  assert.match(library, /registerDocumentSource\(\{\n  match: \(source\) => Boolean\(source\.designSystemFile\)/);
  assert.doesNotMatch(library, /ArtifactEditor|useReaderActions|AgentButton/);
});

test("how long ago follows the reader's language", async () => {
  assert.match(read("library-skills.mjs"), /relativeAge: ageLabel/);
  assert.match(read("pull-status.mjs"), /ageLabel\(pull\.updated_at\)/);
  assert.match(read("parts.mjs"), /relativeAge\(value, now, t, LOCALE\)/);
  const { relativeAge } = await import("../src/web-app-copy.mjs");
  const { translator } = await import("../src/i18n.mjs");
  const now = Date.parse("2026-10-24T12:00:00Z");
  assert.equal(relativeAge("2026-10-24T11:36:00Z", now), "24m ago");
  assert.equal(relativeAge("2026-10-24T11:36:00Z", now, translator("zh"), "zh-CN"), "24 分钟前");
});

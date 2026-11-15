"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const SRC = path.join(__dirname, "..", "src");
const zh = JSON.parse(fs.readFileSync(path.join(SRC, "web-messages-zh.json"), "utf8"));

const SETTINGS_FILES = [
  "mac-permissions.mjs", "settings-app-access.mjs", "settings-billing.mjs", "settings-import.mjs", "settings-machines.mjs", "settings-machines-model.mjs",
  "settings-plans.mjs", "settings-policies.mjs", "settings-reminders.mjs", "settings-routine-extras.mjs", "settings-routine-model.mjs",
  "settings-rules.mjs", "settings-schedule.mjs", "settings-surfaces.mjs", "settings-sync.mjs", "settings-sync-model.mjs",
  "settings-vendor-accounts.mjs", "settings-sign-ins.mjs", "settings-wechat.mjs", "settings-workspace.mjs", "browser-logins.mjs", "browser-logins-model.mjs", "cloud-state.mjs",
];

/** The English a file passes to `t("…")` as a literal, including both arms of `t(cond ? "a" : "b")`. */
function literalKeys(file) {
  const source = fs.readFileSync(path.join(SRC, file), "utf8");
  const keys = [...source.matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1]));
  for (const match of source.matchAll(/\bt\(\s*[^()"]*?\?\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/g)) keys.push(JSON.parse(match[1]), JSON.parse(match[2]));
  return keys;
}

test("every Settings file looks its words up, and the Chinese catalog has each one", () => {
  for (const file of SETTINGS_FILES) {
    const keys = literalKeys(file);
    assert.ok(keys.length > 0, `${file} uses t()`);
    assert.deepEqual(keys.filter((key) => !(key in zh)), [], `${file} has no untranslated key`);
  }
});

test("a Chinese page shows Settings in Chinese, with values filled after the lookup", async () => {
  globalThis.location = { search: "?lang=zh" };
  try {
    const { t } = await import(`${pathToFileURL(path.join(SRC, "i18n.mjs")).href}?case=settings-zh`);
    assert.equal(t("Turn it on to use {feature} again.", { feature: t("Billing") }), `开启后即可再次使用${zh.Billing}。`);
    assert.equal(t("Delete this hook?"), "删除这个 hook？");
    assert.equal(t("{count} live folders", { count: 2 }), "2 个实时文件夹");
  } finally {
    delete globalThis.location;
  }
});

test("the Browser logins words come from the web's copy, looked up in the interface's language", () => {
  const model = fs.readFileSync(path.join(SRC, "browser-logins-model.mjs"), "utf8");
  assert.match(model, /export const BROWSER_LOGINS_COPY = translated\(WEB_COPY\);/);
  const web = fs.readFileSync(path.join(SRC, "web-browser-logins.mjs"), "utf8");
  const strings = [...web.matchAll(/: ("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1]));
  assert.ok(strings.length > 40);
  assert.deepEqual(strings.filter((text) => !(text in zh)), []);
});


test("permission labels, instructions and system-pane names have Chinese translations", async () => {
  const source = fs.readFileSync(path.join(SRC, "mac-permissions.mjs"), "utf8");
  const rows = source.slice(source.indexOf("const ROWS ="), source.indexOf("function PermissionGuide"));
  const labels = [...rows.matchAll(/(?:title|why|pane): ("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1]));
  assert.ok(labels.length >= 15);
  assert.deepEqual(labels.filter((key) => !(key in zh)), []);
  const { translator } = await import(pathToFileURL(path.join(SRC, "i18n.mjs")).href);
  const t = translator("zh");
  const pane = t("Privacy & Security › Accessibility");
  const rendered = t("In System Settings › {pane}, turn on AgentSky.", { pane });
  assert.notEqual(pane, "Privacy & Security › Accessibility");
  assert.ok(rendered.includes(pane));
  assert.ok(!rendered.includes("{pane}"));
});

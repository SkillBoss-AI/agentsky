"use strict";

// One composer notice: every note above or under the composer is drawn by ComposerNotice from data. A notice that
// draws its own StatusBar, Notice card or line under the card fails here and names the part to use instead.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const htm = require("htm");
const { englishText } = require("./i18n-stub");

function element(type, props, ...children) {
  if (typeof type === "function") return type({ ...props, children: children.length > 1 ? children : children[0] });
  return { type, props: props ?? {}, children };
}
const html = htm.bind(element);
const parts = {
  Button: ({ children, ...props }) => ({ type: "button", props, children: [children] }),
  IconButton: ({ label, ...props }) => ({ type: "button", props: { ...props, "aria-label": label }, children: [] }),
  Icon: ({ name }) => ({ type: "svg", props: { name }, children: [] }),
  Spinner: () => ({ type: "spinner", props: {}, children: [] }),
};
/** Runs one module of src/ without its imports, with the real StatusBar and ComposerNotice, and returns `names`. */
function load(name, globals, names) {
  const code = fs.readFileSync(path.join(__dirname, "../src", name), "utf8").replace(/^import .*;$/gm, "").replace(/\bexport (?=(?:async )?function|const|let)/g, "");
  return vm.runInNewContext(`${code}\n;({ ${names.join(", ")} })`, { html, t: englishText, ...parts, ...globals }, { filename: name });
}
parts.StatusBar = load("status-bar.mjs", {}, ["StatusBar"]).StatusBar;
const markOpen = { value: false };
const markHooks = { useState: (value) => [markOpen.value || value, () => {}], Popover: ({ children, ...props }) => ({ type: "popover", props, children: [children] }) };
const { ComposerNotice } = load("composer-notice.mjs", markHooks, ["ComposerNotice"]);
parts.ComposerNotice = ComposerNotice;
const nodes = (tree, found = []) => {
  if (Array.isArray(tree)) tree.forEach((child) => nodes(child, found));
  else if (tree && typeof tree === "object") { found.push(tree); nodes(tree.children, found); }
  return found;
};
const words = (tree) => (tree == null || typeof tree === "boolean" ? "" : typeof tree !== "object" ? String(tree) : Array.isArray(tree) ? tree.map(words).join(" ") : words(tree.children));

const SRC = path.join(__dirname, "..", "src");
const read = (name) => fs.readFileSync(path.join(SRC, name), "utf8");

const NOTICES = {
  "notices.mjs": ["PressureNotice", "PressureMark", "LocalPayerNote", "PlanReconnectNotice", "LocalSignInNotice", "CreditsNotice"],
  "subscription-recovery.mjs": ["SubscriptionRecoveryNotice", "SubscriptionSwitchNotice"],
};

/** Files that still draw a composer-placed StatusBar themselves, each with its reason. A new one fails. */
const COMPOSER_BAR_ALLOWED = {
  "composer-notice.mjs": "the part itself",
  "composer.mjs": "ComposerFailure and the fork and saved lines; another change owns the composer",
  "dictation.mjs": "a failed dictation take, an inline failure rather than a blocking notice",
  "agent-browser.mjs": "the live agent browser's control bar",
  "artifact-editor.mjs": "the editor's save and size states, under the editor rather than a composer",
  "browser-logins.mjs": "browser sign-in hints in Settings",
  "browser-panel.mjs": "the browser panel's own page states",
  "file-readers.mjs": "a file preview's pop-up line",
  "live-browser-share.mjs": "a shared browser's failure",
  "plugins.mjs": "a meeting-notes plugin problem in Settings",
  "preview.mjs": "an older version of a file is open",
  "reader-actions.mjs": "the document reader's notice slot",
  "settings-wechat.mjs": "a WeChat connection problem in Settings",
  "website-browser.mjs": "a website preview's pop-up line",
};

const sources = () => fs.readdirSync(SRC).filter((name) => name.endsWith(".mjs"));

test("the eight composer notices draw only ComposerNotice", () => {
  for (const [file, names] of Object.entries(NOTICES)) {
    const source = read(file);
    for (const name of names) {
      const begin = source.indexOf(`export function ${name}(`);
      assert.notEqual(begin, -1, `${file} still exports ${name}`);
      const body = source.slice(begin, source.indexOf("\n}\n", begin));
      assert.match(body, /<\$\{ComposerNotice\}/, `${name} renders ComposerNotice`);
      assert.doesNotMatch(body, /<\$\{(StatusBar|Notice|Button)\}|<(p|span|div) class=/, `${name} draws nothing by hand`);
    }
  }
});

test("no new module hand-draws a composer bar or the line under the composer", () => {
  const bars = sources().filter((file) => /<\$\{StatusBar\}[^>]*placement="composer"/.test(read(file)));
  assert.deepEqual(bars.filter((file) => !(file in COMPOSER_BAR_ALLOWED)), [],
    "A hand-drawn composer bar. Draw a note above the composer with ComposerNotice from composer-notice.mjs (tone, title, words, one action).");
  assert.deepEqual(Object.keys(COMPOSER_BAR_ALLOWED).filter((file) => !bars.includes(file)), [], "an allowance with nothing left to allow goes");
  const lines = sources().filter((file) => file !== "composer-notice.mjs" && /<(p|span|div) class="[^"]*composer-(below-note|payer)\b/.test(read(file)));
  assert.deepEqual(lines, [], "The line under the composer is ComposerNotice placement=\"below\".");
});

test("one shape: title over words, one solid action, a ghost dismiss before it, a link line, and the line below", () => {
  let ran = 0;
  const bar = ComposerNotice({ tone: "warning", title: "Limit", words: ["Wait.", false, "Or pay."], action: { label: "Continue", run: () => { ran += 1; } }, dismiss: { label: "Not now", run() {} }, more: { label: "Manage", run() {} }, "data-hook": "x" });
  assert.equal(bar.props["data-placement"], "composer");
  assert.equal(bar.props["data-tone"], "warning");
  assert.equal(bar.props.role, "status");
  assert.equal(bar.props["data-hook"], "x");
  const buttons = nodes(bar).filter((node) => node.type === "button");
  assert.deepEqual(buttons.map((node) => [words(node).trim(), node.props.variant ?? null]), [["Manage", null], ["Not now", "ghost"], ["Continue", "default"]]);
  buttons[2].props.onClick();
  assert.equal(ran, 1);
  assert.match(words(bar), /Limit[\s\S]*Wait\.[\s\S]*Or pay\./);
  assert.equal(ComposerNotice({ tone: "danger", words: "Failed" }).props.role, "alert", "a failure with no title takes its words as the label");
  const quiet = ComposerNotice({ quiet: true, title: "Low", action: { label: "Move", run() {} } });
  assert.equal(nodes(quiet).find((node) => node.type === "button").props.variant, "secondary");
  const below = ComposerNotice({ placement: "below", words: "Switched", action: { label: "Add credit", run() {} } });
  assert.equal(below.props.class, "composer-below composer-below-note");
  assert.equal(nodes(below).find((node) => node.type === "button").props.variant, "link");
});

test("the mark is one icon in the row under the card, its words and action in the panel it opens", () => {
  const props = { placement: "mark", mark: "lucide-gauge", title: "This Mac is low on memory", words: ["It may slow down.", null], tooltip: "This Mac is low on memory · It may slow down", action: { label: "Continue in the cloud", run() {} }, "data-pressure": "memory" };
  markOpen.value = false;
  const closed = ComposerNotice(props);
  assert.equal(closed.props["data-pressure"], "memory");
  const button = nodes(closed).find((node) => node.type === "button");
  assert.equal(button.props["aria-label"], "This Mac is low on memory");
  assert.equal(button.props["data-tooltip"], props.tooltip);
  assert.equal(words(closed).trim(), "", "closed, it shows no words");
  markOpen.value = true;
  const open = ComposerNotice(props);
  markOpen.value = false;
  assert.ok(nodes(open).some((node) => node.type === "popover"));
  assert.match(words(open), /This Mac is low on memory[\s\S]*It may slow down\.[\s\S]*Continue in the cloud/);
});

test("a notice module loaded alone still draws through the real part", () => {
  const ui = load("subscription-recovery.mjs", { useState: (value) => [typeof value === "function" ? value() : value, () => {}], useRef: (value) => ({ current: value }), useLayoutEffect() {}, useEffect() {}, localStorage: { getItem: () => null }, currentWorkspace: () => "w", onWorkspaceChanged: () => () => {}, bridge: { on: () => () => {} }, harnessName: () => "Codex", isLocalHarness: () => true }, ["SubscriptionRecoveryNotice"]);
  const tree = ui.SubscriptionRecoveryNotice({ sessionId: "s", reason: "subscription_exhausted" });
  const bar = nodes(tree).find((node) => node.props?.["data-recovery-state"]);
  assert.equal(bar.props["data-placement"], "composer");
  assert.match(words(bar), /Checking your subscription…/);
  assert.match(words(bar), /Manage subscriptions/);
});

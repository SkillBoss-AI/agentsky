"use strict";

// The right panel's browser on the Mac: one toolbar row that is the panel's header, one close, and an empty browser
// that lists signed-in, this session's and recent sites in one row style, at most six, never a test domain unless it
// is being typed, or one line of hint. Drawn by the real panel (dock.mjs), the real browser (browser-panel.mjs) and
// the model generated from the web's (web-browser-start.mjs), in a DOM (`support/render-overview.mjs`).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const FIXTURE = path.join(__dirname, "..", "..", "..", "ts", "packages", "uikit-components", "src", "session-overview-fixture.json");
const noWeb = fs.existsSync(FIXTURE) ? false : "the shared fixture is not beside this checkout";
// The panel opens on its New tab; most cases then look at the Summary pinned first.
const OPEN = { click: "[data-panel-toggle]", then: '.dock-strip [data-dock-tab="status-update"] [role="tab"]' };
const BROWSER = { click: '[data-overview-row="browser:sess_root"] button.row' };
const VIEWS_BROWSER = [{ click: ".dock-new" }, { click: '[data-new-tab-view="browser"]' }];

function drawn(input) {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-overview.mjs"), JSON.stringify(input)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
}

const LOGINS = [{ scope: "mine", sites: [
  { site: "github.com", status: "ready" }, { site: "notion.so", status: "ready" }, { site: "figma.com", status: "needs_signin" },
] }, { scope: "shared", sites: [{ site: "intranet.acme.com", status: "ready" }] }];
const RECENT = ["https://httpbin.org/get", "https://example.com/", "http://localhost:5173/", "https://linear.app/", "https://vercel.com/", "https://stripe.com/", "https://slack.com/", "https://zoom.us/"]
  .map((url, index) => ({ url, title: new URL(url).host, openedAt: 1_000 - index }));
const ITEMS = [{ kind: "tool", id: "b1", name: "browser_navigate", args: { url: "https://docs.acme.dev/start" }, outcome: "ok", result: {} },
  { kind: "tool", id: "b2", name: "browser_navigate", args: { url: "https://httpbin.org/anything" }, outcome: "ok", result: {} }];

test("the browser is a tab: under the strip, its one toolbar row has back and forward and the address; expand and close stay on the strip", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, BROWSER] });
  const browser = out.steps[1];
  assert.equal(browser.heads, 2, "the strip, then the browser's own toolbar");
  assert.deepEqual([browser.tablists, browser.active], [["Panel tabs"], "Browser"]);
  assert.equal(browser.closes, 1, "one close control, on the strip");
  assert.deepEqual(browser.browser.controls, ["Back", "Forward", "address"]);
  assert.equal(browser.browser.placeholder, "Search or enter a site");
});

test("an empty browser puts the caret in the address and lists signed-in, then this session's, then recent sites, at most six", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", answers: { "browserLogins.list": LOGINS }, storage: { "panel-new-tab-recent": JSON.stringify(RECENT) }, items: ITEMS, steps: [OPEN, BROWSER] });
  const { browser } = out.steps[1];
  assert.equal(browser.focused, true, "the address field holds the caret");
  assert.deepEqual(browser.sites, [
    ["signed_in", "github.com", "Signed in"],
    ["signed_in", "notion.so", "Signed in"],
    ["session", "docs.acme.dev", "This session"],
    ["recent", "linear.app", null],
    ["recent", "vercel.com", null],
    ["recent", "stripe.com", null],
  ]);
  assert.equal(browser.hint, null, "a list, so no hint");
  for (const [, title] of browser.sites) assert.doesNotMatch(title, /httpbin|example\.com|localhost/, "no test domain");
});

test("a test domain shows only while the person types it, and with no history there is only the one-line hint", { skip: noWeb }, () => {
  const typed = drawn({ overview: "fixture", storage: { "panel-new-tab-recent": JSON.stringify(RECENT) }, steps: [OPEN, BROWSER, { type: "[data-browser-toolbar] .browser-address", value: "httpbin", input: true }] });
  assert.deepEqual(typed.steps[2].browser.sites, [["recent", "httpbin.org", null]]);
  const none = drawn({ overview: "empty", steps: [OPEN, ...VIEWS_BROWSER] }).steps[2].browser;
  assert.deepEqual(none.sites, []);
  assert.equal(none.hint, "Type a site, or ask the agent to open one");
});

test("the browser's toolbar words and empty list are the web's, generated: the sync script writes them and the package runs it", () => {
  const ui = path.join(__dirname, "..");
  const scripts = JSON.parse(fs.readFileSync(path.join(ui, "package.json"), "utf8")).scripts;
  assert.match(scripts["sync:web"], /node scripts\/sync-web-browser-start\.js(?! --check)/);
  assert.match(scripts["check:web"], /node scripts\/sync-web-browser-start\.js --check/);
  const generated = fs.readFileSync(path.join(ui, "src", "web-browser-start.mjs"), "utf8");
  assert.match(generated, /^\/\/ Generated by scripts\/sync-web-browser-start\.js/);
  if (!noWeb) assert.equal(generated, require("../scripts/sync-web-browser-start.js").render());
});

test("the address bar's rules (session port, site, search, remembered pages) are the web's, generated from one module", () => {
  const ui = path.join(__dirname, "..");
  const scripts = JSON.parse(fs.readFileSync(path.join(ui, "package.json"), "utf8")).scripts;
  assert.match(scripts["sync:web"], /node scripts\/sync-web-browser-address\.js(?! --check)/);
  assert.match(scripts["check:web"], /node scripts\/sync-web-browser-address\.js --check/);
  const generated = fs.readFileSync(path.join(ui, "src", "web-browser-address.mjs"), "utf8");
  assert.match(generated, /^\/\/ Generated by scripts\/sync-web-browser-address\.js/);
  if (!noWeb) assert.equal(generated, require("../scripts/sync-web-browser-address.js").render());
});

test("while the agent drives its browser the row carries Take over, and Hand back once the person holds it; its tabs are one menu in the address", { skip: noWeb }, () => {
  const agent = (state) => [{ id: "ab1", chatId: "chat-1", state, action: null, tabs: [{ id: 1, title: "Linear", url: "https://linear.app/acme", active: true }, { id: 2, title: "Docs", url: "https://docs.acme.dev/", active: false }] }];
  const live = drawn({ overview: "fixture", answers: { "agentBrowser.list": agent("live") }, steps: [OPEN, BROWSER] }).steps[1];
  assert.equal(live.heads, 2);
  assert.equal(live.closes, 1);
  assert.deepEqual(live.browser.controls, ["Back", "Forward", "address", "Take over"]);
  assert.equal(live.browser.address, "https://linear.app/acme");
  assert.equal(live.browser.tabs, "2", "the agent's two tabs: one compact menu in the address, not a strip");
  const held = drawn({ overview: "fixture", answers: { "agentBrowser.list": agent("paused") }, steps: [OPEN, BROWSER] }).steps[1];
  assert.equal(held.browser.takeOver, "Hand back");
  const ended = drawn({ overview: "fixture", answers: { "agentBrowser.list": agent("ended") }, steps: [OPEN, BROWSER] }).steps[1];
  assert.ok(!ended.browser.controls.includes("Take over") && !ended.browser.controls.includes("Hand back"), "once the agent's access ended there is nothing to take over or hand back");
});

test("a cloud chat's browser carries Take over while the agent works in it, shows it live once taken, and Hand back gives it back", { skip: noWeb }, () => {
  const TAKE = { click: "[data-browser-toolbar] [data-take-over]" };
  const out = drawn({ overview: "fixture", items: ITEMS, status: "running", answers: { "liveBrowser.takeoverHeld": { held: false }, "liveBrowser.takeOver": { held: true, asked: false, request_id: null, site: null }, "liveBrowser.handBack": { finished: true, told: true } }, steps: [OPEN, BROWSER, TAKE, TAKE] });
  const [, before, taken, back] = out.steps;
  assert.equal(before.browser.takeOver, "Take over");
  assert.equal(before.browser.takeoverLive, false);
  assert.equal(taken.browser.takeOver, "Hand back");
  assert.equal(taken.browser.takeoverLive, true, "the person's live view of the cloud browser covers the panel");
  assert.equal(back.browser.takeOver, "Take over");
  assert.equal(back.browser.takeoverLive, false);
  assert.deepEqual(out.calls.filter((call) => call.method.startsWith("liveBrowser.")), [
    { method: "liveBrowser.takeOver", payload: { sessionId: "chat-1" } },
    { method: "liveBrowser.handBack", payload: { sessionId: "chat-1" } },
  ]);
});

test("a cloud chat's browser offers no Take over once the agent has stopped working in it", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", items: ITEMS, steps: [OPEN, BROWSER] });
  assert.equal(out.steps[1].browser.takeOver ?? null, null);
});

test("a take-over the platform did not grant leaves Take over and no live view", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", items: ITEMS, status: "running", answers: { "liveBrowser.takeOver": { held: false, asked: true, request_id: "req-1", site: null } }, steps: [OPEN, BROWSER, { click: "[data-browser-toolbar] [data-take-over]" }] });
  const taken = out.steps[2];
  assert.equal(taken.browser.takeOver, "Take over");
  assert.equal(taken.browser.takeoverLive, false);
  assert.equal(taken.browser.takeoverError, null);
});

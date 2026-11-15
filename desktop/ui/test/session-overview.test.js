"use strict";

// The right panel on the Mac: a strip of tabs as Codex's side panel, the Summary pinned first and every view, document
// and pull request a tab of its own, drawn by the real panel (dock.mjs), the real Summary (session-overview.mjs) and
// the model generated from the web's (web-session-overview.mjs), in a DOM (`support/render-overview.mjs`), from the
// fixture the web's tests draw.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const FIXTURE = path.join(__dirname, "..", "..", "..", "ts", "packages", "uikit-components", "src", "session-overview-fixture.json");
const noWeb = fs.existsSync(FIXTURE) ? false : "the shared fixture is not beside this checkout";
const load = (name) => import(pathToFileURL(path.join(__dirname, "..", "src", name)).href);
// The panel opens on its New tab; most cases then look at the Summary pinned first.
const OPEN = { click: "[data-panel-toggle]", then: '.dock-strip [data-dock-tab="status-update"] [role="tab"]' };
const row = (id) => ({ click: `[data-overview-row="${id}"] button.row` });
const TAB = (title) => ({ click: `.dock-strip [data-dock-tab]:has(.dock-tab-title[title="${title}"]) [role="tab"]` });
const LAUNCH = (key) => [{ click: ".dock-new" }, { click: `[data-new-tab-view="${key}"]` }];
const SUMMARY = { click: '.dock-strip [data-dock-tab="status-update"] [role="tab"]' };
const CLOSE = (key) => ({ click: `.dock-strip [data-dock-tab="${key}"] .dock-tab-close` });

function drawn(input) {
  const run = spawnSync(process.execPath, [path.join(__dirname, "support", "render-overview.mjs"), JSON.stringify(input)], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
}

test("the panel opens on one New tab beside the Summary, which is pinned first with the five sections in their fixed order", { skip: noWeb }, async () => {
  const { OVERVIEW_SECTIONS, overviewView } = await load("web-session-overview.mjs");
  const { harnessName } = await load("task-story-model.mjs");
  const out = drawn({ overview: "fixture", steps: [{ click: "[data-panel-toggle]" }, SUMMARY] });
  assert.deepEqual(out.first, { open: false });
  const opened = out.steps[0];
  assert.deepEqual([opened.strip, opened.active, opened.view], [["Summary", "New tab"], "New tab", "new-tab"], "the New tab is on screen");
  assert.equal(opened.launcher?.focused, true, "with the caret in its address field");
  const shown = out.steps[1];
  assert.deepEqual([shown.strip, shown.active, shown.pinned, shown.closers], [["Summary", "New tab"], "Summary", ["Summary"], 1], "the Summary is pinned and has no ×; one New tab stands beside it");
  assert.deepEqual(shown.tablists, ["Panel tabs"]);
  assert.equal(shown.view, "overview");
  assert.deepEqual(shown.sections.map((section) => section.id), OVERVIEW_SECTIONS);
  assert.deepEqual(shown.sections.map((section) => section.title), ["Needs you", "Environment", "Outputs", "Changes", "Runs"]);
  const model = overviewView(JSON.parse(fs.readFileSync(FIXTURE, "utf8")), { engine: harnessName, now: Date.parse("2026-11-09T10:00:00.000Z") });
  for (const [index, section] of model.entries()) {
    const seen = shown.sections[index];
    assert.equal(seen.title, section.title);
    assert.deepEqual(seen.rows.map((entry) => [entry.id, entry.title]), section.rows.map((entry) => [entry.id, entry.title]), section.id);
    assert.equal(seen.collapsed, section.collapsed);
  }
  assert.deepEqual(out.calls, [{ method: "workspace.overview", payload: { sessionId: "chat-1" } }], "one read of the one operation");
});

test("a section with nothing in it is not shown; goal and progress are not drawn, and spend is one quiet line at the foot", () => {
  const overview = { session_id: "chat-1", title: null, sections: [
    { id: "spend", total_usd: "0.500000", rows: [{ id: "model", amount_usd: "0.500000" }] },
    { id: "outputs", rows: [] },
    { id: "runs", rows: [], finished: 0 },
    { id: "made-up", rows: [{ id: "x" }] },
    { id: "goal", rows: [{ id: "goal", goal: "Ship it", status_line: null, state: "working" }] },
    { id: "changes", rows: [{ id: "pr:1", kind: "pull_request", title: "Ship it", url: null, repo: null, state: "open", additions: null, deletions: null, checks: null }] },
  ] };
  const shown = drawn({ overview, steps: [OPEN] }).steps[0];
  assert.deepEqual(shown.sections.map((section) => section.id), ["changes"]);
  assert.equal(shown.spend, "This session: $0.50");
});

test("people show as avatars beside the title only when more than one person is in the Session; the spend line opens the receipts", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, { click: "[data-overview-spend]" }] });
  assert.equal(out.steps[0].people, 2);
  assert.deepEqual(out.pages, [["settings", { section: "billing" }]]);
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const alone = { ...fixture, sections: fixture.sections.map((section) => (section.id === "members_plugins" ? { ...section, rows: section.rows.filter((entry) => entry.id !== "person:fu") } : section)) };
  assert.equal(drawn({ overview: alone, steps: [OPEN] }).steps[0].people, 0);
});

test("a section shows at most its cap, the rest behind more, and finished runs fold into a count", { skip: noWeb }, async () => {
  const { OVERVIEW_ROW_CAP } = await load("web-session-overview.mjs");
  const out = drawn({ overview: "fixture", steps: [OPEN, { click: '[data-overview-section="runs"] [data-overview-more]' }, { click: '[data-overview-section="runs"] [data-overview-more]' }] });
  const by = (step) => Object.fromEntries(step.sections.map((section) => [section.id, section]));
  const capped = by(out.steps[0]);
  for (const [id, cap] of Object.entries(OVERVIEW_ROW_CAP)) if (capped[id]) assert.ok(capped[id].rows.length <= cap, id);
  assert.equal(capped.runs.rows.length, 5);
  assert.equal(capped.runs.more, "2 more");
  assert.equal(capped.runs.collapsed, "4 finished");
  assert.equal(capped.outputs.more, "2 more");
  assert.equal(capped.environments.more, null);
  const opened = by(out.steps[1]);
  assert.equal(opened.runs.rows.length, 7);
  assert.equal(opened.runs.more, "Show less");
  assert.equal(opened.outputs.rows.length, 5, "only the section asked for opens");
  assert.equal(by(out.steps[2]).runs.rows.length, 5);
});

test("every row carries at most one mark at its end, the one the shared model gives it", { skip: noWeb }, () => {
  const shown = drawn({ overview: "fixture", steps: [OPEN] }).steps[0];
  const marks = Object.fromEntries(shown.sections.flatMap((section) => section.rows.map((entry) => [entry.id, entry.marks])));
  for (const [id, list] of Object.entries(marks)) assert.ok(list.length <= 1, id);
  assert.deepEqual(["ask-1", "ask-2", "ask-3", "wallet"].map((id) => marks[id]), [["go:View"], ["go:View"], ["go:View"], ["go:View"]], "every Needs-you row has the one button, View");
  assert.deepEqual(marks.run_a, ["stop:Stop"]);
  assert.deepEqual(marks["browser:sess_root"], ["take_over:Take over"]);
  assert.deepEqual(marks["cloud:sess_root"], ["open:Open"]);
  assert.deepEqual(marks["file:1"], ["type:Spreadsheet"]);
  assert.deepEqual(marks["pr:1"], ["checks:Checks 5/6"]);
  const runs = shown.sections.find((section) => section.id === "runs").rows;
  assert.match(runs[0].detail, /^Claude Code · claude-sonnet-4-6 on your Claude plan · (\d+h \d\dm|\d+m \d\ds|\d+s)$/, "a running row shows how long it has run");
  assert.equal(runs[2].detail, "Hermes · gpt-5.2 · Queued", "a row that is not running shows no duration");
});

test("a row of the Summary opens a tab of its own, or brings it forward, and a tab keeps what it held", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [
    OPEN, ...LAUNCH("task-story"), { type: '[data-draft="task-story"]', value: "half a thought" }, SUMMARY, ...LAUNCH("task-story"),
    SUMMARY, row("run_a"), SUMMARY, row("pr:1"), SUMMARY, row("file:1"), SUMMARY, row("browser:sess_root"),
  ] });
  const [, , story, , home, , again, , runs, , review, , files, , browser] = out.steps;
  assert.deepEqual([story.strip, story.active, story.view], [["Summary", "Story"], "Story", "task-story"]);
  assert.deepEqual([home.active, home.view, home.strip], ["Summary", "overview", ["Summary", "Story"]], "the Summary is a tab, not a page the others replace");
  assert.deepEqual([again.strip, again.draft], [["Summary", "Story"], "half a thought"], "choosing a tab already open brings it forward with what it held");
  assert.deepEqual([runs.active, runs.view], ["Background tasks", "subagents"]);
  assert.deepEqual([review.active, review.view, review.mode, review.pr], ["PR #412", "code", "pr", "https://github.com/acme/web/pull/412"], "a pull request's review is a tab named by its number");
  assert.deepEqual([files.view, files.mode, files.source], ["code", "files", "shared"]);
  assert.deepEqual(files.strip, ["Summary", "Story", "Background tasks", "PR #412", "files"], "each mode of the Code area is a tab of its own");
  assert.equal(browser.active, "Browser");
  assert.equal(browser.heads, 2, "the browser keeps its own toolbar under the strip");
  assert.equal(browser.browser.controls.includes("Back to overview"), false);
});

test("an output that is an artifact opens as a document tab; its × and Esc close it and the tab beside it comes back", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, row("artifact:1"), { click: ".dock-strip .is-on .dock-tab-close" }, SUMMARY, row("artifact:1"), { key: "Escape" }] });
  assert.deepEqual([out.steps[1].document, out.steps[1].strip.length, out.steps[1].closers], [true, 3, 2]);
  assert.deepEqual([out.steps[2].document, out.steps[2].active, out.steps[2].strip], [false, "New tab", ["Summary", "New tab"]]);
  assert.equal(out.steps[4].document, true);
  assert.deepEqual([out.steps[5].active, out.steps[5].strip], ["New tab", ["Summary", "New tab"]]);
});

test("the + opens the New tab, the browser's start page: the address field holds the caret, the sites come first and the views this chat can open after them", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, { click: ".dock-new" }, { click: '[data-new-tab-view="task-story"]' }] });
  const launcher = out.steps[1];
  assert.deepEqual([launcher.active, launcher.view, launcher.heads], ["New tab", "new-tab", 2], "the browser's one toolbar row under the strip");
  assert.deepEqual([launcher.launcher.address, launcher.launcher.focused], ["Search or enter a site", true]);
  assert.equal(launcher.launcher.hint, "Type a site, or ask the agent to open one", "with no site to list, the one line of hint");
  assert.deepEqual(launcher.launcher.views, ["Background tasks", "Story", "code", "diffstat", "git", "pr", "files", "Terminal", "Browser", "Computer", "Side chat"], "in place order, each mode of the Code area once");
  assert.deepEqual([out.steps[2].strip, out.steps[2].active], [["Summary", "Story"], "Story"], "the view takes the New tab's place");
});

test("an address and Return turn the New tab into a browser page, in its place on the strip", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, { click: ".dock-new" }, { type: "[data-new-tab] .browser-address", value: "github.com", input: true }, { submit: "[data-new-tab] [data-browser-toolbar]" }] });
  const shown = out.steps.at(-1);
  assert.deepEqual([shown.strip, shown.active], [["Summary", "Browser"], "Browser"], "no second tab: the New tab became the page");
  assert.equal(shown.launcher, null);
});

test("a chat with no browser yet keeps the address field; Return says why in one line", { skip: noWeb }, () => {
  const out = drawn({ chat: { sessionId: null }, steps: [OPEN, { click: ".dock-new" }, { type: "[data-new-tab] .browser-address", value: "github.com", input: true }, { submit: "[data-new-tab] [data-browser-toolbar]" }] });
  const shown = out.steps.at(-1);
  assert.equal(shown.active, "New tab");
  assert.equal(shown.launcher.notice, "The browser opens once this chat has started.");
});

test("closed tabs come back: ⌘W closes the tab on screen, ⇧⌘T reopens it, and Recently closed lists it", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, ...LAUNCH("task-story"), { command: "close" }, { command: "new" }, { command: "reopen" }] });
  out.steps.splice(1, 1);
  assert.deepEqual([out.steps[2].strip, out.steps[2].active], [["Summary"], "Summary"]);
  const at = out.steps[3].launcher.views.lastIndexOf("Story");
  assert.equal(out.steps[3].launcher.marks[at], "⇧⌘T", "the New tab lists the tab closed last under Recently closed, with its key");
  assert.equal(out.steps[4].strip.includes("Story"), true);
  assert.equal(out.steps[4].active, "Story");
});

test("a tab's menu closes it, the others, those to the right or all of them; the Summary always stays", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, ...LAUNCH("task-story"), SUMMARY, row("run_a"), SUMMARY, { menu: "Story" }] });
  assert.deepEqual(out.menus[0].slice(0, 4), ["Close⌘W", "Close other tabs", "Close tabs to the right", "Close all tabs…"]);
  const summary = drawn({ overview: "fixture", steps: [OPEN, { menu: "Summary" }] });
  assert.equal(summary.menus[0].some((item) => item.startsWith("Close⌘W")), false, "the Summary cannot be closed, so its menu has no Close");
  assert.equal(summary.menus[0].some((item) => item.endsWith("(off)")), false, "a tab's menu lists only what applies to it");
});

test("View puts the keyboard on the card in the conversation; an empty balance opens billing", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, row("ask-1"), row("wallet")] });
  assert.equal(out.steps[1].focused, "m-6", "the card whose message the row names, part suffix or not");
  assert.equal(out.steps[1].active, "Summary", "the panel stays where it was");
  assert.deepEqual(out.pages, [["settings", { section: "billing" }]]);
});

test("Stop on a running row is the existing run control, and the overview is read again", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, { click: '[data-overview-row="run_b"] [data-overview-mark="stop"]' }] });
  assert.deepEqual(out.calls.map((call) => call.method), ["workspace.overview", "sessions.stopRun", "workspace.overview"]);
  assert.deepEqual(out.calls[1].payload, { sessionId: "sess_helper", runId: "run_b" });
  assert.equal(out.steps[1].active, "Summary", "Stop does not open the row");
  const refused = drawn({ overview: "fixture", stopRefused: true, steps: [OPEN, { click: '[data-overview-row="run_a"] [data-overview-mark="stop"]' }] });
  assert.deepEqual(refused.calls.map((call) => call.method), ["workspace.overview", "sessions.stopRun"], "a refused stop does not pretend it worked");
});

test("loading, a failed read with Try again, and nothing yet are the shared states", () => {
  const failed = drawn({ overview: "fail", steps: [OPEN, { retry: true, click: ".empty-action button" }] });
  assert.equal(failed.steps[0].state, "error:Couldn't load the summary. Try again.");
  assert.equal(failed.steps[0].retry, "Try again");
  assert.equal(failed.steps[1].state, "empty:Nothing here yet. Send a message to start.", "the read answered, with nothing in it yet");
  assert.equal(drawn({ overview: "hang", steps: [OPEN] }).steps[0].state, "loading:Loading the overview");
  const nothing = drawn({ chat: { sessionId: null }, viewsOff: ["subagents", "task-story", "code", "computer"], steps: [OPEN] }).steps[0];
  assert.equal(nothing.state, "empty:Nothing here yet. Send a message to start.");
  assert.deepEqual(nothing.sections, []);
  const local = drawn({ chat: { sessionId: null, local: true }, steps: [OPEN] });
  assert.deepEqual(local.calls, [], "a chat on this Mac has no cloud Session to read");
  assert.equal(local.steps[0].active, "Summary");
});

test("the context shows only when nearly full", async () => {
  const { CONTEXT_NEARLY_FULL } = await load("web-session-overview.mjs");
  const goal = { id: "outputs", rows: [{ id: "file:1", kind: "file", name: "notes.md", display_kind: "file.markdown", path: "notes.md", artifact_id: null, version: null }] };
  const context = (percent) => drawn({ overview: { session_id: "chat-1", title: null, sections: [goal], ...(percent === undefined ? {} : { context_percent: percent }) }, steps: [OPEN] }).steps[0].context;
  assert.equal(context(undefined), null);
  assert.equal(context(CONTEXT_NEARLY_FULL - 1), null);
  assert.equal(context(CONTEXT_NEARLY_FULL), `Context ${CONTEXT_NEARLY_FULL}% full`);
});

test("an agent's show of the status brings the Summary forward, and any other show opens or brings forward its tab", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [{ show: { kind: "status_update" } }, { show: { kind: "story" } }, { show: { kind: "pull_request", url: "https://github.com/o/r/pull/7" } }, { show: { kind: "story" } }] });
  assert.deepEqual([out.steps[0].active, out.steps[0].view], ["Summary", "overview"]);
  assert.deepEqual([out.steps[1].active, out.steps[1].view], ["Story", "task-story"]);
  assert.deepEqual([out.steps[2].active, out.steps[2].view, out.steps[2].mode, out.steps[2].pr], ["PR #7", "code", "pr", "https://github.com/o/r/pull/7"]);
  assert.deepEqual([out.steps[3].active, out.steps[3].strip], ["Story", ["Summary", "Story", "PR #7"]]);
});

test("a blind comparison has no Summary: the panel opens on the New tab, and a show of the status does not bring it back", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", chat: { blind: true }, steps: [OPEN, { show: { kind: "status_update" } }, { click: '[data-new-tab-view="task-story"]' }] });
  const shown = out.steps[0];
  assert.deepEqual([shown.strip, shown.pinned, shown.view], [["New tab"], [], "new-tab"]);
  assert.deepEqual(shown.sections, []);
  assert.deepEqual(out.calls, [], "the Summary names agent, engine and model, so it is not even read");
  assert.equal(out.steps[1].view, "new-tab");
  assert.deepEqual([out.steps[2].strip, out.steps[2].view], [["Story"], "task-story"]);
});

test("the overview's own model: what an answer is, which page settles a row, and which card a request waits on", async () => {
  const { readOverview, settingsPage, hasRunningRun, toggleExpanded, revealConversationCard } = await load("session-overview-model.mjs");
  assert.equal(readOverview(null), null);
  assert.equal(readOverview({ sections: [] }), null);
  const read = readOverview({ session_id: "s", title: 4, context_percent: 90, sections: [{ id: "goal", rows: [] }, { id: "spend", rows: [], total_usd: "0" }, { id: "nope", rows: [] }, { id: "runs" }, null] });
  assert.deepEqual(read, { session_id: "s", title: null, sections: [{ id: "spend", rows: [], total_usd: "0" }], context_percent: 90 }, "goal and progress are no longer read; spend and members are, for the foot and the header");
  assert.deepEqual(settingsPage({ to: "settings", tab: "members" }), ["settings", { section: "members" }]);
  assert.deepEqual(settingsPage({ to: "settings", tab: "billing" }), ["settings", { section: "billing" }]);
  assert.deepEqual(settingsPage({ to: "settings", tab: "plugins" }), ["plugins", null]);
  assert.deepEqual(settingsPage({ to: "receipts" }), ["settings", { section: "billing" }]);
  assert.equal(settingsPage({ to: "story" }), null);
  assert.equal(hasRunningRun({ sections: [{ id: "runs", rows: [{ state: "queued" }] }] }), false);
  assert.equal(hasRunningRun({ sections: [{ id: "runs", rows: [{ state: "queued" }, { state: "running" }] }] }), true);
  assert.deepEqual(toggleExpanded(toggleExpanded([], "runs"), "runs"), []);
  const seen = [];
  const card = (message, form) => ({ getAttribute: (name) => (name === "data-question-message" ? message : form), scrollIntoView: () => seen.push(`scroll:${message}`), querySelector: () => ({ focus: () => seen.push(`focus:${message}`) }) });
  const cards = [card("m-1", "confirm"), card("m-2", "options")];
  const root = { querySelectorAll: (selector) => (selector === "[data-question-message]" ? cards : cards) };
  assert.equal(revealConversationCard("m-1#0", root), true);
  assert.equal(revealConversationCard(null, root), true, "with no message, the last card that asks");
  assert.deepEqual(seen, ["scroll:m-1", "focus:m-1", "scroll:m-2", "focus:m-2"]);
  assert.equal(revealConversationCard("m-1", { querySelectorAll: () => [] }), false);
});

test("the Mac's model is the web's, generated: the sync script writes it and the package's sync and check run it", () => {
  const ui = path.join(__dirname, "..");
  const scripts = JSON.parse(fs.readFileSync(path.join(ui, "package.json"), "utf8")).scripts;
  assert.match(scripts["sync:web"], /node scripts\/sync-web-session-overview\.js(?! --check)/);
  assert.match(scripts["check:web"], /node scripts\/sync-web-session-overview\.js --check/);
  const generated = fs.readFileSync(path.join(ui, "src", "web-session-overview.mjs"), "utf8");
  assert.match(generated, /^\/\/ Generated by scripts\/sync-web-session-overview\.js/);
  if (!noWeb) assert.equal(generated, require("../scripts/sync-web-session-overview.js").render());
  const view = fs.readFileSync(path.join(ui, "src", "session-overview.mjs"), "utf8");
  assert.match(view, /from "\.\/web-session-overview\.mjs"/);
  assert.match(view, /bridge\.workspace\.overview\(/, "the panel reads the one operation");
  assert.doesNotMatch(view, /bridge\.(?!workspace\.overview|sessions\.stopRun)\w+\.\w+\(/, "and assembles nothing from other calls");
});

test("a chat on this Mac shows where its agent works: This Mac with the agent, then the folder by name with its path", async () => {
  const { localEnvironment } = await load("session-overview-model.mjs");
  const section = localEnvironment({ agent: "claude_code", folder: "/Users/someone/Projects/qa-project/" }, { engine: () => "Claude Code" });
  assert.equal(section.id, "environments");
  assert.equal(section.title, "Environment");
  assert.deepEqual(section.rows.map((row) => [row.title, row.detail]), [["This Mac", "Claude Code"], ["qa-project", "~/Projects/qa-project"]]);
  assert.ok(section.rows.every((row) => !row.open && !row.mark), "the rows open nothing");
  assert.deepEqual(localEnvironment({ agent: null, folder: "" }).rows.map((row) => row.id), ["mac"]);
  const inRepo = localEnvironment({ agent: "codex", folder: "/Users/someone/guild" }, { branch: "claude/mac-cc-parity" });
  assert.deepEqual(inRepo.rows.map((row) => [row.id, row.title]), [["mac", "This Mac"], ["folder", "guild"], ["branch", "claude/mac-cc-parity"]]);
  assert.equal(localEnvironment(null), null);
});

test("the Terminal tab runs a command in a cloud chat's sandbox and shows what it printed and how it ended", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", answers: { "workspace.exec": { exit_code: 2, stdout: "hello\n", stderr: "warn\n", truncated: false, timed_out: false } }, steps: [
    OPEN, { click: ".dock-new" }, { click: '[data-new-tab-view="terminal"]' },
    { type: ".terminal-input input", value: "echo hello", input: true }, { submit: ".terminal-input" },
  ] });
  const shown = out.steps.at(-1);
  assert.equal(shown.active, "Terminal");
  assert.match(shown.terminal.place, /cloud computer/);
  assert.deepEqual(shown.terminal.entries, ["$ echo hellohello warn Exited with 2"]);
  assert.deepEqual(out.calls.filter((call) => call.method === "workspace.exec").map((call) => call.payload), [{ sessionId: "chat-1", command: "echo hello" }]);
});

test("a tab's menu pins, splits and opens it in a new window; Summary has none of these", { skip: noWeb }, () => {
  const out = drawn({ overview: "fixture", steps: [OPEN, { click: ".dock-new" }, { click: '[data-new-tab-view="task-story"]' }, SUMMARY, { menu: "Story" }] });
  const rows = out.menus[0];
  for (const row of ["Pin tab", "Rename…", "Open in split view", "Open in new window"]) assert.ok(rows.some((entry) => entry.startsWith(row)), row);
  const summary = drawn({ overview: "fixture", steps: [OPEN, { menu: "Summary" }] }).menus[0];
  assert.ok(!summary.some((entry) => entry.startsWith("Pin tab")) && !summary.some((entry) => entry.startsWith("Rename")));
});

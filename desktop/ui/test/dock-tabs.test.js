"use strict";

// The panel's tabs as a model (dock-model.mjs): the Summary pinned first, one tab per view, mode and document, and
// the ways tabs close and come back.

const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../src/dock-model.mjs");
const TOOLS = [
  { id: "status-update", title: "Summary" },
  { id: "task-story", title: "Story" },
  { id: "subagents", title: "Background tasks" },
  { id: "code", title: "Code", views: () => ["code", "diffstat", "git", "pr", "files"].map((id) => ({ id, label: id })) },
];
const CONTEXT = { chat: { id: "chat-1" } };

test("the Summary is pinned first and never closes; every other tab opens after it in the order opened", async () => {
  const { initialDock, openTool, panelKeys, closeTab, closable, togglePanel } = await load();
  assert.deepEqual(panelKeys(togglePanel(initialDock(), TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update", "new-tab"], "a panel opened on nothing but the Summary gets one New tab");
  let state = openTool(initialDock(), "subagents", null, TOOLS, CONTEXT);
  state = openTool(state, "task-story", null, TOOLS, CONTEXT);
  assert.deepEqual(panelKeys(state, TOOLS, CONTEXT), ["status-update", "subagents", "task-story"]);
  assert.equal(closable("status-update"), false);
  assert.equal(closeTab(state, "status-update", TOOLS, CONTEXT), state);
});

test("each mode of a view with modes is a tab of its own, and a request names the mode's tab", async () => {
  const { initialDock, openTool, panelKeys, tabLabel } = await load();
  let state = openTool(initialDock(), "code", { view: "diffstat" }, TOOLS, CONTEXT);
  state = openTool(state, "code", { view: "pr", prUrl: "https://github.com/o/r/pull/9" }, TOOLS, CONTEXT);
  state = openTool(state, "code", { path: "src/app.ts" }, TOOLS, CONTEXT);
  assert.deepEqual(panelKeys(state, TOOLS, CONTEXT), ["status-update", "code:diffstat", "code:pr", "code:code"]);
  assert.equal(tabLabel("code:pr", state, TOOLS, CONTEXT).title, "PR #9");
  assert.equal(tabLabel("code:code", state, TOOLS, CONTEXT).title, "app.ts");
});

test("closing the tab on screen brings its right-hand neighbour forward, else the left", async () => {
  const { initialDock, openTool, closeTab, selectTab } = await load();
  let state = ["subagents", "task-story"].reduce((current, id) => openTool(current, id, null, TOOLS, CONTEXT), initialDock());
  state = selectTab(state, "subagents");
  assert.equal(closeTab(state, "subagents", TOOLS, CONTEXT).active, "task-story");
  assert.equal(closeTab(selectTab(state, "task-story"), "task-story", TOOLS, CONTEXT).active, "subagents");
});

test("close others, to the right and all leave the Summary; a blind chat with nothing left closes the panel", async () => {
  const { initialDock, openTool, panelKeys, closeOtherTabs, closeTabsToTheRight, closeAllTabs, closeTab } = await load();
  const state = ["subagents", "task-story", "code"].reduce((current, id) => openTool(current, id, null, TOOLS, CONTEXT), initialDock());
  assert.deepEqual(panelKeys(closeOtherTabs(state, "task-story", TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update", "task-story"]);
  assert.deepEqual(panelKeys(closeTabsToTheRight(state, "subagents", TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update", "subagents"]);
  assert.deepEqual(panelKeys(closeAllTabs(state, TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update"]);
  const blind = TOOLS.filter((tool) => tool.id !== "status-update");
  const alone = openTool(initialDock(), "task-story", null, blind, CONTEXT);
  assert.deepEqual([closeTab(alone, "task-story", blind, CONTEXT).open, closeTab(alone, "task-story", blind, CONTEXT).active], [false, null]);
});

test("a closed tab comes back with what it was asked to show; a closed document stays closed for the agent", async () => {
  const { initialDock, openTool, openDocument, closeTab, reopenTab, recentlyClosed, documentKey } = await load();
  let state = openTool(initialDock(), "code", { view: "pr", prUrl: "https://github.com/o/r/pull/9" }, TOOLS, CONTEXT);
  state = openDocument(state, { artifactId: "a1" }, "notes.md");
  state = closeTab(state, documentKey("artifact:a1"), TOOLS, CONTEXT);
  state = closeTab(state, "code:pr", TOOLS, CONTEXT);
  assert.deepEqual(recentlyClosed(state, TOOLS, CONTEXT).map((entry) => entry.key), ["code:pr", documentKey("artifact:a1")]);
  assert.equal(openDocument(state, { artifactId: "a1" }, "", { agent: true }), state, "the agent does not reopen what the person closed");
  state = reopenTab(state, TOOLS, CONTEXT);
  assert.deepEqual([state.active, state.payloads["code:pr"].payload.prUrl], ["code:pr", "https://github.com/o/r/pull/9"]);
  state = reopenTab(state, TOOLS, CONTEXT);
  assert.equal(state.active, documentKey("artifact:a1"));
});

test("past twelve documents the one opened longest ago that is not on screen gives way", async () => {
  const { initialDock, openDocument, selectTab, documentKey } = await load();
  let state = openDocument(initialDock(), { artifactId: "first" }, "first");
  for (let at = 0; at < 11; at += 1) state = openDocument(state, { artifactId: `n${at}` }, `n${at}`);
  state = selectTab(state, documentKey("artifact:first"));
  state = openDocument(state, { artifactId: "last" }, "last", { background: true });
  assert.equal(state.documents.length, 12);
  assert.ok(state.documents.some((entry) => entry.id === "artifact:first"), "the document on screen stays");
  assert.ok(!state.documents.some((entry) => entry.id === "artifact:n0"));
  assert.ok(!state.strip.includes(documentKey("artifact:n0")));
});

test("the panel switch returns to the tab that was showing, and a chat with no tab at all opens the New tab", async () => {
  const { initialDock, openTool, togglePanel, panelKeys, closeTab, activeKey, NEW_TAB } = await load();
  const opened = openTool(initialDock(), "task-story", null, TOOLS, CONTEXT);
  assert.equal(togglePanel(togglePanel(opened, TOOLS, CONTEXT), TOOLS, CONTEXT).active, "task-story");
  const blind = TOOLS.filter((tool) => tool.id !== "status-update");
  assert.equal(togglePanel(initialDock(), blind, CONTEXT).active, NEW_TAB);
  const summary = togglePanel(initialDock(), TOOLS, CONTEXT);
  assert.deepEqual([summary.active, summary.strip], [NEW_TAB, [NEW_TAB]], "a panel holding only the Summary opens on one New tab beside it");
  assert.deepEqual(panelKeys(summary, TOOLS, CONTEXT), ["status-update", NEW_TAB], "the Summary stays pinned first");
  const reopened = togglePanel(togglePanel(summary, TOOLS, CONTEXT), TOOLS, CONTEXT);
  assert.deepEqual([reopened.active, reopened.strip], [NEW_TAB, [NEW_TAB]], "reopening returns to the New tab, still one");
  assert.equal(activeKey(closeTab(summary, NEW_TAB, TOOLS, CONTEXT), TOOLS, CONTEXT), "status-update", "closing the New tab returns to the Summary");
  const onSummary = togglePanel(closeTab(summary, NEW_TAB, TOOLS, CONTEXT), TOOLS, CONTEXT);
  const back = togglePanel(onSummary, TOOLS, CONTEXT);
  assert.deepEqual([back.active, back.strip], ["status-update", []], "only the first opening offers the New tab; reopening restores the Summary it was left on");
});

test("while the agent drives its browser, opening the panel shows its Browser tab", async () => {
  const { initialDock, togglePanel, openTool } = await load();
  const tools = [...TOOLS, { id: "browser", title: "Browser", optIn: true }];
  const driving = { ...CONTEXT, agentBrowsing: true };
  assert.equal(togglePanel(initialDock(), tools, driving).active, "browser");
  const closed = togglePanel(openTool(initialDock(), "task-story", null, tools, CONTEXT), tools, CONTEXT);
  assert.equal(togglePanel(closed, tools, driving).active, "browser");
  assert.equal(togglePanel(initialDock(), TOOLS, driving).active, "new-tab", "a chat with no browser view keeps its own opening");
});

test("choosing on the New tab turns it into the view or the page, in its place; a view already open comes forward", async () => {
  const { initialDock, openTool, openNewTab, panelKeys, replaceNewTab, NEW_TAB } = await load();
  let state = openNewTab(openTool(initialDock(), "subagents", null, TOOLS, CONTEXT));
  state = openTool(state, "code", { view: "diffstat" }, TOOLS, CONTEXT);
  state = openNewTab(state);
  assert.deepEqual(panelKeys(state, TOOLS, CONTEXT), ["status-update", "subagents", NEW_TAB, "code:diffstat"]);
  const page = replaceNewTab(state, "browser", { url: "https://github.com/" }, [...TOOLS, { id: "browser", title: "Browser" }], CONTEXT);
  assert.deepEqual([page.active, page.strip], ["browser", ["subagents", "browser", "code:diffstat"]]);
  assert.deepEqual(page.payloads.browser.payload, { url: "https://github.com/" });
  const forward = replaceNewTab(state, "subagents", null, TOOLS, CONTEXT);
  assert.deepEqual([forward.active, forward.strip], ["subagents", ["subagents", "code:diffstat"]]);
});

test("a pinned tab moves to the front after the Summary and stays through close others, to the right and all", async () => {
  const { initialDock, openTool, panelKeys, togglePin, closeOtherTabs, closeAllTabs, closeTabsToTheRight, isPinned } = await load();
  let state = ["subagents", "task-story", "code"].reduce((current, id) => openTool(current, id, null, TOOLS, CONTEXT), initialDock());
  state = togglePin(state, "code:code");
  assert.deepEqual(panelKeys(state, TOOLS, CONTEXT), ["status-update", "code:code", "subagents", "task-story"]);
  assert.equal(isPinned(state, "code:code"), true);
  assert.deepEqual(panelKeys(closeOtherTabs(state, "subagents", TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update", "code:code", "subagents"]);
  assert.deepEqual(panelKeys(closeAllTabs(state, TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update", "code:code"]);
  assert.deepEqual(panelKeys(closeTabsToTheRight(state, "status-update", TOOLS, CONTEXT), TOOLS, CONTEXT), ["status-update", "code:code"]);
  assert.equal(togglePin(state, "status-update"), state, "the Summary is not pinned or unpinned");
  assert.deepEqual(panelKeys(togglePin(state, "code:code"), TOOLS, CONTEXT), ["status-update", "subagents", "task-story", "code:code"]);
});

test("a renamed tab shows the name given, an empty name gives its own back, and closing forgets it", async () => {
  const { initialDock, openTool, renameTab, tabLabel, closeTab } = await load();
  let state = openTool(initialDock(), "task-story", null, TOOLS, CONTEXT);
  state = renameTab(state, "task-story", "  Release notes  ");
  assert.equal(tabLabel("task-story", state, TOOLS, CONTEXT).title, "Release notes");
  assert.equal(tabLabel("task-story", renameTab(state, "task-story", ""), TOOLS, CONTEXT).title, "Story");
  assert.deepEqual(closeTab(state, "task-story", TOOLS, CONTEXT).labels, {});
});

test("split view shows a second tab beside the one on screen; choosing it swaps them, closing either ends the split", async () => {
  const { initialDock, openTool, selectTab, splitWith, splitKey, closeSplit, closeTab, mountedKeys } = await load();
  let state = ["subagents", "task-story"].reduce((current, id) => openTool(current, id, null, TOOLS, CONTEXT), initialDock());
  assert.equal(splitWith(state, "task-story"), state, "the tab on screen cannot be split beside itself");
  state = splitWith(state, "subagents");
  assert.deepEqual([state.active, splitKey(state, TOOLS, CONTEXT)], ["task-story", "subagents"]);
  assert.ok(mountedKeys(state, TOOLS, CONTEXT).includes("subagents"));
  const swapped = selectTab(state, "subagents");
  assert.deepEqual([swapped.active, splitKey(swapped, TOOLS, CONTEXT)], ["subagents", "task-story"]);
  assert.equal(splitKey(closeSplit(state), TOOLS, CONTEXT), null);
  assert.equal(splitKey(closeTab(state, "subagents", TOOLS, CONTEXT), TOOLS, CONTEXT), null);
});

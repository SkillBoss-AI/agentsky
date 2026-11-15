"use strict";
// F27/F65 and T12/T13 on the Mac: the dock gives a stand-in view its built-in tab's place, and the script host frames
// a scripted view with scripts and no same-origin, answering only that frame's own messages and only granted reads.
const test = require("node:test");
const assert = require("node:assert/strict");
const { register } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { bridgeStub } = require("./support/bridge-stub.js");

const VIEW = {
  kind: "view", id: "story", title: "Story, retold", plugin_id: "bundle:storyteller", revision_id: "rev-1", read_only: true, origin: "third_party",
  resources: [], values: {}, content: [], replaces: "task-story", script: "agentsky.ready", capabilities: ["session.events.read"],
};

test("a stand-in view takes the built-in tab's order and the built-in tab is left out; another plugin tab stays", async (t) => {
  register(pathToFileURL(path.join(__dirname, "support/renderer-loader.mjs")));
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
  }
  window.agentsky = bridgeStub({}, []);
  t.after(() => window.happyDOM.close());
  const { withViewReplacements } = await import("../src/dock-model.mjs");
  const builtIn = [{ id: "status-update", order: 10 }, { id: "task-story", order: 95 }];
  const plugins = [{ id: "plugin:bundle:storyteller:story", replaces: "task-story" }, { id: "plugin:bundle:other:card" }, { id: "plugin:bundle:x:odd", replaces: "nope" }];
  assert.deepEqual(withViewReplacements(builtIn, plugins).map((tab) => [tab.id, tab.order ?? null]), [
    ["status-update", 10], ["plugin:bundle:storyteller:story", 95], ["plugin:bundle:other:card", null], ["plugin:bundle:x:odd", null],
  ]);
  assert.deepEqual(withViewReplacements(builtIn, []).map((tab) => tab.id), ["status-update", "task-story"]);
  // Asking for the built-in view (a notification, the shell's menu) opens the stand-in that replaces it.
  const { initialDock, openTool, panelKeys, parseViewKey } = await import("../src/dock-model.mjs");
  const opened = openTool(initialDock(), "task-story", null, withViewReplacements(builtIn, plugins));
  assert.equal(opened.active, "plugin:bundle:storyteller:story");
  // A plugin view's key keeps its colons: it names the view, not a mode of a view called "plugin".
  assert.deepEqual(parseViewKey("plugin:bundle:storyteller:story"), { id: "plugin:bundle:storyteller:story", mode: null });
  assert.deepEqual(panelKeys(opened, withViewReplacements(builtIn, plugins), {}), ["status-update", "plugin:bundle:storyteller:story"]);
  assert.equal(openTool(initialDock(), "task-story", null, withViewReplacements(builtIn, [])).active, "task-story");
});

test("the Mac script host frames a scripted view without same-origin and bridges only its own, granted reads", async (t) => {
  register(pathToFileURL(path.join(__dirname, "support/renderer-loader.mjs")));
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MessageEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
  }
  window.agentsky = bridgeStub({}, []);
  t.after(() => window.happyDOM.close());
  const { html, render } = await import("htm/preact/standalone");
  const { PluginViewFrame } = await import("../src/plugin-view-frame.mjs");
  const root = document.createElement("div");
  document.body.append(root);
  const reads = [];
  render(html`<${PluginViewFrame} view=${VIEW} read=${async (capability) => { reads.push(capability); return [{ type: "agent.message", text: "done" }]; }} />`, root);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const frame = root.querySelector("iframe[data-plugin-view-scripted]");
  assert.equal(frame.getAttribute("sandbox"), "allow-scripts");
  const srcdoc = frame.getAttribute("srcdoc");
  assert.match(srcdoc, /connect-src 'none'/);
  const channel = /const channel="(v[0-9a-f]+)"/.exec(srcdoc)[1];
  const posted = [];
  const target = { postMessage: (message) => posted.push(message) };
  Object.defineProperty(frame, "contentWindow", { value: target, configurable: true });
  const send = async (data, source = target, origin = "null") => {
    window.dispatchEvent(new window.MessageEvent("message", { data, origin, source }));
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await send({ channel, type: "hello", sdk: 1, wants: ["session.events.read"] }, window);
  assert.deepEqual(posted, [], "another window is ignored");
  await send({ channel, type: "hello", sdk: 1, wants: ["session.events.read", "session.read"] });
  assert.deepEqual(JSON.parse(JSON.stringify(posted.at(-1))), { channel, type: "welcome", sdk: 1, granted: ["session.events.read"] });
  await send({ channel, type: "read", id: 1, capability: "session.read" });
  assert.equal(posted.at(-1).error, "not_granted");
  await send({ channel, type: "read", id: 2, capability: "session.events.read" });
  assert.deepEqual(reads, ["session.events.read"]);
  assert.deepEqual(JSON.parse(JSON.stringify(posted.at(-1))), { channel, type: "answer", id: 2, ok: true, value: [{ type: "agent.message", text: "done" }] });
  render(null, root);
});

test("the Mac bar switches a replaced built-in view back and forth, and the dock follows the kept choice", async (t) => {
  register(pathToFileURL(path.join(__dirname, "support/renderer-loader.mjs")));
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
  }
  window.agentsky = bridgeStub({}, []);
  t.after(() => window.happyDOM.close());
  const { html, render } = await import("htm/preact/standalone");
  const { ReplacementBar } = await import("../src/plugin-view-tabs.mjs");
  const { resolveViewCatalog, shownViews, readBuiltInChoice, chooseBuiltIn, BUILT_IN_VIEWS_KEY } = await import("../src/web-plugins.mjs");
  const { firstPartyViews } = await import("../src/web-display-map.mjs");
  const root = document.createElement("div");
  document.body.append(root);
  const chosen = [];
  render(html`<${ReplacementBar} replacing=${{ builtIn: { id: "task-story", title: "Story" }, kept: false }} choose=${(id, keep) => chosen.push([id, keep])} />`, root);
  assert.match(root.textContent, /Stands in for Story/);
  root.querySelector("button").click();
  render(html`<${ReplacementBar} replacing=${{ builtIn: { id: "task-story", title: "Story" }, kept: true }} choose=${(id, keep) => chosen.push([id, keep])} />`, root);
  assert.match(root.textContent, /The built-in Story is in use/);
  root.querySelector("button").click();
  assert.deepEqual(chosen, [["task-story", true], ["task-story", false]]);
  localStorage.setItem(BUILT_IN_VIEWS_KEY, JSON.stringify(chooseBuiltIn([], "task-story", true)));
  const kept = readBuiltInChoice(localStorage.getItem(BUILT_IN_VIEWS_KEY));
  const keys = shownViews(resolveViewCatalog(firstPartyViews(), [VIEW], { builtIn: kept })).map((view) => view.key);
  assert.ok(keys.includes("builtin:task-story") && keys.includes("bundle:storyteller/story"));
  render(null, root);
});

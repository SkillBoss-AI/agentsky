// Renders the right panel (dock.mjs) beside a stand-in chat with Preact in a DOM, with the Session overview read from
// a bridge stand-in, carries out the steps the input asks and prints what the panel showed after each as JSON. A test
// spawns this per case so each starts from a clean process. The input on argv is JSON:
//
//   { overview?: "fixture" | "empty" | "fail" | "hang" | <an overview>, chat?: {...}, viewsOff?: [...], stopRefused?: true,
//     answers?: { "group.method": value }, storage?: { key: value }, items?: [thread items], status?: the thread's status,
//     steps?: [{ click: <selector>, then?: <selector> } | { type: <selector>, value } | { show: <resource> } | { key: "Escape" }
//              | { command: "new" | "reopen" | "close" } | { menu: <tab title> }] }
//
// The detail views are stand-ins registered here under the real ids (Story, Background tasks, Code with its modes);
// the overview, the browser, the panel and its model are the real modules.
import { register, createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const input = JSON.parse(process.argv[2] ?? "{}");
const window = new Window({ url: "app://agentsky/", width: 1440, height: 900 });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "DOMRect", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const FIXTURE = fileURLToPath(new URL("../../../../ts/packages/uikit-components/src/session-overview-fixture.json", import.meta.url));
if (input.overview === "fixture" && !existsSync(FIXTURE)) { process.stdout.write(JSON.stringify({ skipped: true })); process.exit(0); }
const overview = input.overview === "fixture" ? JSON.parse(readFileSync(FIXTURE, "utf8"))
  : input.overview === "empty" ? { session_id: "chat-1", title: null, sections: [] }
  : input.overview && typeof input.overview === "object" ? input.overview : null;

const calls = [];
globalThis.window.agentsky = bridgeStub({
  "workspace.overview": () => { if (input.overview === "hang") return new Promise(() => {}); if (input.overview === "fail" && !calls.some((call) => call.method === "retry")) throw new Error("unavailable"); return overview ?? { session_id: "chat-1", title: null, sections: [] }; },
  "sessions.stopRun": () => (input.stopRefused ? { ok: false, error: "refused" } : { ok: true, runId: "run_a" }),
  "browser.ports": { ports: [], agentBrowses: false },
  "agentBrowser.list": [],
  "browserLogins.list": [],
  ...(input.answers ?? {}),
}, calls);
for (const [key, value] of Object.entries(input.storage ?? {})) window.localStorage.setItem(key, value);

const src = (name) => pathToFileURL(new URL(`../../src/${name}`, import.meta.url).pathname).href;
const { html, render } = await import("htm/preact/standalone");
// transcript.mjs first: the panel and the reader import each other, and this order lets each find the other ready.
await import(src("transcript.mjs"));
const { Dock, DockToggle, panelTabCommand, registerDockTab, showInDock, useDock } = await import(src("dock.mjs"));
const menus = [];
await import(src("session-overview.mjs"));
await import(src("terminal-panel.mjs"));
const { bindPages } = await import(src("pages.mjs"));
const pages = [];
bindPages(({ id, payload }) => pages.push([id, payload]));

const stand = (name) => (context) => html`<div data-view=${name} data-mode=${context.payload?.view ?? ""} data-pr=${context.payload?.prUrl ?? ""} data-source=${context.payload?.source ?? ""}><input data-draft=${name} /></div>`;
registerDockTab({ id: "task-story", order: 95, title: "Story", render: stand("task-story") });
registerDockTab({ id: "subagents", order: 20, title: "Background tasks", render: stand("subagents") });
registerDockTab({ id: "code", order: 30, title: "Code", views: () => ["code", "diffstat", "git", "pr", "files"].map((id) => ({ id, label: id })), render: stand("code") });

const chat = { id: "chat-1", sessionId: "chat-1", title: "A chat", ...(input.chat ?? {}) };
const context = { chat, thread: { status: input.status ?? "idle", items: input.items ?? [] }, agentName: "Claude Code", modelName: "Opus", viewsOff: input.viewsOff ?? [], pluginViews: [] };
function Host() {
  const [dock, setDock] = useDock(`chat:${chat.id}`, chat, context);
  return html`<div>
    <${DockToggle} state=${dock} setState=${setDock} context=${context} />
    <section data-ask-form="confirm" data-question-message="m-6"><button type="button" data-card="m-6">Send</button></section>
    <section data-ask-form="options" data-question-message="m-9"><button type="button" data-card="m-9">Pick</button></section>
    <${Dock} state=${dock} setState=${setDock} context=${context} />
  </div>`;
}
const root = window.document.createElement("div");
window.document.body.appendChild(root);
for (const node of [window.HTMLElement.prototype]) node.scrollIntoView ??= () => {};
render(html`<${Host} />`, root);

const settle = async (floor = 60) => {
  const started = Date.now();
  let seen = -1;
  while (Date.now() - started < 3000) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (calls.length === seen && Date.now() - started >= floor) return;
    seen = calls.length;
  }
};
const text = (node) => node?.textContent.replace(/\s+/g, " ").trim() ?? null;
function snapshot() {
  const panel = root.querySelector(".dock-panel");
  if (!panel || panel.hidden) return { open: false };
  const shown = panel.querySelector(".dock-body:not([hidden])");
  const sections = [...(shown?.querySelectorAll("[data-overview-section]") ?? [])].map((section) => ({
    id: section.dataset.overviewSection,
    title: text(section.querySelector("h3")),
    rows: [...section.querySelectorAll("[data-overview-row]")].map((row) => ({
      id: row.dataset.overviewRow,
      title: text(row.querySelector(".overview-text > strong")),
      detail: text(row.querySelector(".overview-text > span")),
      marks: [...row.querySelectorAll("[data-overview-mark]")].map((mark) => `${mark.dataset.overviewMark}:${text(mark)}`),
      opens: Boolean(row.querySelector("button.row")),
    })),
    more: text(section.querySelector("[data-overview-more]")),
    collapsed: text(section.querySelector("[data-overview-collapsed]")),
  }));
  const tabs = [...panel.querySelectorAll(".dock-strip [data-dock-tab]")];
  return {
    open: true,
    document: Boolean(shown?.querySelector(".preview")),
    tablists: [...panel.querySelectorAll('[role="tablist"]')].map((list) => list.getAttribute("aria-label")),
    strip: tabs.map((tab) => text(tab.querySelector(".dock-tab-title"))),
    active: text(panel.querySelector('.dock-strip [aria-selected="true"] .dock-tab-title')),
    pinned: tabs.filter((tab) => tab.classList.contains("is-fixed")).map((tab) => text(tab.querySelector(".dock-tab-title"))),
    userPinned: tabs.filter((tab) => tab.classList.contains("is-pinned")).map((tab) => text(tab.querySelector(".dock-tab-title"))),
    split: tabs.filter((tab) => tab.classList.contains("is-split")).map((tab) => text(tab.querySelector(".dock-tab-title"))),
    terminal: shown?.querySelector("[data-terminal]") ? { place: text(shown.querySelector(".terminal-place")), entries: [...shown.querySelectorAll("[data-terminal-entry]")].map(text) } : null,
    visibleBodies: [...panel.querySelectorAll(".dock-bodies > .dock-body:not([hidden])")].length,
    closers: tabs.filter((tab) => tab.querySelector(".dock-tab-close")).length,
    launcher: shown?.querySelector("[data-new-tab]") ? { address: shown.querySelector("[data-browser-toolbar] .browser-address")?.getAttribute("placeholder") ?? null, focused: window.document.activeElement?.classList?.contains("browser-address") === true, sites: [...shown.querySelectorAll("[data-browser-site] strong")].map(text), hint: text(shown.querySelector("[data-browser-hint]")), views: [...shown.querySelectorAll("[data-new-tab-view]")].map((row) => text(row.querySelector("strong"))), marks: [...shown.querySelectorAll("[data-new-tab-view]")].map((row) => [...row.querySelectorAll(".overview-mark")].map(text).join(" ")), notice: text(shown.querySelector("[data-new-tab-notice]")) } : null,
    view: shown?.querySelector("[data-view]")?.dataset.view ?? (shown?.querySelector("[data-session-overview]") ? "overview" : shown?.querySelector(".new-tab") ? "new-tab" : null),
    mode: shown?.querySelector("[data-view]")?.dataset.mode ?? null,
    pr: shown?.querySelector("[data-view]")?.dataset.pr ?? null,
    source: shown?.querySelector("[data-view]")?.dataset.source ?? null,
    draft: shown?.querySelector("[data-draft]")?.value ?? null,
    state: (() => { const skeleton = shown?.querySelector(".skeleton-rows"); if (skeleton) return `loading:${skeleton.getAttribute("aria-label")}`; const state = shown?.querySelector(".empty"); return state ? `${state.dataset.kind}:${text(state.querySelector(".empty-title"))}` : null; })(),
    retry: text(shown?.querySelector(".empty-action button")),
    context: text(shown?.querySelector("[data-overview-context]")),
    sections,
    focused: window.document.activeElement?.dataset?.card ?? null,
    toast: text(window.document.querySelector("[data-toast], .toast")),
    heads: [...panel.querySelectorAll(".dock-strip, [data-browser-toolbar]")].filter((head) => !head.closest(".dock-body[hidden]")).length,
    closes: [...panel.querySelectorAll('[aria-label="Close panel"]')].filter((button) => !button.closest(".dock-body[hidden]")).length,
    browser: (() => {
      const bar = shown?.querySelector("[data-browser-toolbar]");
      if (!bar) return null;
      return {
        controls: [...bar.querySelectorAll("button, .browser-field")].filter((node) => node.classList.contains("browser-field") || !node.closest(".browser-field")).map((node) => (node.classList.contains("browser-field") ? "address" : node.getAttribute("aria-label") ?? text(node))),
        address: bar.querySelector(".browser-address")?.value ?? null,
        placeholder: bar.querySelector(".browser-address")?.getAttribute("placeholder") ?? null,
        focused: window.document.activeElement === bar.querySelector(".browser-address"),
        tabs: text(bar.querySelector("[data-browser-tabs]")),
        takeOver: text(bar.querySelector("[data-take-over]")),
        sites: [...shown.querySelectorAll("[data-browser-site]")].map((site) => [site.dataset.browserSite, text(site.querySelector(".overview-text > strong")), text(site.querySelector("[data-browser-mark]"))]),
        hint: text(shown.querySelector("[data-browser-hint]")),
        takeoverLive: Boolean(shown.querySelector("[data-cloud-takeover]")),
        takeoverError: text(shown.querySelector("[data-takeover-error]")),
      };
    })(),
    people: shown?.closest(".dock-panel")?.querySelectorAll("[data-overview-people] .avatar").length ?? 0,
    spend: text(shown?.querySelector("[data-overview-spend]")),
  };
}

await settle();
const out = { first: snapshot(), steps: [] };
let event = 0;
const visible = (selector) => [...root.querySelectorAll(selector)].find((element) => !element.closest(".dock-body[hidden]")) ?? root.querySelector(selector);
for (const step of input.steps ?? []) {
  if (step.click) visible(step.click)?.click();
  if (step.then) { await settle(); visible(step.then)?.click(); }
  if (step.type) { const field = visible(step.type); if (field) { field.value = step.value; if (step.input) field.dispatchEvent(new window.Event("input", { bubbles: true })); } }
  if (step.show) showInDock({ id: `show-${event += 1}`, resource: step.show });
  if (step.key) window.dispatchEvent(new window.KeyboardEvent("keydown", { key: step.key, bubbles: true, cancelable: true }));
  if (step.retry) calls.push({ method: "retry" });
  if (step.command) panelTabCommand(step.command);
  if (step.submit) visible(step.submit)?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  if (step.menu) [...root.querySelectorAll(".dock-strip [data-dock-tab]")].find((tab) => text(tab.querySelector(".dock-tab-title")) === step.menu)?.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  await settle();
  if (step.menu) menus.push([...window.document.querySelectorAll(".menu-host [role='menuitem']")].map((item) => `${text(item)}${item.getAttribute("aria-disabled") === "true" || item.disabled ? " (off)" : ""}`));
  out.steps.push({ ...snapshot(), missed: step.click && !step.clicked && !root.querySelector(step.click) ? step.click : undefined });
}
out.pages = pages;
out.menus = menus;
out.calls = calls.filter((call) => /^(workspace\.overview|workspace\.exec|local\.exec|sessions\.stopRun|liveBrowser\.takeOver|liveBrowser\.handBack)$/.test(call.method)).map((call) => ({ method: call.method, payload: call.payload }));
process.stdout.write(JSON.stringify(out));
process.exit(0);

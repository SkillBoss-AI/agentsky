// Renders a real composer once, with Preact in a DOM, and prints what was drawn as JSON. A test spawns this per
// scenario, so each render starts from a clean process and nothing a card starts (timers, the dictation reader)
// leaks between them. The input on argv is JSON:
//
//   { kind: "card", plan: <composerPlan input>, attachments?: true }     the bare card, with a stand-in part per control
//   { kind: "new", scenario: <name from preview-scenarios>, props?: {}, type?: "" }  the real new chat; `type` as below
//   { kind: "open", scenario: <name>, chat?: {}, props?: {}, type?: "" }  the real open chat (this Mac or the cloud); `type` is a draft typed with the caret at its end
//
// With `openAdd: true` it also clicks + and reports the menu's rows (`addRows`).
//
// The bridge is the preload stand-in answering the preview's fixtures for the scenario, with every call recorded;
// `answers` ({ "group.method": value }) on any input replaces a fixture.
import { register } from "node:module";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const input = JSON.parse(process.argv[2] ?? "{}");
const window = new Window({ url: "app://agentsky/" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "KeyboardEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia", "DataTransfer", "File"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { ANSWERS, CLOUD_AGENTS, CLOUD_CHAT, LOCAL_CHAT, SCENARIOS, scenarioOverride, scenarioStorage } = await import(pathToFileURL(new URL("../../scripts/preview-scenarios.mjs", import.meta.url).pathname).href);
const scenario = SCENARIOS[input.scenario] ?? SCENARIOS["fresh-local"];
for (const [key, value] of Object.entries(scenarioStorage(scenario))) window.localStorage.setItem(key, value);
const calls = [];
const answers = Object.fromEntries(Object.entries({ ...ANSWERS, ...scenario.answers }).map(([key, value]) => [key, () => {
  const override = scenarioOverride(scenario, key);
  if (override?.hang) return new Promise(() => {});
  if (override?.error) throw Object.assign(new Error(override.error.message), { code: override.error.code });
  return value;
}]));
for (const [key, value] of Object.entries(input.answers ?? {})) answers[key] = () => value;
globalThis.window.agentsky = bridgeStub(answers, calls);

const { html, render } = await import("htm/preact/standalone");
const composerModule = await import(pathToFileURL(new URL("../../src/composer.mjs", import.meta.url).pathname).href);
const { composerPlan } = await import(pathToFileURL(new URL("../../src/web-composer-plan.mjs", import.meta.url).pathname).href);

// Waits until the bridge has been quiet for a moment (no new call), so every read a render starts has answered and
// redrawn, however loaded the machine is; `floor` is the least time to wait.
const settle = async (floor) => {
  const started = Date.now();
  let seen = -1;
  while (Date.now() - started < 4000) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (calls.length === seen && Date.now() - started >= floor) return;
    seen = calls.length;
  }
};
const root = window.document.createElement("div");
window.document.body.appendChild(root);
let plan = null;

if (input.kind === "card" || !input.kind) {
  plan = composerPlan(input.plan ?? {});
  const parts = Object.fromEntries(plan.controls.map(({ id, slot }) => [id, slot === "menu" ? { label: id, run() {} } : html`<span data-control=${id}>${id}</span>`]));
  const attachments = input.attachments ? { staged: [], canAdd: true, error: null, dropActive: false, drop: {}, acceptFiles() {}, acceptPaste() {}, remove() {}, deliver: async () => ({ ok: true, files: [] }), commit() {}, dismissError() {} } : null;
  render(html`<${composerModule.Composer} value="" onChange=${() => {}} onSend=${async () => true} placeholder="Do anything" focusKey="t" attachments=${attachments} plan=${plan} parts=${parts} />`, root);
  await settle(0);
} else if (input.kind === "new") {
  const options = scenario.answers?.["composer.options"] ?? CLOUD_AGENTS;
  const choice = { agent: options[0], model: options[0].models[0], effort: "high" };
  const props = { options, optionsError: null, onRetryOptions: null, choice, onChoose() {}, draft: "", onDraft() {}, error: null, onStart: async () => {}, focusKey: "t",
    localDetect: ANSWERS["local.detect"], experience: scenario.experience ?? null, onClearExperience() {}, onOpenExperience() {}, ...(input.props ?? {}) };
  render(html`<${composerModule.NewChat} ...${props} />`, root);
  await settle(150);
  if (typeof input.type === "string") {
    let draft = input.type;
    const redraw = () => render(html`<${composerModule.NewChat} ...${props} draft=${draft} onDraft=${(next) => { draft = next; redraw(); }} />`, root);
    redraw();
    await settle(50);
    const box = root.querySelector("textarea");
    box.focus();
    box.setSelectionRange(draft.length, draft.length);
    box.dispatchEvent(new window.Event("click", { bubbles: true }));
    await settle(400);
  }
} else {
  const local = scenario.open === "local";
  const chat = local
    ? { id: LOCAL_CHAT.chatId, local: true, agentType: LOCAL_CHAT.agent, title: LOCAL_CHAT.title, localMeta: { model: LOCAL_CHAT.model, effort: LOCAL_CHAT.effort, folder: LOCAL_CHAT.folder }, ...(input.chat ?? {}) }
    : { ...CLOUD_CHAT, ...(input.chat ?? {}) };
  const props = { chat, localBilling: local ? "subscription" : undefined, thread: { status: "idle", items: [] }, agentName: local ? "Claude Code" : "Claude Code", options: CLOUD_AGENTS,
    draft: "", onDraft() {}, onSend: async () => {}, onStop() {}, onChat() {}, onFolderChange() {}, busy: false, ...(input.props ?? {}) };
  render(html`<${composerModule.ChatComposer} ...${props} />`, root);
  await settle(150);
  if (typeof input.type === "string") {
    let draft = input.type;
    const redraw = () => render(html`<${composerModule.ChatComposer} ...${props} draft=${draft} onDraft=${(next) => { draft = next; redraw(); }} />`, root);
    redraw();
    await settle(50);
    const box = root.querySelector("textarea");
    box.focus();
    box.setSelectionRange(draft.length, draft.length);
    box.dispatchEvent(new window.Event("click", { bubbles: true }));
    await settle(400);
  }
}

let addRows = null;
if (input.openAdd) {
  root.querySelector("button[aria-label=Add]")?.click();
  await settle(100);
  addRows = [...window.document.querySelectorAll(".menu-host [role=menuitem] .menu-label > span")].map((node) => node.textContent.trim());
}

const describe = (node) => {
  const data = node.dataset ?? {};
  if ("control" in data) return data.control;
  if ("localFolder" in data || node.querySelector?.("[data-local-folder]")) return "folder";
  if ("enginePicker" in data || node.querySelector?.("[data-engine-picker]")) return "engine";
  if ("permissionRow" in data || node.querySelector?.("[data-permission-row]")) return "permission";
  if ("projectEntry" in data || node.querySelector?.("[data-project-entry]")) return "project";
  if ("chatPlugins" in data || node.querySelector?.("[data-chat-plugins]")) return "plugins";
  if ("liveFolderPill" in data || node.querySelector?.("[data-live-folder-pill]")) return "liveFolder";
  if ("screenPill" in data || node.querySelector?.("[data-screen-pill]")) return "screenReach";
  if ("browserReach" in data || node.querySelector?.("[data-browser-reach]")) return "browserChip";
  if (node.classList?.contains("compare-control") || node.querySelector?.(".compare-control")) return "compare";
  if (node.getAttribute?.("aria-label") === "Add") return "add";
  if (node.classList?.contains("composer-mic")) return "mic";
  if (node.classList?.contains("composer-send")) return "send";
  if (node.classList?.contains("composer-space")) return null;
  if (node.classList?.contains("visually-hidden")) return null;
  const label = node.getAttribute?.("aria-label") || node.querySelector?.("[aria-label]")?.getAttribute("aria-label") || node.textContent.trim();
  return label ? label.slice(0, 40) : node.className || node.tagName.toLowerCase();
};
const within = (selector) => [...root.querySelectorAll(selector)].flatMap((node) => [...node.children]).flatMap((child) => (child.classList.contains("composer-right") ? [...child.children] : [child])).map(describe).filter(Boolean);
const choices = [...root.querySelectorAll("[data-choice]")].map((node) => ({ kind: node.dataset.choice, disabled: Boolean(node.querySelector("select")?.disabled || node.classList.contains("is-disabled")), title: node.dataset.tooltip ?? null, text: node.textContent.trim().slice(0, 60), below: Boolean(node.closest("[data-composer-below]")) }));
process.stdout.write(JSON.stringify({
  plan,
  toolbar: within("[data-composer-toolbar]"),
  below: within("[data-composer-below]"),
  extra: [...root.querySelectorAll(".composer-card > [data-control], .composer-card .compare-chips")].map(describe),
  add: Boolean(root.querySelector("button[aria-label=Add]")),
  addRows,
  textarea: Boolean(root.querySelector("textarea")),
  placeholder: root.querySelector("textarea")?.getAttribute("placeholder") ?? null,
  mic: Boolean(root.querySelector(".composer-mic")),
  cardClass: root.querySelector(".composer-card")?.className ?? null,
  belowRow: Boolean(root.querySelector("[data-composer-below]")),
  choices,
  agentButton: root.querySelector("[data-session-agent]")?.getAttribute("aria-label") ?? null,
  heading: root.querySelector("h1")?.textContent ?? null,
  belowTooltips: [...root.querySelectorAll("[data-composer-below] [data-tooltip]")].map((node) => node.dataset.tooltip),
  examples: [...root.querySelectorAll(".market-example")].map((node) => node.textContent.trim()),
  notices: [...root.querySelectorAll(".new-chat-composer > .quiet, .new-chat-composer > .alert, .status-bar-label")].map((node) => node.textContent.trim().slice(0, 80)),
  calls: [...new Set(calls.map((call) => call.method))],
  searches: calls.filter((call) => call.method === "workspace.search" || call.method === "local.folderSearch").map((call) => ({ method: call.method, payload: call.payload })),
  picker: root.querySelector("[data-mention-suggestions]")?.getAttribute("aria-label") ?? null,
  picks: [...root.querySelectorAll("[data-pick-option]")].map((node) => ({ id: node.dataset.pickOption, kind: node.dataset.pickKind })),
  html: root.innerHTML.length,
}));
process.exit(0);

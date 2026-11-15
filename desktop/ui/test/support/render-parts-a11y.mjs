// Renders the shared parts (parts.mjs, menu.mjs, ask-card.mjs) with Preact in a DOM and drives them with the keys and
// focus a person uses, printing what assistive tech would be told after each step as JSON. A test spawns this so it
// starts from a clean process.
import { register, createRequire } from "node:module";
import { pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const window = new Window({ url: "app://agentsky/", width: 1440, height: 900 });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "KeyboardEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia", "DOMRect"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.window.agentsky = bridgeStub({}, []);

const src = (name) => pathToFileURL(new URL(`../../src/${name}`, import.meta.url).pathname).href;
const { html, render } = await import("htm/preact/standalone");
const { Button, ConfirmDialog, Popover, Tooltip } = await import(src("parts.mjs"));
const { Spinner } = await import(src("icons.mjs"));
const { showMenu } = await import(src("menu.mjs"));
const { AskCard } = await import(src("ask-card.mjs"));

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const key = (target, name, init = {}) => target.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
const mount = (tree) => {
  const root = window.document.createElement("div");
  window.document.body.appendChild(root);
  render(tree, root);
  return root;
};
const out = {};

const buttons = mount(html`<div>
  <${Button} data-id="spinning"><${Spinner} label="" />Saving</${Button}>
  <${Button} data-id="idle">Save</${Button}>
  <${Button} data-id="told" aria-busy=${false}><${Spinner} label="" />Saving</${Button}>
</div>`);
await settle();
out.busy = Object.fromEntries([...buttons.querySelectorAll("[data-id]")].map((node) => [node.dataset.id, node.getAttribute("aria-busy")]));

const confirmed = [];
const confirmRoot = mount(html`<${ConfirmDialog} title="Rename" confirmLabel="Rename" onConfirm=${() => confirmed.push("plain")} onClose=${() => {}} />`);
await settle();
key(confirmRoot.querySelector(".ui-dialog"), "Enter");
key(confirmRoot.querySelector(".ui-dialog"), "Enter", { isComposing: true });
key(confirmRoot.querySelector(".ui-dialog-footer button"), "Enter");
render(null, confirmRoot);
const dangerRoot = mount(html`<${ConfirmDialog} title="Delete" tone="danger" confirmLabel="Delete" onConfirm=${() => confirmed.push("danger")} onClose=${() => {}} />`);
await settle();
key(dangerRoot.querySelector(".ui-dialog"), "Enter");
render(null, dangerRoot);
const busyRoot = mount(html`<${ConfirmDialog} title="Rename" confirmLabel="Rename" busy onConfirm=${() => confirmed.push("busy")} onClose=${() => {}} />`);
await settle();
out.confirmBusy = busyRoot.querySelector("[data-confirm]").getAttribute("aria-busy");
key(busyRoot.querySelector(".ui-dialog"), "Enter");
render(null, busyRoot);
out.confirmed = confirmed;

const popoverHost = mount(html`<div><button type="button" data-opener>Open</button><span data-slot></span></div>`);
const opener = popoverHost.querySelector("[data-opener]");
opener.focus();
const slot = popoverHost.querySelector("[data-slot]");
render(html`<${Popover} label="Links" onClose=${() => {}}><input hidden /><button type="button" data-first>First</button></${Popover}>`, slot);
await settle();
out.popoverOpenFocus = window.document.activeElement?.dataset?.first !== undefined ? "first" : window.document.activeElement?.tagName;
render(null, slot);
await settle();
out.popoverCloseFocus = window.document.activeElement === opener ? "opener" : window.document.activeElement?.tagName;

const tipRoot = mount(html`<${Tooltip} text="Copies the link"><button type="button" aria-label="Copy" data-tip-trigger>C</button></${Tooltip}>`);
const trigger = tipRoot.querySelector("[data-tip-trigger]");
trigger.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
await settle();
const openTip = () => [...window.document.querySelectorAll("[role='tooltip']")].find((node) => node.classList.contains("is-open") && node.textContent.includes("Copies the link")) ?? null;
const tip = openTip();
out.tooltip = { open: Boolean(tip), describedBy: trigger.getAttribute("aria-describedby"), tipId: tip?.id ?? null };
key(window.document, "Escape");
await settle();
out.tooltipAfterEscape = { open: Boolean(openTip()), describedBy: trigger.getAttribute("aria-describedby") };

const menuOpener = mount(html`<button type="button" data-menu-opener>Pick</button>`).querySelector("button");
menuOpener.focus();
const picked = showMenu({ anchor: new window.DOMRect(10, 10, 100, 20), rows: [{ label: "One" }, { separator: true }, { label: "Two" }, { label: "Three", disabled: true }] });
await settle();
const activeRow = () => {
  const id = menuOpener.getAttribute("aria-activedescendant");
  return id ? window.document.getElementById(id)?.textContent.trim() ?? `missing ${id}` : null;
};
out.menu = { first: activeRow(), focusStays: window.document.activeElement === menuOpener };
key(window, "ArrowDown");
await settle();
out.menu.afterDown = activeRow();
key(window, "Escape");
await picked;
await settle();
out.menu.afterClose = menuOpener.getAttribute("aria-activedescendant");

function Question({ answer }) {
  return answer
    ? html`<${AskCard} title="Pick one" answer=${answer} />`
    : html`<${AskCard} title="Pick one" form="options" options=${[{ id: "a", label: "A" }, { id: "b", label: "B" }]} picked=${[]} onChoose=${() => {}} />`;
}
const askRoot = mount(html`<${Question} />`);
await settle();
askRoot.querySelector(".question-option").focus();
render(html`<${Question} answer="Your answer: A" />`, askRoot);
await settle();
out.askFocus = window.document.activeElement?.matches?.("[data-question-answer]") ? "answer" : window.document.activeElement?.tagName;

process.stdout.write(JSON.stringify(out));
process.exit(0);

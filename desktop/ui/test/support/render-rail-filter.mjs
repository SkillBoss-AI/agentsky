// Renders the rail (sidebar.mjs) with Preact in a DOM, opens its Filter menu from the keyboard, presses ↓ and then
// Esc, and prints which chat was open and what held focus after each step as JSON. A test spawns this so it starts
// from a clean process.
import { register, createRequire } from "node:module";
import { pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const window = new Window({ url: "app://agentsky/", width: 1280, height: 800 });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "Event", "CustomEvent", "KeyboardEvent", "MutationObserver", "ResizeObserver", "IntersectionObserver", "DOMRect", "CSS", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.window.agentsky = bridgeStub({ "threads.listTeam": { team: [], shared: [], nextCursor: null } }, []);

const src = (name) => pathToFileURL(new URL(`../../src/${name}`, import.meta.url).pathname).href;
const { html, render, useState } = await import("htm/preact/standalone");
const { Sidebar } = await import(src("sidebar.mjs"));

const at = new Date().toISOString();
const chat = (id, title) => ({ id, title, agentType: "claude-code", llm: "opus", agentCount: 1, updatedAt: at, working: false, statusLine: null, sessionId: id, pinned: false, archived: false, attention: null, agents: [] });
const chats = [chat("first", "First chat"), chat("second", "Second chat"), chat("third", "Third chat")];
const opened = [];
function Host() {
  const [selected, setSelected] = useState("first");
  return html`<${Sidebar} chats=${chats} selected=${selected} unread=${new Set()} working=${new Set()} auth=${{ signedIn: true, generation: 1 }} localChats=${[]}
    onSelect=${(id) => { opened.push(id); setSelected(id); }} onNew=${() => {}} onPage=${() => {}} onSettings=${() => {}} />`;
}
const root = window.document.createElement("div");
window.document.body.appendChild(root);
render(html`<${Host} />`, root);

const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const press = (target, key) => target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const focused = () => {
  const node = window.document.activeElement;
  if (!node || node === window.document.body) return null;
  return node.matches("[data-list-menu]") ? "filter" : node.closest("[data-chat]")?.dataset.chat ?? node.tagName.toLowerCase();
};
const selectedRow = () => root.querySelector(".chat-row.is-selected")?.closest("[data-chat]")?.dataset.chat ?? null;
const snapshot = () => ({ selected: selectedRow(), opened: [...opened], focus: focused(), menuOpen: Boolean(window.document.querySelector(".menu-layer [role='menu'], .menu-layer [role='listbox']")) });

await settle();
const filter = root.querySelector("[data-list-menu]");
const out = { found: Boolean(filter), start: snapshot() };
filter.focus();
filter.click();
await settle();
out.open = snapshot();
press(filter, "ArrowDown");
await settle();
out.down = snapshot();
press(window.document.activeElement ?? filter, "Escape");
await settle();
out.escape = snapshot();
process.stdout.write(JSON.stringify(out));
process.exit(0);

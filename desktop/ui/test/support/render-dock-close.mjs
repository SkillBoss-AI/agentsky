// Renders the right panel (dock.mjs) beside a stand-in chat with Preact in a DOM, opens two documents (one holding an
// unsaved draft in the document close guard, one saved) and closes them the ways a person does, printing what the
// panel showed after each step as JSON. A test spawns this so it starts from a clean process.
import { register, createRequire } from "node:module";
import { pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const window = new Window({ url: "app://agentsky/", width: 1440, height: 900 });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "KeyboardEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.window.agentsky = bridgeStub({ "browser.ports": { ports: [], agentBrowses: false }, "agentBrowser.list": [], "browserLogins.list": [] }, []);

const src = (name) => pathToFileURL(new URL(`../../src/${name}`, import.meta.url).pathname).href;
const { html, render } = await import("htm/preact/standalone");
await import(src("transcript.mjs"));
const { Dock, openDockDocument, registerDocumentRenderer, useDock } = await import(src("dock.mjs"));
const { documentCloseGuard } = await import(src("drafts.mjs"));

registerDocumentRenderer(({ source, close }) => html`<div class="preview" data-doc=${source.artifactId}><button type="button" data-close-doc onClick=${close}>Close</button></div>`);
const discarded = [];
documentCloseGuard.hold("artifact:draft", { dirty: true, discard: () => discarded.push("artifact:draft") });
documentCloseGuard.hold("artifact:saved", { dirty: false });

const chat = { id: "chat-1", sessionId: "chat-1", title: "A chat" };
const context = { chat, thread: { status: "idle", items: [] }, agentName: "Claude Code", modelName: "Opus", viewsOff: [], pluginViews: [] };
function Host() {
  const [dock, setDock] = useDock(`chat:${chat.id}`, chat, context);
  return html`<${Dock} state=${dock} setState=${setDock} context=${context} />`;
}
const root = window.document.createElement("div");
window.document.body.appendChild(root);
render(html`<${Host} />`, root);

const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const snapshot = () => ({
  shown: root.querySelector(".dock-body:not([hidden]) [data-doc]")?.dataset.doc ?? null,
  question: root.querySelector("[role='alertdialog']")?.textContent.replace(/\s+/g, " ").trim() ?? null,
  discarded: [...discarded],
});
const button = (words) => [...root.querySelectorAll("[role='alertdialog'] button")].find((node) => node.textContent.trim() === words);
const out = {};
await settle();
openDockDocument({ artifactId: "saved" }, "Saved");
openDockDocument({ artifactId: "draft" }, "Draft");
await settle();
root.querySelector(".dock-body:not([hidden]) [data-close-doc]").click();
await settle();
out.asked = snapshot();
button("Cancel")?.click();
await settle();
out.kept = snapshot();
window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
await settle();
out.askedOnEscape = snapshot();
button("Discard draft and close")?.click();
await settle();
out.discardedAndClosed = snapshot();
openDockDocument({ artifactId: "saved" }, "Saved");
await settle();
root.querySelector(".dock-body:not([hidden]) [data-close-doc]")?.click();
await settle();
out.savedClosed = snapshot();
process.stdout.write(JSON.stringify(out));
process.exit(0);

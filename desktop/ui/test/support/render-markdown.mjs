// Renders the real Markdown component once, with Preact in a DOM, and prints the HTML it drew as JSON. The input on
// argv is JSON: { text, document?: true }.
import { register } from "node:module";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const input = JSON.parse(process.argv[2] ?? "{}");
const window = new Window({ url: "app://agentsky/" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.window.agentsky = bridgeStub({}, []);

const { html, render } = await import("htm/preact/standalone");
await import(pathToFileURL(new URL("../../src/transcript.mjs", import.meta.url).pathname).href);
const { Markdown } = await import(pathToFileURL(new URL("../../src/markdown.mjs", import.meta.url).pathname).href);
const root = window.document.createElement("div");
window.document.body.appendChild(root);
render(html`<${Markdown} text=${input.text} document=${Boolean(input.document)} />`, root);
await new Promise((resolve) => setTimeout(resolve, 50));
process.stdout.write(JSON.stringify({ html: root.querySelector(".markdown")?.innerHTML ?? null }));
process.exit(0);

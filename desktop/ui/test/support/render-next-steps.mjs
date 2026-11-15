// Renders the Mac's next-step buttons (transcript.mjs) once in a DOM, clicks the button named on argv, and prints
// what was drawn and what the click sent as JSON, with the reply `nextStepRowKey` picks from `rows`. The input on argv
// is JSON: { text, newChat?: true, click?: index, cases?: [{ rows, options }] }.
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
const { NextSteps, nextStepRowKey } = await import(pathToFileURL(new URL("../../src/transcript.mjs", import.meta.url).pathname).href);
const root = window.document.createElement("div");
window.document.body.appendChild(root);
const sent = [];
const opened = [];
render(html`<${NextSteps} text=${input.text} onSend=${(text) => { sent.push(text); return Promise.resolve(true); }} onNewChat=${input.newChat ? (text) => opened.push(text) : null} />`, root);
await new Promise((resolve) => setTimeout(resolve, 20));
const buttons = [...root.querySelectorAll("[data-next-step]")].map((button) => ({ kind: button.getAttribute("data-next-step"), label: button.textContent.trim() }));
if (typeof input.click === "number") root.querySelectorAll("[data-next-step]")[input.click]?.click();
await new Promise((resolve) => setTimeout(resolve, 20));
const keys = (input.cases ?? []).map(({ rows, options }) => nextStepRowKey(rows, options));
process.stdout.write(JSON.stringify({ buttons, sent, opened, keys, after: root.querySelectorAll("[data-next-step]").length }));
process.exit(0);

// Renders the Mac's PluginMark (plugin-list.mjs) once per plugin on argv in a DOM and prints, as JSON, each mark's
// image address (null when it drew the plugin's initial). The input on argv is JSON: [{ id, name, provider? }].
import { register } from "node:module";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

register("./renderer-loader.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const { Window } = require("happy-dom");
const { bridgeStub } = require("./bridge-stub.js");

const plugins = JSON.parse(process.argv[2] ?? "[]");
const window = new Window({ url: "app://agentsky/" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
  if (window[name] !== undefined && globalThis[name] === undefined) globalThis[name] = window[name];
}
globalThis.window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.window.agentsky = bridgeStub({}, []);

const { html, render } = await import("htm/preact/standalone");
const { PluginMark } = await import(pathToFileURL(new URL("../../src/plugin-list.mjs", import.meta.url).pathname).href);
const marks = plugins.map((plugin) => {
  const root = window.document.createElement("div");
  window.document.body.appendChild(root);
  render(html`<${PluginMark} plugin=${plugin} />`, root);
  return { id: plugin.id, src: root.querySelector("img")?.getAttribute("src") ?? null, hasMark: root.querySelector(".plugin-mark")?.classList.contains("has-mark") ?? false };
});
process.stdout.write(JSON.stringify(marks));
await window.happyDOM.abort();
process.exit(0);

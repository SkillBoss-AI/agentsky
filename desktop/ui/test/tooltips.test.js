"use strict";
// One tooltip on the Mac: a control's own tooltip (installTooltips) and the Tooltip part open the window's one
// tooltip element, so there is one look and one behaviour.
const test = require("node:test");
const assert = require("node:assert/strict");
const { register } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

test("installTooltips and the Tooltip part open the same tooltip element", async (t) => {
  register(pathToFileURL(path.join(__dirname, "support/renderer-loader.mjs")));
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MouseEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia"]) {
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
  }
  t.after(() => window.happyDOM.close());
  const { html, render } = await import("htm/preact/standalone");
  const { installTooltips } = await import("../src/tooltips.mjs");
  const { Tooltip } = await import("../src/parts.mjs");
  const uninstall = installTooltips(document);
  t.after(uninstall);

  const root = document.createElement("div");
  document.body.append(root);
  render(html`
    <button type="button" aria-label="Close" data-plain></button>
    <${Tooltip} text="Used for new tasks."><span tabindex="0" data-part>Default</span><//>
  `, root);

  const tips = () => [...document.querySelectorAll(".ui-tooltip")];
  const over = (element) => element.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
  const out = (element) => element.dispatchEvent(new window.MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));

  over(root.querySelector("[data-plain]"));
  assert.equal(tips().length, 1);
  assert.equal(tips()[0].textContent, "Close");
  assert.ok(tips()[0].classList.contains("is-open"));

  out(root.querySelector("[data-plain]"));
  over(root.querySelector("[data-part]"));
  assert.equal(tips().length, 1, "the part draws no tooltip of its own");
  assert.equal(tips()[0].textContent, "Used for new tasks.");
  assert.ok(tips()[0].classList.contains("is-open"));

  out(root.querySelector("[data-part]"));
  assert.ok(!tips()[0].classList.contains("is-open"));
});

"use strict";

/** A happy-dom window installed as the globals a Preact component reads; `restore()` puts the old globals back. */
async function installDom() {
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost/" });
  const previous = new Map();
  for (const key of ["window", "document", "navigator", "location", "HTMLElement", "Element", "Node", "MutationObserver", "ResizeObserver", "CustomEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? window : typeof window[key] === "function" && ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"].includes(key) ? window[key].bind(window) : window[key] });
  }
  const settle = async (until, tries = 100) => { for (let i = 0; i < tries && !until(); i++) await new Promise((resolve) => setTimeout(resolve, 20)); };
  return {
    window, settle,
    async restore() {
      await window.happyDOM.abort();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

module.exports = { installDom };

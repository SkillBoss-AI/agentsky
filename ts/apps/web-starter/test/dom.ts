// Small DOM helpers for the journey tests: render the app, wait for what a person would see, and act as they would.
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { App, type AppProps } from "../src/App";
import { buildConfig } from "../src/config";
import type { KeyValueStore } from "../src/auth";
import type { MockApi } from "./mock-api";
import { CLIENT_ID } from "./mock-api";

export class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  getItem(key: string) { return this.map.get(key) ?? null; }
  setItem(key: string, value: string) { this.map.set(key, value); }
  removeItem(key: string) { this.map.delete(key); }
}

export interface Mounted {
  root: Root;
  container: HTMLElement;
  navigated: string[];
  replaced: string[];
  unmount(): void;
}

export function mount(api: MockApi, store: KeyValueStore, overrides: Partial<AppProps> = {}): Mounted {
  const { config } = buildConfig({ apiUrl: api.apiUrl, issuerUrl: api.url, clientId: CLIENT_ID, brandName: "Starter Test", storageKey: "starter-test" });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const navigated: string[] = [];
  const replaced: string[] = [];
  const props: AppProps = {
    config,
    store,
    fetch: globalThis.fetch.bind(globalThis),
    location: { origin: "http://127.0.0.1:5173", pathname: "/", search: "" },
    navigate: (url) => navigated.push(url),
    replaceUrl: (url) => replaced.push(url),
    ...overrides,
  };
  flushSync(() => root.render(createElement(App, props)));
  return {
    root, container, navigated, replaced,
    unmount() { root.unmount(); container.remove(); },
  };
}

export async function waitFor<T>(probe: () => T | null | undefined | false, what: string, timeout = 8000): Promise<T> {
  const start = Date.now();
  let last: unknown;
  for (;;) {
    try {
      const value = probe();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}${last ? `: ${String(last)}` : ""}\n${document.body.textContent?.slice(0, 2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

export function text(container: ParentNode = document.body): string {
  return container.textContent ?? "";
}

export function byText<T extends Element = HTMLElement>(selector: string, words: string | RegExp, scope: ParentNode = document.body): T | null {
  return ([...scope.querySelectorAll<T>(selector)].find((el) => (typeof words === "string" ? el.textContent?.trim() === words : words.test(el.textContent ?? ""))) ?? null);
}

export function region(label: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
}

/** Sets a field's value the way typing does, so React's change handler sees it. */
export function type(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function choose(select: HTMLSelectElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

export function click(element: Element | null, what = "element"): void {
  if (!element) throw new Error(`no ${what} to click`);
  (element as HTMLElement).click();
}

export function submit(form: HTMLFormElement | null | undefined): void {
  if (!form) throw new Error("no form");
  form.requestSubmit();
}

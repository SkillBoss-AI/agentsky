// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));

const { ChatLink } = await import("./chat-link");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ""; });

function render(props: Parameters<typeof ChatLink>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ChatLink, props)));
  return host.querySelector<HTMLElement>("[data-chat-link]")!;
}

it("names the chat by its readable title and opens it at its page", () => {
  const link = render({ title: "Plan the launch. Then write the post and send it to everyone on the list", href: "/playground/p1" });
  expect(link.tagName).toBe("A");
  expect(link.getAttribute("href")).toBe("/playground/p1");
  expect(link.textContent).toBe("Plan the launch");
});

it("ends in the one mark the rail would show: the spinner while running, and nothing for any other state", () => {
  const running = render({ title: "A", state: "running" });
  expect(running.querySelector("[data-thread-busy]")?.getAttribute("aria-label")).toBe("Working");
  for (const state of ["needs_you", "failed", "done", "idle"] as const) {
    act(() => root?.unmount());
    expect(render({ title: "A", state }).querySelector("[role=status]"), state).toBeNull();
  }
});

it("is a button that calls onOpen when it has no page, and names an untitled chat in the reader's language", () => {
  const onOpen = vi.fn();
  const link = render({ title: "  ", state: "needs_you", onOpen, t: (text) => (text === "Untitled chat" ? "未命名对话" : text) });
  expect(link.tagName).toBe("BUTTON");
  expect(link.textContent).toBe("未命名对话");
  act(() => link.click());
  expect(onOpen).toHaveBeenCalledOnce();
});

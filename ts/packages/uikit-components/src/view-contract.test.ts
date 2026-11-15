import { describe, expect, it, vi } from "vitest";
import { PLUGIN_VIEW_HOSTS } from "@agent/spec/plugin-view";
import { VIEW_HOSTS, closeVerdict, createCloseGuard, shownOnHost } from "./view-contract";

describe("the apps a view is for", () => {
  it("names the same apps as a plugin view's hosts", () => {
    expect([...VIEW_HOSTS]).toEqual([...PLUGIN_VIEW_HOSTS]);
  });
  it("lists a view in every app unless it names its apps", () => {
    expect(shownOnHost({}, "mac")).toBe(true);
    expect(shownOnHost({ hosts: [] }, "web")).toBe(true);
    expect(shownOnHost({ hosts: ["web"] }, "web")).toBe(true);
    expect(shownOnHost({ hosts: ["web"] }, "mac")).toBe(false);
  });
});

describe("closing a view", () => {
  it("closes a saved view at once and asks before an unsaved draft goes, waiting while it saves", () => {
    expect(closeVerdict([undefined, { dirty: false, saving: true }])).toEqual({ close: true });
    expect(closeVerdict([{ dirty: true }])).toEqual({ close: false, saving: false });
    expect(closeVerdict([{ dirty: true, saving: true }])).toEqual({ close: false, saving: true });
  });
  it("asks only about the views being closed, and forgets what a view held once it is released", () => {
    const guard = createCloseGuard();
    const heard = vi.fn();
    guard.subscribe(heard);
    guard.hold("doc:a", { dirty: true });
    guard.hold("doc:b", { dirty: false });
    expect(guard.verdict(["doc:b"])).toEqual({ close: true });
    expect(guard.verdict(["doc:a", "doc:b"])).toEqual({ close: false, saving: false });
    guard.release("doc:a");
    expect(guard.verdict(["doc:a"])).toEqual({ close: true });
    expect(heard).toHaveBeenCalledTimes(3);
  });
  it("forgets the draft of a view closed anyway", async () => {
    const guard = createCloseGuard();
    const discard = vi.fn();
    guard.hold("doc:a", { dirty: true, discard });
    await guard.discard(["doc:a"]);
    expect(discard).toHaveBeenCalledOnce();
    expect(guard.verdict(["doc:a"])).toEqual({ close: true });
  });
});

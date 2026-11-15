// F27/F65 and T12/T13 at the contract: built-in and plugin views in one catalog, a plugin Story replacing the built-in
// one, the scripted view's sandbox document, and the bridge that only answers its own frame and granted reads.
import { describe, expect, it, vi } from "vitest";
import {
  createViewBridge, negotiateViewCapabilities, parsePluginView, pluginScriptViewDocument, PLUGIN_VIEW_ANSWER_BYTES, PLUGIN_VIEW_SDK,
  resolveViewCatalog, shownViews, type FirstPartyView, type ResolvedPluginView,
} from "./plugin-view";

const BUILT_IN: FirstPartyView[] = [
  { id: "status-update", title: "Status board", place: "activity" },
  { id: "task-story", title: "Story", place: "activity" },
  { id: "notes", title: "Notes", place: "notes" },
];
const resolved = (pluginId: string, view: unknown): ResolvedPluginView => ({ ...parsePluginView(view), plugin_id: pluginId, revision_id: "rev", read_only: true, origin: "third_party", values: {} });
const story = (pluginId: string) => resolved(pluginId, { kind: "view", id: "story", title: "Better story", replaces: "task-story", resources: [], content: [], script: "agentsky.ready.then(() => {})", capabilities: ["session.events.read"] });

describe("one view catalog for built-in and plugin views (F27)", () => {
  it("lists built-in views as first-party entries in their places", () => {
    const catalog = resolveViewCatalog(BUILT_IN, []);
    expect(catalog.map((view) => [view.key, view.place, view.origin])).toEqual([
      ["builtin:status-update", "activity", "first_party"], ["builtin:task-story", "activity", "first_party"], ["builtin:notes", "notes", "first_party"],
    ]);
  });

  it("a plugin Story replaces the built-in one in its slot; the built-in is kept, hidden, and can be chosen back", () => {
    const catalog = resolveViewCatalog(BUILT_IN, [story("bundle:storyteller")]);
    expect(shownViews(catalog).map((view) => view.key)).toEqual(["builtin:status-update", "bundle:storyteller/story", "builtin:notes"]);
    expect(catalog.find((view) => view.key === "builtin:task-story")).toMatchObject({ replaced_by: "bundle:storyteller/story" });
    expect(catalog.find((view) => view.key === "bundle:storyteller/story")).toMatchObject({ place: "activity", replaces: "task-story", origin: "third_party" });
    const kept = resolveViewCatalog(BUILT_IN, [story("bundle:storyteller")], { builtIn: ["task-story"] });
    expect(shownViews(kept).map((view) => view.key)).toEqual(["builtin:status-update", "builtin:task-story", "bundle:storyteller/story", "builtin:notes"]);
  });

  it("two plugins replacing one view: the first wins and the other is listed as refused; an unknown target is refused", () => {
    const catalog = resolveViewCatalog(BUILT_IN, [story("bundle:zeta"), story("bundle:alpha"), resolved("bundle:x", { kind: "view", id: "odd", title: "Odd", replaces: "nope", resources: [], content: [] })]);
    expect(shownViews(catalog).filter((view) => view.place === "activity").map((view) => [view.key, view.replace_refused ?? null])).toEqual([
      ["builtin:status-update", null], ["bundle:alpha/story", null], ["bundle:x/odd", "unknown"], ["bundle:zeta/story", "taken"],
    ]);
  });

  it("parses place, replaces, script and capabilities, and refuses what the host cannot honour", () => {
    expect(parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], place: "code" })).toMatchObject({ place: "code" });
    expect(() => parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], place: "sidebar" })).toThrow(/place/);
    expect(() => parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], replaces: "Task Story" })).toThrow(/replaces/);
    expect(() => parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], capabilities: ["session.read"] })).toThrow(/scripted/);
    expect(() => parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], script: "x", capabilities: ["vault.read"] })).toThrow(/capability/);
    expect(() => parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], script: "</script><script>alert(1)" })).toThrow(/closing script/);
    expect(() => parsePluginView({ kind: "view", id: "v", title: "V", resources: [], content: [], script: "x".repeat(64_001) })).toThrow(/at most/);
  });
});

describe("the scripted view's sandbox (F65, T13)", () => {
  const view = story("bundle:storyteller");
  it("runs only the nonced SDK and view scripts, with no network, frames, forms or base", () => {
    const doc = pluginScriptViewDocument(view, { channel: "chan_12345678", nonce: "n".repeat(24) });
    expect(doc).toContain(`script-src 'nonce-${"n".repeat(24)}'`);
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain("frame-src 'none'");
    expect(doc).toContain("form-action 'none'");
    expect(doc).not.toContain("unsafe-eval");
    expect(doc.match(/<script nonce=/g)).toHaveLength(2);
    expect(doc).toContain('data-wants="session.events.read"');
    expect(() => pluginScriptViewDocument(view, { channel: "c", nonce: "short" })).toThrow(/nonce/);
    expect(() => pluginScriptViewDocument(parsePluginView({ kind: "view", id: "d", title: "D", resources: [], content: [] }), { channel: "chan_12345678", nonce: "n".repeat(24) })).toThrow(/Not a scripted/);
  });

  it("grants at the handshake only what the view declared and the host offers, and refuses another SDK major", () => {
    expect(negotiateViewCapabilities(view, { sdk: PLUGIN_VIEW_SDK, wants: ["session.events.read", "session.read", "vault.read"] })).toEqual({ ok: true, granted: ["session.events.read"] });
    expect(negotiateViewCapabilities(view, { sdk: PLUGIN_VIEW_SDK, wants: ["session.events.read"] }, [])).toEqual({ ok: true, granted: [] });
    expect(negotiateViewCapabilities(view, { sdk: 2, wants: [] })).toEqual({ ok: false, reason: "sdk_unsupported" });
  });

  it("answers only its own frame, from the opaque origin, on its channel, and only granted reads within the size limit", async () => {
    const frame = {};
    const read = vi.fn(async (capability: string) => (capability === "session.events.read" ? [{ type: "agent.message", text: "hi" }] : null));
    const bridge = createViewBridge({ channel: "chan_12345678", view, read });
    const send = (data: unknown, source: unknown = frame, origin = "null") => bridge.handle({ source, origin, data }, frame);
    // Before the handshake nothing is granted.
    expect(await send({ channel: "chan_12345678", type: "read", id: 1, capability: "session.events.read" })).toMatchObject({ ok: false, error: "not_granted" });
    // Another window, another origin, another channel or a malformed message is ignored.
    expect(await send({ channel: "chan_12345678", type: "hello", sdk: 1, wants: ["session.events.read"] }, {})).toBeNull();
    expect(await send({ channel: "chan_12345678", type: "hello", sdk: 1, wants: ["session.events.read"] }, frame, "https://agentsky.dev")).toBeNull();
    expect(await send({ channel: "other", type: "hello", sdk: 1, wants: [] })).toBeNull();
    expect(await send({ channel: "chan_12345678", type: "read", id: "x" })).toBeNull();
    expect(await send({ channel: "chan_12345678", type: "hello", sdk: 1, wants: ["session.events.read", "session.read"] })).toEqual({ channel: "chan_12345678", type: "welcome", sdk: 1, granted: ["session.events.read"] });
    expect(await send({ channel: "chan_12345678", type: "read", id: 2, capability: "session.events.read" })).toEqual({ channel: "chan_12345678", type: "answer", id: 2, ok: true, value: [{ type: "agent.message", text: "hi" }] });
    // A capability it did not declare (and so was not granted) is refused without reading.
    expect(await send({ channel: "chan_12345678", type: "read", id: 3, capability: "session.read" })).toMatchObject({ ok: false, error: "not_granted" });
    expect(read).toHaveBeenCalledTimes(1);
    const big = createViewBridge({ channel: "chan_12345678", view, read: async () => "x".repeat(PLUGIN_VIEW_ANSWER_BYTES + 1) });
    await big.handle({ source: frame, origin: "null", data: { channel: "chan_12345678", type: "hello", sdk: 1, wants: ["session.events.read"] } }, frame);
    expect(await big.handle({ source: frame, origin: "null", data: { channel: "chan_12345678", type: "read", id: 4, capability: "session.events.read" } }, frame)).toMatchObject({ ok: false, error: "too_large" });
    const failing = createViewBridge({ channel: "chan_12345678", view, read: async () => { throw new Error("403"); } });
    await failing.handle({ source: frame, origin: "null", data: { channel: "chan_12345678", type: "hello", sdk: 1, wants: ["session.events.read"] } }, frame);
    expect(await failing.handle({ source: frame, origin: "null", data: { channel: "chan_12345678", type: "read", id: 5, capability: "session.events.read" } }, frame)).toMatchObject({ ok: false, error: "unavailable" });
  });
});

describe("the neutral plugin contract lives in @agent/spec (R-plugin-next)", () => {
  it("names every list `use`, the page chips' and skills", async () => {
    const { PLUGIN_USE_VALUES } = await import("./plugin-resource");
    expect(PLUGIN_USE_VALUES).toEqual(["work_apps", "search_data", "create_media", "message", "this_mac", "skills"]);
  });
});

describe("choosing the built-in view back (F27)", () => {
  it("reads, changes and explains the kept built-in views", async () => {
    const { readBuiltInChoice, chooseBuiltIn, replacementState } = await import("./plugin-view");
    expect(readBuiltInChoice('["task-story","Bad Id",3]')).toEqual(["task-story"]);
    expect(readBuiltInChoice("not json")).toEqual([]);
    expect(chooseBuiltIn(["notes"], "task-story", true)).toEqual(["notes", "task-story"]);
    expect(chooseBuiltIn(["notes", "task-story"], "task-story", false)).toEqual(["notes"]);
    const view = { replaces: "task-story" };
    expect(replacementState(view, BUILT_IN, [], true)).toEqual({ builtIn: BUILT_IN[1], kept: false });
    expect(replacementState(view, BUILT_IN, ["task-story"], false)).toEqual({ builtIn: BUILT_IN[1], kept: true });
    expect(replacementState(view, BUILT_IN, [], false)).toBeNull();
    expect(replacementState({}, BUILT_IN, [], true)).toBeNull();
  });
});

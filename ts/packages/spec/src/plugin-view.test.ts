import { describe, expect, it } from "vitest";
import { parsePluginView, pluginViewDocument, type PluginViewContribution } from "./plugin-view";

const view: PluginViewContribution = {
  kind: "view", id: "overview", title: "Overview", resources: ["session.name"],
  content: [{ tag: "h2", resource: "session.name" }, { tag: "p", text: "Review progress" }],
};

describe("declarative Plugin views", () => {
  it("normalizes only the declared view contract", () => {
    expect(parsePluginView({ ...view, origin: "first_party", values: { secret: "ignored" } })).toEqual(view);
    // A script makes it a scripted view (F65): it is kept for the sandboxed script host, and the declarative document
    // never renders it.
    const scripted = parsePluginView({ ...view, actions: undefined, script: "agentsky.ready" });
    expect(scripted).toMatchObject({ script: "agentsky.ready" });
    expect(() => pluginViewDocument(scripted, {})).toThrow(/script host/);
  });
  it("keeps the apps a view is for, once each, and refuses an unknown or empty list", () => {
    expect(parsePluginView({ ...view, hosts: ["mac", "mac"] })).toEqual({ ...view, hosts: ["mac"] });
    expect(parsePluginView(view)).not.toHaveProperty("hosts");
    expect(() => parsePluginView({ ...view, hosts: [] })).toThrow(/hosts/);
    expect(() => parsePluginView({ ...view, hosts: ["windows"] })).toThrow(/hosts/);
    expect(() => parsePluginView({ ...view, hosts: "web" })).toThrow(/hosts/);
  });
  it.each([
    { tag: "script", text: "fetch('https://example.invalid')" },
    { tag: "a", href: "https://example.invalid" },
    { tag: "meta", httpEquiv: "refresh" },
    { tag: "p", onclick: "alert(1)" },
    { tag: "p", style: "background:url(https://example.invalid)" },
    { tag: "p", resource: "session.lifecycle" },
  ])("rejects undeclared code, navigation and resources %j", (node) => {
    expect(() => parsePluginView({ ...view, content: [node] })).toThrow();
  });
  it("escapes both authored text and authorized values inside a script-free document", () => {
    const document = pluginViewDocument({ ...view, content: [...view.content, { tag: "code", text: "</code><script>bad()</script>" }] }, { "session.name": "<img src=x onerror=bad()>" });
    expect(document).toContain("&lt;img src=x onerror=bad()&gt;");
    expect(document).toContain("&lt;/code&gt;&lt;script&gt;bad()&lt;/script&gt;");
    expect(document).not.toContain("<script>");
    expect(document).not.toContain("<img");
    expect(document).toContain("script-src 'none'");
    expect(document).toContain("form-action 'none'");
  });
  it("bounds size and recursion", () => {
    expect(() => parsePluginView({ ...view, content: Array.from({ length: 201 }, () => ({ tag: "p" })) })).toThrow();
    expect(() => parsePluginView({ ...view, content: Array.from({ length: 4 }, () => ({ tag: "p", text: "a".repeat(10_000) })) })).toThrow();
    let node: unknown = { tag: "p" };
    for (let depth = 0; depth < 10; depth++) node = { tag: "section", children: [node] };
    expect(() => parsePluginView({ ...view, content: [node] })).toThrow();
  });
  it("does not render undeclared supplied values or interpolate CSS markup", () => {
    const document = pluginViewDocument(view, { "plugin.version": "secret-version" }, { ink: "red;}</style><script>bad()</script>" });
    expect(document).not.toContain("secret-version");
    expect(document).not.toContain("<script>");
  });

  it("normalizes bounded host actions without putting their inputs in the iframe", () => {
    const action = { id: "revise", label: "Update objective", operation_id: "session.goal.edit", input: { objective: "Private draft" }, editable: ["objective"] };
    const parsed = parsePluginView({ ...view, actions: [action] });
    expect(parsed.actions).toEqual([action]);
    expect(pluginViewDocument(parsed, {})).not.toContain("Private draft");
    expect(() => parsePluginView({ ...view, actions: [action, action] })).toThrow(/unique/);
    expect(() => parsePluginView({ ...view, actions: [{ ...action, editable: ["not_declared"] }] })).toThrow(/declared/);
    expect(() => parsePluginView({ ...view, actions: [{ ...action, input: { objective: { code: "execute" } } }] })).toThrow(/text fields/);
  });
});

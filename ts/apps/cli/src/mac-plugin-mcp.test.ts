import { describe, expect, it } from "vitest";
import { ApiError } from "./api.js";
import { MacPluginServer, localPluginUrl, type PluginMcpDeps } from "./mac-plugin-mcp.js";
import type { Mac } from "./mac.js";

const MAC: Mac = { id: "mac_1", name: "Studio", online: true, last_seen_at: null, reach: { kinds: ["host", "screen"], screen: "ready" }, mounts: [{ id: "mnt_1", kind: "host", label: "This Mac", created_at: "" }] };
const LOCAL = "http://127.0.0.1:50123/mcp/secret/chat";

/** Waits until `signal` aborts, as a real fetch does; never answers otherwise. */
const hang = (signal?: AbortSignal) => new Promise<never>((_resolve, reject) => {
  signal?.addEventListener("abort", () => reject(signal.reason));
});

function deps(overrides: Partial<PluginMcpDeps> = {}): PluginMcpDeps & { relayed: string[]; posted: Array<{ url: string; body: Record<string, unknown> }> } {
  const relayed: string[] = [];
  const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
  return {
    relayed,
    posted,
    listMacs: async () => { relayed.push("listMacs"); return [MAC]; },
    askMac: async () => { throw new Error("must not ask"); },
    waitForAnswer: async () => { throw new Error("must not wait"); },
    callDeviceTool: async (_mount, tool) => { relayed.push(tool); return { content: [{ type: "text", text: `relay:${tool}` }] }; },
    fetch: (async (url: string, init: RequestInit) => {
      posted.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "local answer" }] } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
    token: () => "sky_test",
    localMachine: () => "mac_1",
    localUrl: () => undefined,
    ...overrides,
  };
}

describe("sky mac plugin-mcp ids", () => {
  it("serves Computer use under its id and under browser, the id agent plugins installed before the rename start with", () => {
    expect(new MacPluginServer("computer-use", deps()).plugin).toMatchObject({ name: "Computer use", reach: "screen" });
    expect(new MacPluginServer("browser", deps()).plugin).toBe(new MacPluginServer("computer-use", deps()).plugin);
    expect(() => new MacPluginServer("nope", deps())).toThrow(/plugin must be one of/);
  });
});

describe("sky mac plugin-mcp on a Mac chat", () => {
  it("answers WeChat and Meetings reads from the Mac app's loopback route, never the relay", async () => {
    const wechat = deps({ localUrl: () => LOCAL });
    const server = new MacPluginServer("wechat", wechat);
    expect(await server.call("wechat_status", {})).toEqual({ content: [{ type: "text", text: "local answer" }] });
    expect(await server.call("wechat_chats", {})).toEqual({ content: [{ type: "text", text: "local answer" }] });
    expect(wechat.posted.map((entry) => entry.url)).toEqual([LOCAL, LOCAL]);
    expect(wechat.posted[1]!.body).toMatchObject({ jsonrpc: "2.0", method: "tools/call", params: { name: "wechat_chats", arguments: {} } });
    const meetings = deps({ localUrl: () => LOCAL });
    await new MacPluginServer("meetings", meetings).call("list_call_notes", { q: "Acme" });
    expect(meetings.posted[0]!.body).toMatchObject({ params: { name: "list_call_notes", arguments: { q: "Acme" } } });
    expect([...wechat.relayed, ...meetings.relayed]).toEqual([]);
  });

  it("takes only a loopback route; anything else goes through the relay", async () => {
    for (const value of ["https://127.0.0.1:1/mcp/x", "http://example.com/mcp/x", "http://127.0.0.1:1/other", "http://u:p@127.0.0.1:1/mcp/x", "not a url"]) {
      expect(localPluginUrl(value)).toBeUndefined();
    }
    expect(localPluginUrl(LOCAL)).toBe(LOCAL);
    const relay = deps({ localUrl: () => "http://example.com/mcp/x" });
    expect(await new MacPluginServer("wechat", relay).call("wechat_status", {})).toEqual({ content: [{ type: "text", text: "relay:wechat_status" }] });
    expect(relay.posted).toEqual([]);
  });

  it("goes through the relay when the Mac app no longer listens on the route", async () => {
    const gone = deps({
      localUrl: () => LOCAL,
      fetch: (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }) as typeof fetch,
    });
    expect(await new MacPluginServer("wechat", gone).call("wechat_chats", {})).toEqual({ content: [{ type: "text", text: "relay:wechat_chats" }] });
    expect(gone.relayed).toEqual(["listMacs", "wechat_chats"]);
  });

  it("a local read that does not answer fails in time with a reason", async () => {
    const stuck = deps({ localUrl: () => LOCAL, fetch: ((_url: string, init: RequestInit) => hang(init.signal ?? undefined)) as typeof fetch, timeouts: { localRead: 50 } });
    const started = Date.now();
    const answer = await new MacPluginServer("wechat", stuck).call("wechat_chats", {});
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(answer.isError).toBe(true);
    expect(answer.content[0]!.text).toMatch(/AgentSky on this Mac did not answer wechat_chats/);
  });
});

describe("sky mac plugin-mcp through the relay", () => {
  it("a relayed read the Mac never answers fails within its bound, not after minutes", async () => {
    const stuck = deps({ callDeviceTool: (_mount, _tool, _args, _id, _workspace, signal) => hang(signal), timeouts: { relayRead: 50 } });
    const started = Date.now();
    const answer = await new MacPluginServer("wechat", stuck).call("wechat_chats", {});
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(answer.isError).toBe(true);
    expect(answer.content[0]!.text).toMatch(/did not get an answer from your Mac within 0 seconds \(wechat_chats\)/);
    expect(answer.content[0]!.text).not.toMatch(/may still happen/);
  });

  it("a relayed change that times out says it may still happen", async () => {
    const stuck = deps({ callDeviceTool: (_mount, _tool, _args, _id, _workspace, signal) => hang(signal), timeouts: { relayChange: 50 } });
    const answer = await new MacPluginServer("wechat", stuck).call("wechat_sweep_now", {});
    expect(answer.content[0]!.text).toMatch(/may still happen on the Mac/);
  });

  it("turns the relay's 524 into words an agent can act on", async () => {
    const timedOut = deps({ callDeviceTool: async () => { throw new ApiError(524, "http_error", "524 "); } });
    const answer = await new MacPluginServer("meetings", timedOut).call("list_call_notes", {});
    expect(answer.isError).toBe(true);
    expect(answer.content[0]!.text).toMatch(/relay timed out waiting for your Mac \(HTTP 524, list_call_notes\)/);
  });

  it("a Mac list that never comes back fails within the lookup bound", async () => {
    const stuck = deps({ listMacs: (signal) => hang(signal), timeouts: { relayLookup: 50 } });
    const answer = await new MacPluginServer("wechat", stuck).call("wechat_status", {});
    expect(answer.isError).toBe(true);
    expect(answer.content[0]!.text).toMatch(/listing your Macs/);
  });

  it("lists each host tool with whether it only reads", () => {
    const tools = new MacPluginServer("wechat", deps()).plugin.tools;
    expect(Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint]))).toEqual({ wechat_status: true, wechat_chats: true, wechat_messages: false, wechat_sweep_now: false });
  });
});

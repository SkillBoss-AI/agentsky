import { describe, it, expect, vi } from "vitest";
import { Readable, Writable } from "node:stream";
import { PassThrough } from "node:stream";
import { serveAcp, claudeAgentSdk, type AgentInterface, type AgentChunk, type StopReason } from "../src/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a Readable that emits lines and signals EOF. */
function makeInput(lines: string[]): Readable {
  const r = new Readable({ read() {} });
  for (const line of lines) r.push(`${line}\n`);
  r.push(null);
  return r;
}

/** Collect all bytes written to a Writable and parse them as JSON-RPC frames. */
function makeOutput(): { writable: Writable; frames: () => unknown[] } {
  const chunks: Buffer[] = [];
  const writable = new Writable({
    write(chunk: Buffer, _encoding, cb) {
      chunks.push(chunk);
      cb();
    },
  });
  const frames = () =>
    Buffer.concat(chunks)
      .toString()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  return { writable, frames };
}

function rpc(id: number | string, method: string, params?: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} });
}

function notify(method: string, params?: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", method, params: params ?? {} });
}

// ---------------------------------------------------------------------------
// Fake agent
// ---------------------------------------------------------------------------

interface FakeAgent extends AgentInterface {
  wasCancelled: boolean;
}

function fakeAgent(
  chunksFn: (emit: (c: AgentChunk) => void) => void = () => undefined,
): FakeAgent {
  const sessions = new Map<string, boolean>();
  const fa: FakeAgent = {
    wasCancelled: false,

    newSession(cwd, _mcpServers) {
      const id = `fake-${cwd.slice(-4)}`;
      sessions.set(id, true);
      return id;
    },

    loadSession(id) {
      return id;
    },

    prompt(_sessionId, _text, emit) {
      chunksFn(emit);
      return "end_turn" as StopReason;
    },

    cancel(_sessionId) {
      fa.wasCancelled = true;
    },
  };
  return fa;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("serveAcp", () => {
  it("initialize returns capabilities", async () => {
    const agent = fakeAgent();
    const { writable, frames } = makeOutput();
    const input = makeInput([rpc(1, "initialize")]);
    await serveAcp({ agent, input, output: writable });
    const f = frames();
    expect(f).toHaveLength(1);
    const resp = f[0] as { id: number; result: { protocolVersion: number; agentCapabilities: { loadSession: boolean }; authMethods: unknown[] } };
    expect(resp.id).toBe(1);
    expect(resp.result.protocolVersion).toBe(1);
    expect(resp.result.agentCapabilities.loadSession).toBe(true);
    expect(Array.isArray(resp.result.authMethods)).toBe(true);
  });

  it("session/new calls newSession and returns sessionId", async () => {
    const agent = fakeAgent();
    const newSessionSpy = vi.spyOn(agent as AgentInterface, "newSession");
    const { writable, frames } = makeOutput();
    const input = makeInput([
      rpc(1, "session/new", { cwd: "/work", mcpServers: {} }),
    ]);
    await serveAcp({ agent, input, output: writable });
    const f = frames();
    expect(newSessionSpy).toHaveBeenCalledWith("/work", {});
    const resp = f[0] as { result: { sessionId: string } };
    expect(typeof resp.result.sessionId).toBe("string");
    expect(resp.result.sessionId.length).toBeGreaterThan(0);
  });

  it("session/load hands the agent the id and cwd and answers an empty result", async () => {
    const agent = fakeAgent();
    const loadSpy = vi.spyOn(agent as AgentInterface, "loadSession");
    const { writable, frames } = makeOutput();
    const input = makeInput([
      rpc(1, "session/load", { sessionId: "abc-123", cwd: "/work" }),
    ]);
    await serveAcp({ agent, input, output: writable });
    expect(loadSpy).toHaveBeenCalledWith("abc-123", "/work");
    expect((frames()[0] as { result: unknown }).result).toEqual({});
  });

  it("session/prompt streams chunks and returns stopReason", async () => {
    const agent = fakeAgent((emit) => {
      emit({ type: "agent_message_chunk", text: "hello" });
      emit({ type: "agent_thought_chunk", text: "thinking..." });
      emit({ type: "tool_call", id: "tc1", name: "bash", input: { cmd: "ls" } });
      emit({ type: "tool_call_update", id: "tc1", output: "file.txt", error: null });
    });
    const { writable, frames } = makeOutput();
    const input = makeInput([
      rpc(1, "session/prompt", {
        sessionId: "s1",
        prompt: [{ type: "text", text: "do something" }],
      }),
    ]);
    await serveAcp({ agent, input, output: writable });
    const f = frames() as Array<{ method?: string; params?: unknown; result?: unknown }>;
    // 4 notifications + 1 response
    const notifications = f.filter((fr) => fr.method === "session/update");
    expect(notifications).toHaveLength(4);
    expect(notifications[0].params).toEqual({ sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello" } } });
    expect(notifications[1].params).toEqual({ sessionId: "s1", update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking..." } } });
    expect(notifications[2].params).toEqual({ sessionId: "s1", update: { sessionUpdate: "tool_call", toolCallId: "tc1", title: "bash", kind: "other", status: "in_progress", rawInput: { cmd: "ls" } } });
    expect(notifications[3].params).toEqual({ sessionId: "s1", update: { sessionUpdate: "tool_call_update", toolCallId: "tc1", status: "completed", content: [{ type: "content", content: { type: "text", text: "file.txt" } }] } });
    const response = f.find((fr) => fr.result !== undefined);
    expect(response?.result).toMatchObject({ stopReason: "end_turn" });
  });

  it("session/cancel calls cancel and returns ok", async () => {
    const agent = fakeAgent();
    const { writable, frames } = makeOutput();
    const input = makeInput([
      rpc(1, "session/cancel", { sessionId: "s1" }),
    ]);
    await serveAcp({ agent, input, output: writable });
    expect(agent.wasCancelled).toBe(true);
    const f = frames();
    const resp = f[0] as { result: Record<string, unknown> };
    expect(resp.result).toEqual({});
  });

  it("unknown method returns method-not-found error", async () => {
    const agent = fakeAgent();
    const { writable, frames } = makeOutput();
    const input = makeInput([rpc(1, "no_such_method")]);
    await serveAcp({ agent, input, output: writable });
    const f = frames();
    const resp = f[0] as { error: { code: number; message: string } };
    expect(resp.error.code).toBe(-32601);
  });

  it("forwards a permission request to the client and acts on its answer", async () => {
    const input = new PassThrough();
    const { writable, frames } = makeOutput();
    const decisions: boolean[] = [];
    const agent: AgentInterface = {
      newSession: () => "s1",
      async prompt(_id, _text, _emit, context) {
        decisions.push(await context.requestPermission({ id: "t1", name: "Bash", input: { command: "rm -rf /" }, kind: "execute" }));
        decisions.push(await context.requestPermission({ id: "t2", name: "Read", input: {}, kind: "read" }));
        return "end_turn" as StopReason;
      },
      cancel: () => undefined,
    };
    const served = serveAcp({ agent, input, output: writable });
    input.write(`${rpc(1, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "go" }] })}\n`);
    const answer = async (n: number, optionId: string) => {
      for (;;) {
        const asks = frames().filter((f) => (f as { method?: string }).method === "session/request_permission");
        if (asks.length >= n) return input.write(`${JSON.stringify({ jsonrpc: "2.0", id: (asks[n - 1] as { id: string }).id, result: { outcome: { outcome: "selected", optionId } } })}\n`);
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await answer(1, "reject");
    await answer(2, "allow");
    await new Promise((r) => setTimeout(r, 20));
    input.end();
    await served;
    const ask = frames().find((f) => (f as { method?: string }).method === "session/request_permission") as { params: Record<string, unknown> };
    expect(ask.params).toMatchObject({ sessionId: "s1", toolCall: { toolCallId: "t1", title: "Bash", kind: "execute" } });
    expect(decisions).toEqual([false, true]);
    expect(frames().find((f) => (f as { id?: number }).id === 1)).toMatchObject({ result: { stopReason: "end_turn" } });
  });

  it("session/cancel aborts the running turn, which ends cancelled", async () => {
    const input = new PassThrough();
    const { writable, frames } = makeOutput();
    const agent: AgentInterface = {
      newSession: () => "s1",
      prompt: (_id, _text, emit, context) => new Promise<StopReason>((resolve, reject) => {
        emit({ type: "agent_message_chunk", text: "working" });
        context.signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
      cancel: () => undefined,
    };
    const served = serveAcp({ agent, input, output: writable });
    input.write(`${rpc(1, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "go" }] })}\n`);
    await new Promise((r) => setTimeout(r, 10));
    input.write(`${notify("session/cancel", { sessionId: "s1" })}\n`);
    await new Promise((r) => setTimeout(r, 10));
    input.end();
    await served;
    expect(frames().find((f) => (f as { id?: number }).id === 1)).toMatchObject({ result: { stopReason: "cancelled" } });
  });
});

describe("claudeAgentSdk", () => {
  const run = async (agent: AgentInterface, id: string, allow = true) => {
    const chunks: AgentChunk[] = [];
    const stop = await agent.prompt(id, "hello", (c) => chunks.push(c), {
      signal: new AbortController().signal,
      requestPermission: async () => allow,
    });
    return { chunks, stop };
  };

  it("starts the SDK session under the ACP id, then resumes it, and maps the stream", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const agent = claudeAgentSdk({
      query: ({ options }) => {
        calls.push(options);
        return (async function* () {
          yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } } };
          yield { type: "stream_event", parent_tool_use_id: "sub", event: { type: "content_block_delta", delta: { type: "text_delta", text: "subagent" } } };
          yield { type: "assistant", message: { content: [{ type: "text", text: "Hi" }, { type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls" } }] } };
          yield { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "a.txt" }] }] } };
          yield { type: "result", subtype: "success", stop_reason: "end_turn" };
        })();
      },
    });
    const id = await agent.newSession("/workspace", []);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const first = await run(agent, id);
    expect(first.stop).toBe("end_turn");
    expect(first.chunks).toEqual([
      { type: "agent_message_chunk", text: "Hi" },
      { type: "tool_call", id: "tu1", name: "Bash", input: { command: "ls" }, kind: "execute" },
      { type: "tool_call_update", id: "tu1", output: "a.txt", error: null },
    ]);
    await run(agent, id);
    expect(calls[0]).toMatchObject({ cwd: "/workspace", sessionId: id });
    expect(calls[0]).not.toHaveProperty("resume");
    expect(calls[1]).toMatchObject({ resume: id });
    expect(calls[1]).not.toHaveProperty("sessionId");
  });

  it("resumes a loaded session and answers SDK permission checks from the client", async () => {
    let options: Record<string, unknown> = {};
    const agent = claudeAgentSdk({
      query: (params) => {
        options = params.options;
        return (async function* () { yield { type: "result", subtype: "success" }; })();
      },
    });
    const id = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
    await agent.loadSession!(id, "/workspace");
    await run(agent, id, false);
    expect(options).toMatchObject({ resume: id, cwd: "/workspace" });
    const canUseTool = options.canUseTool as (n: string, i: Record<string, unknown>, o: { toolUseID: string }) => Promise<{ behavior: string }>;
    expect((await canUseTool("Bash", { command: "rm" }, { toolUseID: "tu9" })).behavior).toBe("deny");
    await expect(Promise.resolve().then(() => agent.loadSession!("not-a-uuid", "/w"))).rejects.toThrow("unknown session");
  });

  it("throws on a failed turn and reports max turns as its own stop reason", async () => {
    const results = [{ type: "result", subtype: "error_during_execution", errors: ["upstream 500"] }, { type: "result", subtype: "error_max_turns" }];
    const agent = claudeAgentSdk({ query: () => (async function* () { yield results.shift()!; })() });
    const id = await agent.newSession("/w", []);
    await expect(run(agent, id)).rejects.toThrow("upstream 500");
    expect((await run(agent, id)).stop).toBe("max_turn_requests");
  });
});

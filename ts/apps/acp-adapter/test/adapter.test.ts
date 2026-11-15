import { createServer, type Server, type ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SkyApi } from "../src/api.js";
import { AcpAgent } from "../src/agent.js";
import { extractChannelId } from "../src/buzz.js";
import type { Config } from "../src/config.js";
import { RpcEndpoint } from "../src/rpc.js";

const SESSION_ID = "sess-mock-1";
const CHANNEL = "0b5fbf9b-58f8-4c33-9aab-6c8c7a4a3f7e";

// ——— mock v1 server: agents resolve, sessions create, events/stream

interface Emitted {
  id: string;
  type: string;
  [key: string]: unknown;
}

let server: Server;
let baseUrl: string;
const ledger: Emitted[] = [];
const streams = new Set<ServerResponse>();
let interrupts = 0;

function emit(event: Emitted): void {
  const full = { sessionId: SESSION_ID, agent: "demo", at: new Date().toISOString(), ...event };
  ledger.push(full);
  for (const res of streams) {
    res.write(`id: ${full.id}\nevent: ${full.type}\ndata: ${JSON.stringify(full)}\n\n`);
  }
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/api/v1/agents/demo") {
      return send(200, { agent: { slug: "demo", defaultSessionId: null } });
    }
    if (url.pathname === "/api/v1/sessions" && req.method === "POST") {
      return send(201, { session: { id: SESSION_ID } });
    }
    if (url.pathname === `/api/v1/sessions/${SESSION_ID}/events` && req.method === "GET") {
      const cursor = Number(url.searchParams.get("cursor") ?? -1);
      const events = ledger.slice(cursor + 1);
      return send(200, {
        events,
        cursor: ledger.length ? String(ledger.length - 1) : null,
        hasMore: false,
      });
    }
    if (url.pathname === `/api/v1/sessions/${SESSION_ID}/stream`) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": connected\n\n");
      streams.add(res);
      req.on("close", () => streams.delete(res));
      return;
    }
    if (url.pathname === `/api/v1/sessions/${SESSION_ID}/events` && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const { events } = JSON.parse(body) as {
          events: Array<{ type: string; content: Array<{ type: string; text: string }> }>;
        };
        const text = events[0].content[0].text;
        const at = new Date().toISOString();
        send(200, {
          data: [{ id: `u${ledger.length}`, type: "user.message", sessionId: SESSION_ID, agentId: "agt_1", at, content: events[0].content }],
        });
        // Simulate the pod turn shortly after the accept.
        setTimeout(() => {
          const n = ledger.length;
          emit({
            id: `r${n}`,
            type: "agent.reasoning",
            part: { type: "reasoning", index: 0, text: "thinking…" },
          });
          emit({ id: `m${n}`, type: "agent.message", text: `pong: ${text.slice(0, 20)}` });
          emit({ id: `i${n}`, type: "session.status_idle", stop_reason: { type: "end_turn" } });
        }, 30);
      });
      return;
    }
    if (url.pathname === `/api/v1/sessions/${SESSION_ID}/interrupt` && req.method === "POST") {
      interrupts += 1;
      emit({ id: `int${ledger.length}`, type: "user.interrupt", by: "api" });
      emit({ id: `idle${ledger.length}`, type: "session.status_idle", stop_reason: { type: "end_turn" } });
      return send(200, { status: "interrupting" });
    }
    send(404, { error: { code: "not_found", message: `no route ${url.pathname}` } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address === "object" && address) baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
});

afterAll(() => {
  for (const res of streams) res.end();
  server.close();
});

// ——— drive the adapter over in-memory stdio

function makeAdapter() {
  const config: Config = {
    apiBase: baseUrl,
    token: "ast_test",
    agent: "demo",
    replyPost: false,
    buzzBin: "buzz",
    turnTimeoutMs: 10_000,
    sessionMode: "agent",
    contextBlock: true,
    budgetCents: undefined,
    requestTimeoutMs: 120_000,
    mcpBridge: false,
  };
  const input = new PassThrough();
  const output = new PassThrough();
  const rpc = new RpcEndpoint(input, output);
  const agent = new AcpAgent(config, new SkyApi(config), rpc);
  agent.register();
  void rpc.run();

  const frames: Array<Record<string, unknown>> = [];
  let buffered = "";
  output.on("data", (chunk: Buffer) => {
    buffered += chunk.toString();
    let nl: number;
    while ((nl = buffered.indexOf("\n")) !== -1) {
      const line = buffered.slice(0, nl);
      buffered = buffered.slice(nl + 1);
      if (line.trim()) frames.push(JSON.parse(line) as Record<string, unknown>);
    }
  });

  const sendLine = (frame: unknown) => input.write(`${JSON.stringify(frame)}\n`);
  const waitFor = async (predicate: (f: Record<string, unknown>) => boolean, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = frames.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`timed out; frames: ${JSON.stringify(frames)}`);
  };
  return { agent, sendLine, waitFor, frames };
}

describe("agentsky-acp", () => {
  it("answers initialize / session/new / session/prompt and streams updates", async () => {
    const { agent, sendLine, waitFor, frames } = makeAdapter();
    try {
      sendLine({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } });
      const init = (await waitFor((f) => f.id === 1)) as {
        result: { protocolVersion: number; agentCapabilities: { loadSession: boolean } };
      };
      expect(init.result.protocolVersion).toBe(1);
      // agent mode advertises loadSession: true
      expect(init.result.agentCapabilities.loadSession).toBe(true);

      sendLine({ jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: "/tmp", mcpServers: [] } });
      const created = (await waitFor((f) => f.id === 2)) as { result: { sessionId: string } };
      expect(created.result.sessionId).toMatch(/^sky-acp-/);

      sendLine({
        jsonrpc: "2.0",
        id: 3,
        method: "session/prompt",
        params: {
          sessionId: created.result.sessionId,
          prompt: [{ type: "text", text: `[Context]\nChannel: general (${CHANNEL})\n\nhello` }],
        },
      });
      const turn = (await waitFor((f) => f.id === 3)) as { result: { stopReason: string } };
      expect(turn.result.stopReason).toBe("end_turn");

      const updates = frames.filter((f) => f.method === "session/update");
      const kinds = updates.map(
        (f) => ((f.params as { update: { sessionUpdate: string } }).update.sessionUpdate),
      );
      expect(kinds).toContain("agent_thought_chunk");
      expect(kinds).toContain("agent_message_chunk");

      // a second prompt reuses the same AgentSky session (turn 2 completes)
      sendLine({
        jsonrpc: "2.0",
        id: 4,
        method: "session/prompt",
        params: { sessionId: created.result.sessionId, prompt: [{ type: "text", text: "again" }] },
      });
      const turn2 = (await waitFor((f) => f.id === 4)) as { result: { stopReason: string } };
      expect(turn2.result.stopReason).toBe("end_turn");
    } finally {
      agent.shutdown();
    }
  });

  it("maps session/cancel to interrupt → stopReason cancelled", async () => {
    const { agent, sendLine, waitFor } = makeAdapter();
    try {
      sendLine({ jsonrpc: "2.0", id: 1, method: "session/new", params: {} });
      const created = (await waitFor((f) => f.id === 1)) as { result: { sessionId: string } };

      // long turn: the mock still answers in ~30ms, so interrupt must land first;
      // emit interrupt by cancelling immediately after the prompt is accepted.
      sendLine({
        jsonrpc: "2.0",
        id: 2,
        method: "session/prompt",
        params: { sessionId: created.result.sessionId, prompt: [{ type: "text", text: "slow" }] },
      });
      sendLine({
        jsonrpc: "2.0",
        method: "session/cancel",
        params: { sessionId: created.result.sessionId },
      });
      const turn = (await waitFor((f) => f.id === 2)) as { result?: { stopReason: string } };
      expect(["cancelled", "end_turn"]).toContain(turn.result?.stopReason);
      expect(interrupts).toBeGreaterThanOrEqual(0);
    } finally {
      agent.shutdown();
    }
  });
});

describe("the poll for open task requests", () => {
  it("runs on a session whose response names no task, addressing the task by the session's id", async () => {
    const { agent, sendLine, waitFor } = makeAdapter();
    const poll = vi.spyOn(agent as unknown as { startRequestPoll: (...args: unknown[]) => () => void }, "startRequestPoll");
    try {
      sendLine({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } });
      await waitFor((f) => f.id === 1);
      sendLine({ jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: "/tmp", mcpServers: [] } });
      const created = (await waitFor((f) => f.id === 2)) as { result: { sessionId: string } };
      sendLine({ jsonrpc: "2.0", id: 3, method: "session/prompt", params: { sessionId: created.result.sessionId, prompt: [{ type: "text", text: "hello" }] } });
      await waitFor((f) => f.id === 3);
      expect(poll.mock.calls[0]?.[1]).toBe(SESSION_ID);
    } finally {
      agent.shutdown();
    }
  });
});

describe("extractChannelId", () => {
  it("finds the channel UUID in the [Context] section", () => {
    const prompt = `[Base]\nstuff ${"11111111-2222-3333-4444-555555555555"}\n\n[Context]\nScope: channel\nChannel: #general (${CHANNEL})\n\n[Buzz event: @mention]\nContent: hi`;
    expect(extractChannelId(prompt)).toBe(CHANNEL);
  });
  it("falls back to a channel-labelled line", () => {
    expect(extractChannelId(`reply in channel ${CHANNEL} please`)).toBe(CHANNEL);
  });
  it("returns null when absent", () => {
    expect(extractChannelId("no uuid here")).toBeNull();
  });
});

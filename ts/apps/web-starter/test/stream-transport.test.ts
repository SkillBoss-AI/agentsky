// The stream transport: a browser opens the stream with a single-use ticket and no Authorization header; Node keeps
// the bearer header; a backend without tickets (404) falls back to the bearer stream.
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@agentsky/sdk";
import { API_KEY, startMockApi, type MockApi } from "./mock-api";
import { defaultStreamTransport, followSession, TranscriptFold } from "../src/transcript";

let api: MockApi | null = null;
afterEach(async () => { await api?.close(); api = null; });

async function openOnce(transport: "ticket" | "bearer", routes?: (api: MockApi) => void) {
  api = await startMockApi();
  routes?.(api);
  const sky = createClient({ apiKey: API_KEY, baseUrl: api.apiUrl });
  const created = await sky.POST("/sessions", { body: { agent: "agent_mock" } as never });
  const sessionId = (created.data as { session: { id: string } }).session.id;
  const controller = new AbortController();
  const done = followSession(sky, sessionId, new TranscriptFold(), () => {}, controller.signal, { transport, apiUrl: api.apiUrl, reconnectMs: 10 });
  const started = Date.now();
  while (!api.calls.some((c) => c.path === `/v1/sessions/${sessionId}/stream`) && Date.now() - started < 5000) await new Promise((r) => setTimeout(r, 20));
  controller.abort();
  await done;
  return api.calls.filter((c) => c.path.startsWith(`/v1/sessions/${sessionId}/stream`));
}

describe("the stream transport", () => {
  it("is a ticket in a browser and the bearer header elsewhere", () => {
    // This file runs in Node: no window, no document.
    expect(defaultStreamTransport()).toBe("bearer");
  });

  it("opens a ticketed stream with no Authorization header", async () => {
    const calls = await openOnce("ticket");
    expect(calls.map((c) => [c.method, c.path.split("/").at(-1), c.bearer])).toEqual([
      ["POST", "stream_tickets", API_KEY],
      ["GET", "stream", null],
    ]);
  });

  it("keeps the bearer header in Node", async () => {
    const calls = await openOnce("bearer");
    expect(calls.map((c) => [c.method, c.path.split("/").at(-1), c.bearer])).toEqual([["GET", "stream", API_KEY]]);
  });

  it("falls back to the bearer stream on a backend without tickets", async () => {
    const calls = await openOnce("ticket", (mock) => {
      const index = mock.routes.findIndex((route) => route.path === "/sessions/{id}/stream_tickets");
      mock.routes.splice(index, 1);
    });
    expect(calls.map((c) => [c.method, c.path.split("/").at(-1), c.bearer])).toEqual([
      ["POST", "stream_tickets", API_KEY],
      ["GET", "stream", API_KEY],
    ]);
  });
});

import { expect, it } from "vitest";
import { createClient } from "../src/index";
// @ts-expect-error The reference app is plain JavaScript with JSDoc types.
import { runTask } from "../examples/session-receipt.mjs";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function platform({ endWith = "session.status_idle" } = {}) {
  const seen: string[] = [];
  let polls = 0;
  const fetch = async (request: Request) => {
    const url = new URL(request.url);
    seen.push(`${request.method} ${url.pathname}${url.search}`);
    if (request.method === "POST" && url.pathname === "/v1/sessions") return json({ session: { id: "sess_1", status: "provisioning" } }, 201);
    if (request.method === "POST" && url.pathname === "/v1/sessions/sess_1/events") {
      expect(await request.json()).toEqual({ events: [{ type: "user.message", content: [{ type: "text", text: "Say hi" }] }] });
      return json({ data: [{ id: "evt_1", type: "user.message", sessionId: "sess_1", rowId: 10 }] });
    }
    if (request.method === "GET" && url.pathname === "/v1/sessions/sess_1/events") {
      polls += 1;
      // The newest ending before the task is an older turn's; the reference app must wait past it.
      const events = polls === 1 ? [{ id: "evt_0", type: "session.status_idle", sessionId: "sess_1", rowId: 4 }] : [{ id: "evt_9", type: endWith, sessionId: "sess_1", rowId: 12, stop_reason: "end_turn" }];
      return json({ events, cursor: null, hasMore: false });
    }
    if (request.method === "GET" && url.pathname === "/v1/sessions/sess_1/usage") return json({ session: "sess_1", totals: { billedCostUsd: 0.0123, inputTokens: 1200, outputTokens: 80 }, entries: [], cursor: null });
    return json({ error: { code: "not_found", message: url.pathname } }, 404);
  };
  return { fetch, seen };
}

it("starts a Session, sends one task, waits for that turn to end, and returns its receipt", async () => {
  const { fetch, seen } = platform();
  const sky = createClient({ apiKey: "ast_test", baseUrl: "https://api.example/v1", fetch });
  const receipt = await runTask(sky, { agent: "claude_code", task: "Say hi", pollMs: 0, sleep: async () => {} });
  expect(receipt).toEqual({ session: "sess_1", ended: "session.status_idle", stopReason: "end_turn", billedUsd: 0.0123, inputTokens: 1200, outputTokens: 80 });
  expect(seen[0]).toBe("POST /v1/sessions");
  expect(seen[1]).toBe("POST /v1/sessions/sess_1/events");
  expect(seen.filter((line) => line.startsWith("GET /v1/sessions/sess_1/events"))).toHaveLength(2);
  expect(seen.at(-1)).toBe("GET /v1/sessions/sess_1/usage");
});

it("reports a turn that ended in an error, and stops waiting at its deadline", async () => {
  const sky = createClient({ apiKey: "ast_test", baseUrl: "https://api.example/v1", fetch: platform({ endWith: "session.error" }).fetch });
  expect((await runTask(sky, { agent: "claude_code", task: "Say hi", pollMs: 0, sleep: async () => {} })).ended).toBe("session.error");
  const stuck = createClient({ apiKey: "ast_test", baseUrl: "https://api.example/v1", fetch: async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === "/v1/sessions") return json({ session: { id: "sess_2" } }, 201);
    if (request.method === "POST") return json({ data: [{ id: "e", type: "user.message", sessionId: "sess_2", rowId: 1 }] });
    return json({ events: [], cursor: null, hasMore: false });
  } });
  await expect(runTask(stuck, { agent: "a", task: "t", pollMs: 0, timeoutMs: -1, sleep: async () => {} })).rejects.toThrow(/did not end/);
});

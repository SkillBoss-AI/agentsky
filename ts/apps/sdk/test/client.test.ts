import { expect, it, vi } from "vitest";
import { createClient, DEFAULT_BASE_URL } from "../src/index";

function recorder() {
  const requests: Request[] = [];
  const fetch = vi.fn(async (request: Request) => {
    requests.push(request);
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { fetch, requests };
}

it("sends the key and the workspace on every request, to the production API by default", async () => {
  const { fetch, requests } = recorder();
  const sky = createClient({ apiKey: "ast_test", workspace: "acme", fetch });
  const { data, error } = await sky.GET("/agents");
  expect(error).toBeUndefined();
  expect(data).toEqual({ data: [] });
  expect(requests[0].url).toBe(`${DEFAULT_BASE_URL}/agents`);
  expect(requests[0].headers.get("authorization")).toBe("Bearer ast_test");
  expect(requests[0].headers.get("x-universe")).toBe("acme");
});

it("uses a given base and leaves the workspace header off when none is named", async () => {
  const { fetch, requests } = recorder();
  await createClient({ apiKey: "ast_test", baseUrl: "http://localhost:3000/api/v1/", fetch }).GET("/agents");
  expect(requests[0].url).toBe("http://localhost:3000/api/v1/agents");
  expect(requests[0].headers.has("x-universe")).toBe(false);
});

it("refuses to build a client without a key", () => {
  expect(() => createClient({ apiKey: "" })).toThrow(/apiKey is required/);
});

it("types request bodies from the API's schemas", async () => {
  const { fetch, requests } = recorder();
  await createClient({ apiKey: "ast_test", fetch }).POST("/sessions", { body: { agent: "claude_code" } });
  expect(requests[0].method).toBe("POST");
  expect(await requests[0].json()).toEqual({ agent: "claude_code" });
});

it("types shared Session execution targets, pagination and independent stop requests", async () => {
  const { fetch, requests } = recorder();
  const sky = createClient({ apiKey: "ast_test", workspace: "team", fetch });
  await sky.GET("/runs", { params: { query: { session_id: "session_1", cursor: "run_old", limit: 10 } } });
  expect(new URL(requests[0].url).searchParams.get("session_id")).toBe("session_1");
  await sky.POST("/runs", { params: { header: { "Idempotency-Key": "start" } }, body: {
    product: "openai/codex", session_id: "session_1", agent_id: "agent_2", input: "Do the work",
  } });
  expect(await requests[1].json()).toMatchObject({ session_id: "session_1", agent_id: "agent_2" });
  expect(requests[1].headers.get("idempotency-key")).toBe("start");
  await sky.POST("/runs/{id}/events", { params: { path: { id: "run_2" }, header: { "Idempotency-Key": "stop" } }, body: { events: [{ type: "user.interrupt" }] } });
  expect(requests[2].url).toBe(`${DEFAULT_BASE_URL}/runs/run_2/events`);
  expect(requests[2].headers.get("x-universe")).toBe("team");
});

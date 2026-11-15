import { afterEach, beforeEach, expect, it, vi } from "vitest";

const apiRaw = vi.hoisted(() => vi.fn());
vi.mock("./api.js", async (original) => ({ ...await original<typeof import("./api.js")>(), apiRaw }));

import { callTool, listTools } from "./tool-command.js";

let log: ReturnType<typeof vi.spyOn>;
const answer = (result: unknown, status = 200) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  apiRaw.mockReset();
  process.exitCode = 0;
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
  process.exitCode = 0;
});

it("lists every page of tools from /v1/mcp with the MCP accept header", async () => {
  apiRaw
    .mockResolvedValueOnce(answer({ tools: [{ name: "whoami", description: "Who this connection is\nmore" }], nextCursor: "2" }))
    .mockResolvedValueOnce(answer({ tools: [{ name: "github__create_issue", description: "Open an issue (from the github plugin)" }] }));
  await listTools();
  expect(log.mock.calls.map((c) => c[0])).toEqual(["whoami\tWho this connection is", "github__create_issue\tOpen an issue (from the github plugin)"]);
  expect(apiRaw).toHaveBeenNthCalledWith(1, "POST", "/mcp", { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }), accept: "application/json, text/event-stream" });
  expect(JSON.parse(apiRaw.mock.calls[1][2].body).params).toEqual({ cursor: "2" });
});

it("calls one tool with its JSON arguments and exits 1 on a tool error", async () => {
  apiRaw.mockResolvedValueOnce(answer({ content: [{ type: "text", text: "opened #7" }] }));
  await callTool("github__create_issue", { json: '{"title":"Bug"}' });
  expect(log).toHaveBeenCalledWith("opened #7");
  expect(JSON.parse(apiRaw.mock.calls[0][2].body).params).toEqual({ name: "github__create_issue", arguments: { title: "Bug" } });
  expect(process.exitCode).toBe(0);
  apiRaw.mockResolvedValueOnce(answer({ isError: true, content: [{ type: "text", text: "restricted_token: GET /billing is not agent-callable" }] }));
  await callTool("call_api", { json: "-" }, () => '{"method":"GET","path":"/billing"}');
  expect(process.exitCode).toBe(1);
});

it("refuses arguments that are not a JSON object, and surfaces protocol and HTTP errors", async () => {
  await expect(callTool("whoami", { json: "[1]" })).rejects.toThrow(/JSON object/);
  await expect(callTool("whoami", { json: "nope" })).rejects.toThrow(/must be JSON/);
  apiRaw.mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Tool nope not found" } })));
  await expect(callTool("nope")).rejects.toThrow("Tool nope not found");
  apiRaw.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "invalid_token" } }), { status: 401 }));
  await expect(listTools()).rejects.toThrow("HTTP 401");
});

// `sky tool` — the platform MCP server's tools from the terminal, with the logged-in key: the same list and calls an
// MCP client gets from /v1/mcp, so a tool the server lists is here without a command of its own.
import { readFileSync } from "node:fs";

import { apiRaw } from "./api.js";

type Tool = { name: string; description?: string; inputSchema?: unknown };
type ToolResult = { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean };

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const res = await apiRaw("POST", "/mcp", {
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    accept: "application/json, text/event-stream",
  });
  const body = (await res.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null;
  if (!res.ok || !body) throw new Error(`${method}: HTTP ${res.status}`);
  if (body.error) throw new Error(`${method}: ${body.error.message ?? "the MCP server refused the request"}`);
  if (!body.result) throw new Error(`${method}: the MCP server's answer has no result`);
  return body.result;
}

/** Every tool this key can call on the platform MCP server, one per line, or as JSON with their input schemas. */
export async function listTools(opts: { json?: boolean } = {}): Promise<void> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await rpc<{ tools: Tool[]; nextCursor?: string }>("tools/list", cursor ? { cursor } : {});
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  if (opts.json) {
    console.log(JSON.stringify(tools, null, 2));
    return;
  }
  for (const tool of tools) console.log(`${tool.name}\t${(tool.description ?? "").split("\n")[0]}`);
}

/** Call one tool with its arguments as a JSON object: inline, `@file` or `-` for stdin. A tool error exits 1. */
export async function callTool(name: string, opts: { json?: string } = {}, stdin: () => string = () => readFileSync(0, "utf8")): Promise<void> {
  const raw = opts.json === undefined ? "{}" : opts.json === "-" ? stdin() : opts.json.startsWith("@") ? readFileSync(opts.json.slice(1), "utf8") : opts.json;
  let args: unknown;
  try {
    args = JSON.parse(raw);
  } catch {
    throw new Error("--json must be JSON (inline, @file or - for stdin)");
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("--json must be a JSON object");
  const result = await rpc<ToolResult>("tools/call", { name, arguments: args });
  for (const part of result.content ?? []) console.log(part.type === "text" ? part.text ?? "" : JSON.stringify(part));
  if (!result.content?.length && result.structuredContent !== undefined) console.log(JSON.stringify(result.structuredContent));
  if (result.isError) process.exitCode = 1;
}

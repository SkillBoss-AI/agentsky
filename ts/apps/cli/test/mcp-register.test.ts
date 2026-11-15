import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mcpToolListOf } from "@agent/spec/mcp-tool-list";
import { mcpUrlFor, refreshMcpRegistrations, registeredToolList, registerMcpServer, type CommandRunner, type McpClient } from "../src/mcp-register.js";

const API = "https://api.agentsky.dev/v1";
const BARE = "https://api.agentsky.dev/v1/mcp";
const SHORT = "https://api.agentsky.dev/v1/mcp?tools=short";

function codexHome(config?: string): McpClient {
  const root = mkdtempSync(join(tmpdir(), "sky-mcp-"));
  if (config !== undefined) writeFileSync(join(root, "config.toml"), config);
  return { id: "codex", name: "Codex", root };
}

function fakeRunner(): CommandRunner & { calls: string[][] } {
  const calls: string[][] = [];
  return { calls, has: () => true, run: (_command, args) => { calls.push(args); return { status: 0, stderr: "" }; } };
}

describe("the MCP address sky setup registers", () => {
  it("asks for the short tool list, while the bare address stays every tool", () => {
    expect(mcpUrlFor(API, "short")).toBe(SHORT);
    expect(mcpUrlFor(`${API}/`, "short")).toBe(SHORT);
    expect(mcpUrlFor(API)).toBe(BARE);
    expect(mcpToolListOf(SHORT)).toBe("short");
    expect(mcpToolListOf(BARE)).toBe("every");
    expect(mcpToolListOf(`${BARE}?tools=bogus`)).toBeNull();
  });

  it("writes the short-list address into a new Codex registration", () => {
    const codex = codexHome();
    expect(registerMcpServer(codex, { token: "ast_new", mcpUrl: mcpUrlFor(API, "short") }).outcome).toBe("registered");
    expect(readFileSync(join(codex.root, "config.toml"), "utf8")).toContain(`url = "${SHORT}"`);
    expect(registeredToolList(codex)).toBe("short");
  });

  it("registers Claude Code at the short-list address", () => {
    const runner = fakeRunner();
    registerMcpServer({ id: "claude_code", name: "Claude Code", root: "/nowhere" }, { token: "ast_new", mcpUrl: mcpUrlFor(API, "short") }, runner);
    expect(runner.calls.at(-1)).toContain(SHORT);
  });
});

describe("a registration made before the short list", () => {
  it("is read as every tool", () => {
    const codex = codexHome(`[mcp_servers.agentsky]\nurl = "${BARE}"\nhttp_headers = { Authorization = "Bearer ast_old" }\n`);
    expect(registeredToolList(codex)).toBe("every");
  });

  it("keeps every tool when a login refreshes its token", () => {
    const codex = codexHome(`[mcp_servers.other]\nurl = "https://example.test/mcp"\n\n[mcp_servers.agentsky]\nurl = "${BARE}"\nhttp_headers = { Authorization = "Bearer ast_old" }\n`);
    const [refreshed] = refreshMcpRegistrations({ token: "ast_new", apiBase: API }, [codex], fakeRunner());
    expect(refreshed?.outcome).toBe("registered");
    const text = readFileSync(join(codex.root, "config.toml"), "utf8");
    expect(text).toContain(`url = "${BARE}"`);
    expect(text).not.toContain("tools=short");
    expect(text).toContain("ast_new");
    expect(text).toContain("[mcp_servers.other]");
  });

  it("keeps the short list on a login once setup registered it", () => {
    const codex = codexHome(`[mcp_servers.agentsky]\nurl = "${SHORT}"\nhttp_headers = { Authorization = "Bearer ast_old" }\n`);
    refreshMcpRegistrations({ token: "ast_new", apiBase: API }, [codex], fakeRunner());
    expect(readFileSync(join(codex.root, "config.toml"), "utf8")).toContain(`url = "${SHORT}"`);
  });

  it("keeps a Claude Code registration's address on a login", () => {
    const home = mkdtempSync(join(tmpdir(), "sky-claude-"));
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { agentsky: { type: "http", url: BARE, headers: { Authorization: "Bearer ast_old" } } } }));
    const claude: McpClient = { id: "claude_code", name: "Claude Code", root: join(home, ".claude") };
    const runner = fakeRunner();
    refreshMcpRegistrations({ token: "ast_new", apiBase: API }, [claude], runner, {}, home);
    const add = runner.calls.at(-1)!;
    expect(add).toContain(BARE);
    expect(add.join(" ")).not.toContain("tools=short");
  });
});

// Which tool list the AgentSky MCP server answers a connection with, as the registered address says.
// `sky setup` registers the server in an engine outside the platform (Claude Code, Codex, Cursor, Grok, Hermes) at
// `<api>/mcp?tools=short`, which lists the short tool list. An address without the parameter is every tool, as every
// registration made before the short list existed has it: those keep every tool until setup runs again.

/** The query parameter of the MCP address that chooses the tool list. */
export const MCP_TOOL_LIST_PARAM = "tools";

/** The tool lists an MCP address can ask for. `every` is what an address without the parameter gets. */
export type McpToolList = "short" | "every";

/** The MCP address that asks for `list`: the address itself for `every`, so an old registration's address reads the same. */
export function mcpUrlWithToolList(mcpUrl: string, list: McpToolList): string {
  const url = new URL(mcpUrl);
  if (list === "short") url.searchParams.set(MCP_TOOL_LIST_PARAM, "short");
  else url.searchParams.delete(MCP_TOOL_LIST_PARAM);
  return url.toString();
}

/** The tool list an MCP address asks for, or null for a value no list has. No parameter is `every`. */
export function mcpToolListOf(mcpUrl: string | URL): McpToolList | null {
  const value = (typeof mcpUrl === "string" ? new URL(mcpUrl) : mcpUrl).searchParams.get(MCP_TOOL_LIST_PARAM);
  if (value === null) return "every";
  return value === "short" || value === "every" ? value : null;
}

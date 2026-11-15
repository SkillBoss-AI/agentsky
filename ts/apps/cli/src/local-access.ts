import { apiBase } from "./config.js";
import { detectMcpClients, hasMcpServer, refreshMcpRegistrations, type McpClient } from "./mcp-register.js";
import { TOKEN_ENV, writeShellEnv } from "./shell-env.js";

/** Bring what this machine's shells and agents hold in line with the token
 *  sky now has, and say what changed. After a login every existing AgentSky
 *  MCP registration gets the new token and new shells get it in
 *  `AGENTSKY_API_KEY`. After a logout (`token` undefined) the variable is
 *  unset for new shells, and the agents still holding the old token are
 *  named, since only a new login or revoking the key replaces it there. */
export function syncLocalAccess(token: string | undefined, clients: McpClient[] = detectMcpClients()): string[] {
  const lines: string[] = [];
  const shell = writeShellEnv(token);
  if (shell.outcome === "failed") lines.push(`  ${TOKEN_ENV} not updated for new shells: ${shell.detail}`);
  else lines.push(token ? `  new shells get ${TOKEN_ENV} for this login` : `  new shells no longer get ${TOKEN_ENV}`);
  if (token) {
    for (const registered of refreshMcpRegistrations({ token, apiBase: apiBase() }, clients)) {
      const name = clients.find((client) => client.id === registered.agent)?.name ?? registered.agent;
      lines.push(registered.outcome === "registered"
        ? `  agentsky MCP server for ${name} now uses this login`
        : `  agentsky MCP server for ${name} not updated: ${registered.detail ?? registered.outcome} — run \`sky setup skill\``);
    }
    return lines;
  }
  const holding = clients.filter((client) => hasMcpServer(client)).map((client) => client.name);
  if (holding.length) lines.push(`  the agentsky MCP server in ${holding.join(", ")} still uses the old token: \`sky auth login\` replaces it, or revoke the key in Developer → API keys`);
  return lines;
}

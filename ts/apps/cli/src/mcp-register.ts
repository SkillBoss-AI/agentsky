import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { isMap, parseDocument } from "yaml";
import { detectLocalAgents, type LocalAgentId } from "./local-agents.js";
import { SKILL_NAME } from "./skill.js";
import { mcpToolListOf, mcpUrlWithToolList, type McpToolList } from "@agent/spec/mcp-tool-list";

/** The name the AgentSky MCP server is registered under in each agent, the same as the skill's. */
export const MCP_SERVER_NAME = SKILL_NAME;

/** Every program the AgentSky MCP server is registered with: the local agents,
 *  plus Hermes, which takes the MCP server but not the skill. */
export type McpClientId = LocalAgentId | "hermes";

/** One program on this machine that can hold the AgentSky MCP server, and its
 *  configuration directory. Every {@link LocalAgent} is one. */
export type McpClient = { id: McpClientId; name: string; root: string };

/** Hermes, when its configuration directory (`HERMES_HOME`, else `~/.hermes`) exists. */
export function detectHermes(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): McpClient | null {
  const root = env.HERMES_HOME || join(home, ".hermes");
  return existsSync(root) ? { id: "hermes", name: "Hermes", root } : null;
}

/** Every program installed on this machine that can hold the AgentSky MCP server. */
export function detectMcpClients(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): McpClient[] {
  const hermes = detectHermes(env, home);
  return [...detectLocalAgents(env, home), ...(hermes ? [hermes] : [])];
}

/** How an agent's own command line is found and run; tests supply a fake one. */
export type CommandRunner = {
  has: (command: string) => boolean;
  run: (command: string, args: string[]) => { status: number | null; stderr: string; stdout?: string };
};

/** The real PATH and child processes. */
export function systemCommandRunner(): CommandRunner {
  return {
    has: (command) => spawnSync(command, ["--version"], { stdio: "ignore" }).status === 0,
    run: (command, args) => {
      const result = spawnSync(command, args, { encoding: "utf8" });
      return { status: result.status, stderr: result.stderr ?? "", stdout: result.stdout ?? "" };
    },
  };
}

/** The MCP endpoint that belongs to an API base such as `https://api.agentsky.dev/v1`, asking for `list`: `sky setup`
 *  registers the short tool list (`?tools=short`); `every` is the bare address every earlier registration has. */
export function mcpUrlFor(apiBase: string, list: McpToolList = "every"): string {
  return mcpUrlWithToolList(`${apiBase.replace(/\/$/, "")}/mcp`, list);
}

export type McpCommands = { command: string; remove: string[]; add: string[] };

/** The agent's own commands that drop and re-add the AgentSky MCP server, or
 *  null for an agent whose configuration file is written directly. Claude Code
 *  and Grok are registered through their command lines, with the token as a
 *  bearer header. */
export function mcpCommands(agent: McpClientId, opts: { token: string; mcpUrl: string }): McpCommands | null {
  if (agent === "claude_code") {
    return {
      command: "claude",
      remove: ["mcp", "remove", "--scope", "user", MCP_SERVER_NAME],
      add: ["mcp", "add", "--scope", "user", "--transport", "http", MCP_SERVER_NAME, opts.mcpUrl, "--header", `Authorization: Bearer ${opts.token}`],
    };
  }
  if (agent === "grok") {
    return {
      command: "grok",
      remove: ["mcp", "remove", MCP_SERVER_NAME],
      add: ["mcp", "add", "--scope", "user", "--transport", "http", "--header", `Authorization: Bearer ${opts.token}`, MCP_SERVER_NAME, opts.mcpUrl],
    };
  }
  return null;
}

export type McpRegistration = {
  agent: McpClientId;
  /** "registered" added the server or replaced an earlier one, "planned" is a
   *  dry run, "no_command" means the agent's command is not on PATH, and
   *  "unsupported" an agent with no way to register it. */
  outcome: "registered" | "planned" | "no_command" | "unsupported" | "failed";
  detail?: string;
};

type CursorMcpConfig = { mcpServers?: Record<string, unknown> };

type RegisterOptions = { token: string; mcpUrl: string; dryRun?: boolean };

function redact(text: string, token: string): string {
  return text.split(token).join(`${token.slice(0, 10)}…`);
}

/** Register the AgentSky MCP server with one program, replacing an earlier
 *  registration, so that it authenticates with `token` on its own: Claude Code
 *  through its command line, Codex, Cursor and Hermes by writing the server,
 *  with the token as its bearer header, into their configuration file and
 *  leaving every other entry and comment as it was. Codex gets the header in
 *  `config.toml` rather than an environment variable because its command
 *  line, IDE extension and desktop app all read that file, whatever
 *  environment launched them. A file that does not parse, or that would not
 *  parse back with its other servers intact, is left alone and reported. On a
 *  dry run nothing is written and the outcome names what would be, with the
 *  token shortened. No outcome carries the token. */
export function registerMcpServer(client: McpClient, opts: RegisterOptions, runner: CommandRunner = systemCommandRunner()): McpRegistration {
  if (client.id === "codex") return registerCodex(client, opts);
  if (client.id === "cursor") return registerCursor(client, opts);
  if (client.id === "hermes") return registerHermes(client, opts);
  const commands = mcpCommands(client.id, opts);
  if (!commands) return { agent: client.id, outcome: "unsupported" };
  if (!runner.has(commands.command)) return { agent: client.id, outcome: "no_command", detail: `${commands.command} is not on PATH` };
  if (opts.dryRun) return { agent: client.id, outcome: "planned", detail: redact(`run ${[commands.command, ...commands.add].join(" ")}`, opts.token) };
  runner.run(commands.command, commands.remove);
  const added = runner.run(commands.command, commands.add);
  if (added.status !== 0) return { agent: client.id, outcome: "failed", detail: redact(added.stderr.trim() || `exit ${added.status}`, opts.token) };
  return { agent: client.id, outcome: "registered" };
}

/** The configuration file each program keeps its MCP servers in. */
export function mcpConfigPath(client: McpClient, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  switch (client.id) {
    case "claude_code":
      return join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
    case "codex":
    case "grok":
      return join(client.root, "config.toml");
    case "cursor":
      return join(client.root, "mcp.json");
    case "hermes":
      return join(client.root, "config.yaml");
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The address the program's configuration registers the AgentSky MCP server at, or null when it names none or the
 *  file is unreadable. */
export function registeredMcpUrl(client: McpClient, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string | null {
  const raw = readText(mcpConfigPath(client, env, home));
  if (raw === null) return null;
  try {
    let entry: unknown;
    if (client.id === "codex" || client.id === "grok") entry = (parseToml(raw) as { mcp_servers?: Record<string, unknown> }).mcp_servers?.[MCP_SERVER_NAME];
    else if (client.id === "hermes") entry = (parseDocument(raw).toJS() as { mcp_servers?: Record<string, unknown> } | null)?.mcp_servers?.[MCP_SERVER_NAME];
    else entry = (JSON.parse(raw) as CursorMcpConfig).mcpServers?.[MCP_SERVER_NAME];
    const url = (entry as { url?: unknown } | undefined)?.url;
    return typeof url === "string" ? url : null;
  } catch {
    return null;
  }
}

/** The tool list an existing registration asks for: the short list only when its address says so, so a registration
 *  made before the short list existed keeps every tool until setup runs again. */
export function registeredToolList(client: McpClient, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): McpToolList {
  const url = registeredMcpUrl(client, env, home);
  if (url === null) return "every";
  try {
    return mcpToolListOf(url) === "short" ? "short" : "every";
  } catch {
    return "every";
  }
}

/** Whether the program's configuration already names the AgentSky MCP server,
 *  whoever put it there. An unreadable file counts as no. */
export function hasMcpServer(client: McpClient, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): boolean {
  const raw = readText(mcpConfigPath(client, env, home));
  if (raw === null) return false;
  try {
    if (client.id === "codex" || client.id === "grok") return Boolean((parseToml(raw) as { mcp_servers?: Record<string, unknown> }).mcp_servers?.[MCP_SERVER_NAME]);
    if (client.id === "hermes") return parseDocument(raw).hasIn(["mcp_servers", MCP_SERVER_NAME]);
    return Boolean((JSON.parse(raw) as CursorMcpConfig).mcpServers?.[MCP_SERVER_NAME]);
  } catch {
    return false;
  }
}

function planned(client: McpClient, path: string, entry: string, opts: RegisterOptions): McpRegistration {
  return { agent: client.id, outcome: "planned", detail: `write to ${path}: ${redact(entry, opts.token)}` };
}

function written(client: McpClient, path: string, text: string): McpRegistration {
  try {
    writeFileSync(path, text, { encoding: "utf8", mode: 0o600 });
  } catch (err) {
    return { agent: client.id, outcome: "failed", detail: String(err) };
  }
  return { agent: client.id, outcome: "registered" };
}

function tomlTableKey(name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `(?:${escaped}|"${escaped}"|'${escaped}')`;
}

/** The TOML text without the `[mcp_servers.<name>]` table or any of its sub-tables. */
export function withoutTomlServer(text: string, name: string): string {
  const ours = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*${tomlTableKey(name)}\\s*(?:\\.[^\\]]*)?\\]\\s*(?:#.*)?$`);
  let skipping = false;
  const kept: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) skipping = ours.test(line);
    if (!skipping) kept.push(line);
  }
  return kept.join("\n").replace(/\n+$/, "");
}

function registerCodex(client: McpClient, opts: RegisterOptions): McpRegistration {
  const path = mcpConfigPath(client);
  const block = [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `url = ${JSON.stringify(opts.mcpUrl)}`,
    `http_headers = { Authorization = ${JSON.stringify(`Bearer ${opts.token}`)} }`,
  ].join("\n");
  if (opts.dryRun) return planned(client, path, block, opts);
  const raw = readText(path) ?? "";
  let before: { mcp_servers?: Record<string, unknown> };
  try {
    before = parseToml(raw) as typeof before;
  } catch (err) {
    return { agent: client.id, outcome: "failed", detail: `${path} is not valid TOML, left as it was (${String(err).split("\n")[0]})` };
  }
  const rest = withoutTomlServer(raw, MCP_SERVER_NAME);
  const text = `${rest ? `${rest}\n\n` : ""}${block}\n`;
  try {
    const after = parseToml(text) as { mcp_servers?: Record<string, { url?: unknown }> };
    const others = Object.keys(before.mcp_servers ?? {}).filter((name) => name !== MCP_SERVER_NAME);
    if (after.mcp_servers?.[MCP_SERVER_NAME]?.url !== opts.mcpUrl || others.some((name) => !after.mcp_servers?.[name])) throw new Error("the edited file lost an entry");
  } catch (err) {
    return { agent: client.id, outcome: "failed", detail: `could not edit ${path} safely, left as it was (${String(err).split("\n")[0]})` };
  }
  return written(client, path, text);
}

function registerCursor(client: McpClient, opts: RegisterOptions): McpRegistration {
  const path = mcpConfigPath(client);
  const entry = { url: opts.mcpUrl, headers: { Authorization: `Bearer ${opts.token}` } };
  if (opts.dryRun) return planned(client, path, JSON.stringify({ [MCP_SERVER_NAME]: entry }, null, 2), opts);
  let existing: CursorMcpConfig = {};
  try {
    const parsed = JSON.parse(readText(path) ?? "") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as CursorMcpConfig;
  } catch {
    existing = {};
  }
  const updated = { ...existing, mcpServers: { ...(existing.mcpServers ?? {}), [MCP_SERVER_NAME]: entry } };
  return written(client, path, `${JSON.stringify(updated, null, 2)}\n`);
}

function registerHermes(client: McpClient, opts: RegisterOptions): McpRegistration {
  const path = mcpConfigPath(client);
  const entry = { url: opts.mcpUrl, headers: { Authorization: `Bearer ${opts.token}` } };
  if (opts.dryRun) return planned(client, path, `mcp_servers.${MCP_SERVER_NAME}: ${JSON.stringify(entry)}`, opts);
  const doc = parseDocument(readText(path) ?? "");
  if (doc.errors.length) return { agent: client.id, outcome: "failed", detail: `${path} is not valid YAML, left as it was (${doc.errors[0]!.message.split("\n")[0]})` };
  if (doc.contents !== null && !isMap(doc.contents)) {
    return { agent: client.id, outcome: "failed", detail: `${path} is not a YAML mapping, left as it was` };
  }
  doc.setIn(["mcp_servers", MCP_SERVER_NAME], doc.createNode(entry));
  return written(client, path, doc.toString());
}

/** After a login, give every program on this machine that already names the
 *  AgentSky MCP server the new token, so none is left holding the old one. Each
 *  keeps the tool list its address asked for: a login is not setup, so a
 *  registration with every tool keeps every tool. */
export function refreshMcpRegistrations(opts: { token: string; apiBase: string }, clients: McpClient[] = detectMcpClients(), runner: CommandRunner = systemCommandRunner(), env: NodeJS.ProcessEnv = process.env, home: string = homedir()): McpRegistration[] {
  return clients
    .filter((client) => hasMcpServer(client, env, home))
    .map((client) => registerMcpServer(client, { token: opts.token, mcpUrl: mcpUrlFor(opts.apiBase, registeredToolList(client, env, home)) }, runner));
}

// sky plugins import — another agent platform's plugin or MCP config as AgentSky plugins. A Claude Code plugin folder,
// a Codex plugin package, a Codex config.toml, a generic / Cursor mcp.json, an ACP client's mcpServers list, an xAI
// remote-MCP tool config, or a folder `sky plugins export` wrote: skills map 1:1 to skill plugins, remote MCP servers
// 1:1 to custom MCP server plugins. A local (stdio) server runs code on the machine and is never imported.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";

/** Where a plan came from. */
export type ImportFormat = "claude-code" | "codex" | "codex-config" | "mcp" | "agentsky";

/** One remote MCP server to add: its key is read from `tokenEnv` when the config names one. */
export type ImportServer = { name: string; url: string; tokenEnv?: string; enabledTools?: string[] };

/** What importing a path would add, and what it leaves out and why. `core` names an AgentSky core plugin the
 *  workspace already has, which is never added again. */
export type ImportPlan = {
  name: string;
  format: ImportFormat;
  skills: { name: string; dir: string }[];
  servers: ImportServer[];
  skipped: { part: string; reason: string }[];
  core?: string;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf-8")); } catch { return null; }
}

/** The variable a header value reads the key from: `Bearer ${VAR}`, `Bearer ${env:VAR}` or `$VAR`. */
export function headerEnv(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/.exec(value)?.slice(1).find(Boolean);
}

function remote(name: string, url: unknown, skipped: ImportPlan["skipped"], extra: Omit<ImportServer, "name" | "url"> = {}): ImportServer | null {
  if (typeof url !== "string" || !/^https:\/\//.test(url)) {
    skipped.push({ part: name, reason: typeof url === "string" ? "only https servers are imported" : "a local MCP server runs code on the machine and is not imported" });
    return null;
  }
  return { name, url, ...extra };
}

/**
 * The remote servers of any `mcpServers` shape: a map (Claude Code `.mcp.json`, Codex `mcp.json`, Cursor, Gemini's
 * `httpUrl`), an ACP `session/new` array (`{name, url, headers: [{name, value}]}`), or xAI's `{tools: [{type: "mcp",
 * server_url, server_label, authorization}]}`.
 */
export function mcpJsonServers(value: unknown): { servers: ImportServer[]; skipped: ImportPlan["skipped"] } {
  const servers: ImportServer[] = [];
  const skipped: ImportPlan["skipped"] = [];
  const add = (server: ImportServer | null) => { if (server) servers.push(server); };
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (!isObject(entry)) continue;
      const auth = Array.isArray(entry.headers) ? (entry.headers as Json[]).find((header) => String(header?.name).toLowerCase() === "authorization") : undefined;
      add(remote(String(entry.name ?? "server"), entry.url, skipped, auth ? { tokenEnv: headerEnv(auth.value) } : {}));
    }
    return { servers, skipped };
  }
  if (isObject(value) && Array.isArray(value.tools)) {
    for (const tool of value.tools as Json[]) {
      if (tool?.type !== "mcp") continue;
      const allowed = Array.isArray(tool.allowed_tools) ? (tool.allowed_tools as unknown[]).map(String) : undefined;
      add(remote(String(tool.server_label ?? "server"), tool.server_url, skipped, { ...(headerEnv(tool.authorization) ? { tokenEnv: headerEnv(tool.authorization) } : {}), ...(allowed ? { enabledTools: allowed } : {}) }));
    }
    return { servers, skipped };
  }
  const map = isObject(value) && isObject(value.mcpServers) ? value.mcpServers : isObject(value) ? value : {};
  for (const [name, config] of Object.entries(map)) {
    if (!isObject(config)) continue;
    const headers = isObject(config.headers) ? config.headers : {};
    const auth = Object.entries(headers).find(([header]) => header.toLowerCase() === "authorization")?.[1];
    const include = Array.isArray(config.includeTools) ? (config.includeTools as unknown[]).map(String) : undefined;
    add(remote(name, config.url ?? config.httpUrl ?? config.serverUrl, skipped, { ...(headerEnv(auth) ? { tokenEnv: headerEnv(auth) } : {}), ...(include ? { enabledTools: include } : {}) }));
  }
  return { servers, skipped };
}

/** The remote servers of a Codex `config.toml`'s `[mcp_servers.<name>]` tables: `url`, `bearer_token_env_var` and
 *  `enabled_tools`; a `command` server is local and left out. */
export function codexConfigServers(toml: string): { servers: ImportServer[]; skipped: ImportPlan["skipped"] } {
  const parsed = parseToml(toml) as Json;
  const servers: ImportServer[] = [];
  const skipped: ImportPlan["skipped"] = [];
  const tables = isObject(parsed.mcp_servers) ? parsed.mcp_servers : {};
  for (const [name, config] of Object.entries(tables)) {
    if (!isObject(config)) continue;
    if (config.enabled === false) { skipped.push({ part: name, reason: "switched off in config.toml" }); continue; }
    const enabled = Array.isArray(config.enabled_tools) ? (config.enabled_tools as unknown[]).map(String) : undefined;
    const server = remote(name, config.url, skipped, {
      ...(typeof config.bearer_token_env_var === "string" ? { tokenEnv: config.bearer_token_env_var } : {}),
      ...(enabled ? { enabledTools: enabled } : {}),
    });
    if (server) servers.push(server);
  }
  return { servers, skipped };
}

function skillDirs(root: string): { name: string; dir: string }[] {
  const dir = join(root, "skills");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md")))
    .map((entry) => ({ name: entry.name, dir: join(dir, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What importing `path` would add. Throws when the path is none of the shapes this reads. */
export function planImport(path: string): ImportPlan {
  const target = resolve(path);
  if (!existsSync(target)) throw new Error(`Nothing at ${path}`);
  if (statSync(target).isFile()) {
    const name = basename(target).replace(/\.(json|toml)$/, "");
    if (target.endsWith(".toml")) return { name, format: "codex-config", skills: [], ...codexConfigServers(readFileSync(target, "utf-8")) };
    const value = readJson(target);
    if (value === null) throw new Error(`${path} is not JSON or TOML`);
    return { name, format: "mcp", skills: [], ...mcpJsonServers(value) };
  }
  const at = (file: string) => join(target, file);
  const portable = readJson(at("agentsky-plugin.json"));
  const skipped: ImportPlan["skipped"] = [];
  const servers: ImportServer[] = [];
  let format: ImportFormat;
  let manifest: unknown;
  if (isObject(portable) && typeof portable.id === "string" && /^plugin:/.test(portable.id)) {
    return { name: String(portable.name ?? portable.id), format: "agentsky", skills: [], servers: [], skipped: [], core: portable.id };
  }
  if (existsSync(at(".claude-plugin/plugin.json"))) { format = "claude-code"; manifest = readJson(at(".claude-plugin/plugin.json")); }
  else if (existsSync(at("plugin.json")) || existsSync(at(".codex-plugin/plugin.json"))) { format = "codex"; manifest = readJson(at("plugin.json")) ?? readJson(at(".codex-plugin/plugin.json")); }
  else if (existsSync(at("mcp.json")) || existsSync(at(".mcp.json")) || existsSync(at("skills"))) { format = "mcp"; manifest = null; }
  else throw new Error(`${path} is not a Claude Code plugin, a Codex plugin, an MCP config or a folder of skills`);
  for (const file of [".mcp.json", "mcp.json"]) {
    if (!existsSync(at(file))) continue;
    const read = mcpJsonServers(readJson(at(file)));
    for (const server of read.servers) if (!servers.some((known) => known.url === server.url)) servers.push(server);
    skipped.push(...read.skipped.map((entry) => ({ ...entry, part: `${file} ${entry.part}` })));
  }
  if (isObject(manifest) && isObject(manifest.mcpServers)) {
    const read = mcpJsonServers({ mcpServers: manifest.mcpServers });
    for (const server of read.servers) if (!servers.some((known) => known.url === server.url)) servers.push(server);
    skipped.push(...read.skipped);
  }
  for (const part of ["commands", "agents", "hooks"]) if (existsSync(at(part))) skipped.push({ part, reason: part === "hooks" ? "hooks run code and are not imported" : `${part} import with the plugin from GitHub (sky plugins add --source github:…)` });
  const name = isObject(manifest) && typeof manifest.name === "string" ? manifest.name : basename(target);
  return { name, format, skills: skillDirs(target), servers, skipped };
}

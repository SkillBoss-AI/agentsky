"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PROMPT_CAP = 100_000;
const TRUNCATED = "\n\n[truncated: local instructions exceeded the 100k prompt cap]";

function homes(env = process.env, home = os.homedir()) {
  return {
    claude_code: env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
    codex: env.CODEX_HOME || path.join(home, ".codex"),
    hermes: path.join(home, ".hermes"),
    openclaw: path.join(home, ".openclaw"),
  };
}

const INSTRUCTIONS = {
  claude_code: { file: "CLAUDE.md", label: "Global CLAUDE.md" },
  codex: { file: "AGENTS.md", label: "Global AGENTS.md" },
};

/** The engines whose configuration directory exists on this Mac. Only existence is checked; nothing is read. */
function detectLocalAgents(options = {}) {
  return Object.entries(homes(options.env, options.home))
    .filter(([, dir]) => {
      try {
        return fs.statSync(dir).isDirectory();
      } catch {
        return false;
      }
    })
    .map(([engine]) => engine);
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function sharedInstructions(home) {
  const rules = path.join(home, ".agents", "rules");
  let ruleFiles = [];
  try {
    ruleFiles = fs.readdirSync(rules).filter((name) => name.endsWith(".md")).sort().map((name) => [`~/.agents/rules/${name}`, path.join(rules, name)]);
  } catch {
    ruleFiles = [];
  }
  return [["~/AGENTS.md", path.join(home, "AGENTS.md")], ["~/MEMORY.md", path.join(home, "MEMORY.md")], ...ruleFiles]
    .map(([label, file]) => [label, readText(file)])
    .filter(([, content]) => content);
}

/** The global instructions of a local engine, then the instruction files every engine on this Mac shares (`~/AGENTS.md`, `~/MEMORY.md`, `~/.agents/rules/*.md`), as an agent prompt; empty when there are none. */
function localInstructions(engine, options = {}) {
  const source = INSTRUCTIONS[engine];
  const dir = homes(options.env, options.home)[engine];
  if (!source || !dir) return "";
  const own = readText(path.join(dir, source.file));
  const sections = [...(own ? [[source.label, own]] : []), ...sharedInstructions(options.home ?? os.homedir())];
  if (!sections.length) return "";
  const prompt = sections.map(([label, content]) => `# ── ${label} ──\n\n${content}`).join("\n\n");
  return prompt.length <= PROMPT_CAP ? prompt : prompt.slice(0, PROMPT_CAP - TRUNCATED.length) + TRUNCATED;
}

const MAX_MCP_SERVERS = 20;
const PLATFORM_HOSTS = /(^|\.)(agentsky\.dev|asteroidbelt\.ai)$/i;

function cloudReachable(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (host === "localhost" || host.endsWith(".internal") || host.endsWith(".local") || !host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  if (PLATFORM_HOSTS.test(host)) return null;
  return url.toString();
}

function codexServers(file) {
  const servers = {};
  let current = null;
  for (const line of readText(file).split("\n")) {
    const table = /^\s*\[mcp_servers\.("?)([^\]".]+)\1\]\s*$/.exec(line);
    if (table) { current = table[2]; servers[current] = servers[current] ?? {}; continue; }
    if (/^\s*\[/.test(line)) { current = null; continue; }
    const url = current && /^\s*url\s*=\s*"([^"]+)"\s*$/.exec(line);
    if (url) servers[current].url = url[1];
  }
  return servers;
}

/**
 * The remote tool servers a local engine is configured with that a cloud
 * agent can reach too: public https addresses without credentials or a query
 * in them, never AgentSky's own. A server's key stays on this Mac; it is
 * saved to a vault from Settings, where the platform sends it to that address.
 */
function localMcpServers(engine, options = {}) {
  const home = options.home ?? os.homedir();
  const dir = homes(options.env, home)[engine];
  let configured = {};
  if (engine === "claude_code") {
    try {
      configured = JSON.parse(fs.readFileSync(path.join(options.env?.CLAUDE_CONFIG_DIR ? path.dirname(options.env.CLAUDE_CONFIG_DIR) : home, ".claude.json"), "utf8")).mcpServers ?? {};
    } catch {
      configured = {};
    }
  } else if (engine === "codex" && dir) {
    configured = codexServers(path.join(dir, "config.toml"));
  }
  const servers = [];
  for (const [name, def] of Object.entries(configured)) {
    const url = def && typeof def === "object" && typeof def.url === "string" ? cloudReachable(def.url) : null;
    if (!url || servers.some((server) => server.url === url || server.name === name)) continue;
    servers.push({ type: "url", name: String(name).slice(0, 255), url });
    if (servers.length === MAX_MCP_SERVERS) break;
  }
  return servers;
}

module.exports = { detectLocalAgents, localInstructions, localMcpServers, PROMPT_CAP };

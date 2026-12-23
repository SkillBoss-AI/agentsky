import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { configPath } from "./config.js";
import { detectLocalAgents, type LocalAgent, type LocalAgentId } from "./local-agents.js";
import { hasMcpServer, systemCommandRunner, type CommandRunner } from "./mcp-register.js";
import { exportMarketplace, writeExportFiles, type MarketplaceExport } from "./plugins.js";

/** The agents whose own command line installs plugins from a marketplace folder, and how each one does it. */
export type PluginEngine = {
  agent: LocalAgentId;
  command: string;
  /** The export format the workspace's marketplace is written in for it. */
  format: "codex" | "claude" | "grok";
  /** Adds a marketplace folder; a folder already added is not an error. */
  addMarketplace: (dir: string) => string[];
  /** Installs one plugin of a marketplace, or refreshes it when it is already installed. */
  install: (plugin: string, market: string) => string[];
  /** Refreshes an installed plugin; null when installing again already does. */
  update: ((plugin: string) => string[]) | null;
  /** Words in a failed command's output that mean it was already done. */
  already: RegExp;
};

export const PLUGIN_ENGINES: Record<"claude_code" | "codex" | "grok", PluginEngine> = {
  claude_code: {
    agent: "claude_code",
    command: "claude",
    format: "claude",
    addMarketplace: (dir) => ["plugin", "marketplace", "add", dir],
    install: (plugin, market) => ["plugin", "install", `${plugin}@${market}`],
    update: null,
    already: /already/i,
  },
  codex: {
    agent: "codex",
    command: "codex",
    format: "codex",
    addMarketplace: (dir) => ["plugin", "marketplace", "add", dir],
    install: (plugin, market) => ["plugin", "add", `${plugin}@${market}`],
    update: null,
    already: /already/i,
  },
  grok: {
    agent: "grok",
    command: "grok",
    format: "grok",
    addMarketplace: (dir) => ["plugin", "marketplace", "add", dir],
    install: (plugin) => ["plugin", "install", plugin, "--trust"],
    update: (plugin) => ["plugin", "update", plugin],
    already: /already (?:configured|installed)/i,
  },
};

/** The folder of AgentSky's Mac plugins (Meetings, WeChat, WhatsApp, Computer use, Apps) shipped in this package, when present. */
export function macPluginsDir(): string | null {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "agent-plugins");
  return existsSync(join(dir, ".claude-plugin", "marketplace.json")) ? dir : null;
}

/** The Mac plugins' ids, read from their marketplace. */
const MAC_PLUGINS = ["meetings", "wechat", "whatsapp", "computer-use", "apps"] as const;

export type PluginInstall = {
  agent: LocalAgentId;
  /** "installed" ran the engine's commands, "planned" is a dry run, "no_command" the engine is not on PATH. */
  outcome: "installed" | "planned" | "no_command" | "failed";
  marketplace?: string;
  plugins: { name: string; outcome: "installed" | "updated" | "planned" | "skipped" | "failed"; detail?: string }[];
  detail?: string;
};

export type PluginInstallOptions = {
  agents?: LocalAgent[];
  dryRun?: boolean;
  /** Where the workspace's marketplaces are written; one folder per format, named after the marketplace. */
  root?: string;
  runner?: CommandRunner;
  read?: (format: PluginEngine["format"]) => Promise<MarketplaceExport>;
  macDir?: string | null;
  /** Whether an agent already has the agentsky MCP server; its configuration file by default. */
  registered?: (agent: LocalAgent) => boolean;
};

/** Where `sky` keeps the workspace's marketplace folders for the local agents. */
export function pluginsRoot(): string {
  return join(dirname(configPath()), "plugins");
}

function runOne(runner: CommandRunner, engine: PluginEngine, args: string[]): { ok: boolean; already: boolean; detail: string } {
  const result = runner.run(engine.command, args);
  const detail = result.stderr.trim();
  return { ok: result.status === 0, already: engine.already.test(`${result.stdout ?? ""}\n${detail}`), detail };
}

/**
 * Install every plugin of the workspace, and AgentSky's Mac plugins, into each local agent that installs plugins from a
 * marketplace (Claude Code, Codex, Grok): read the workspace's marketplace in that agent's format
 * (`GET /plugins/marketplace.json?format=`), write it under {@link pluginsRoot} in a folder named after the
 * marketplace (Grok names a folder's marketplace after the folder), add it and the Mac plugins' folder, and install each
 * plugin with the agent's own command line. Running it again refreshes what is installed. The AgentSky plugin is left
 * out where `sky setup` already registered the agentsky MCP server, so its tools are not listed twice.
 */
export async function installPlugins(opts: PluginInstallOptions = {}): Promise<PluginInstall[]> {
  const runner = opts.runner ?? systemCommandRunner();
  const read = opts.read ?? ((format) => exportMarketplace(format));
  const root = opts.root ?? pluginsRoot();
  const macDir = opts.macDir === undefined ? macPluginsDir() : opts.macDir;
  const agents = (opts.agents ?? detectLocalAgents()).filter((agent): agent is LocalAgent & { id: keyof typeof PLUGIN_ENGINES } => agent.id in PLUGIN_ENGINES);
  const markets = new Map<string, Promise<{ market: MarketplaceExport; dir: string }>>();
  const results: PluginInstall[] = [];
  for (const agent of agents) {
    const engine = PLUGIN_ENGINES[agent.id];
    if (!runner.has(engine.command)) {
      results.push({ agent: agent.id, outcome: "no_command", plugins: [], detail: `${engine.command} is not on PATH` });
      continue;
    }
    let written: { market: MarketplaceExport; dir: string };
    try {
      if (!markets.has(engine.format)) {
        markets.set(engine.format, read(engine.format).then((market) => {
          const dir = join(root, engine.format, market.name);
          if (!opts.dryRun) {
            rmSync(dir, { recursive: true, force: true });
            writeExportFiles(dir, market.files);
          }
          return { market, dir };
        }));
      }
      written = await markets.get(engine.format)!;
    } catch (error) {
      results.push({ agent: agent.id, outcome: "failed", plugins: [], detail: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const registered = engine.format !== "codex" && (opts.registered ?? hasMcpServer)(agent);
    const sources = [
      { dir: written.dir, market: written.market.name, plugins: written.market.plugins.map((plugin) => plugin.name).filter((name) => !(registered && name === "agentsky")) },
      ...(macDir ? [{ dir: macDir, market: "agentsky", plugins: [...MAC_PLUGINS] }] : []),
    ];
    const install: PluginInstall = { agent: agent.id, outcome: opts.dryRun ? "planned" : "installed", marketplace: written.market.name, plugins: [] };
    if (registered) install.plugins.push({ name: "agentsky", outcome: "skipped", detail: "the agentsky MCP server is already registered" });
    for (const source of sources) {
      if (opts.dryRun) {
        install.plugins.push(...source.plugins.map((name) => ({ name, outcome: "planned" as const, detail: `${engine.command} ${engine.install(name, source.market).join(" ")}` })));
        continue;
      }
      const added = runOne(runner, engine, engine.addMarketplace(source.dir));
      if (!added.ok && !added.already) {
        install.outcome = "failed";
        install.plugins.push(...source.plugins.map((name) => ({ name, outcome: "failed" as const, detail: added.detail || "the marketplace could not be added" })));
        continue;
      }
      for (const name of source.plugins) {
        const done = runOne(runner, engine, engine.install(name, source.market));
        if (done.ok && !done.already) {
          install.plugins.push({ name, outcome: "installed" });
        } else if (done.already && engine.update) {
          const updated = runOne(runner, engine, engine.update(name));
          install.plugins.push(updated.ok ? { name, outcome: "updated" } : { name, outcome: "failed", detail: updated.detail });
        } else if (done.ok || done.already) {
          install.plugins.push({ name, outcome: "updated" });
        } else {
          install.plugins.push({ name, outcome: "failed", detail: done.detail });
        }
      }
      if (install.plugins.some((plugin) => plugin.outcome === "failed")) install.outcome = "failed";
    }
    results.push(install);
  }
  return results;
}

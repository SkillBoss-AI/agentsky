// Portable plugins: the part of an AgentSky plugin's manifest another agent platform needs to use it — its MCP tools,
// each tool's permission default, its tier and what it requires — and the targets it exports to. Every target reaches
// the plugin through AgentSky's remote MCP endpoint scoped to that plugin (`/mcp?plugin=<id>`) with the person's API
// key, so the plugin's permissions and metering apply wherever it runs. Only the contract is open; the
// implementation behind each tool is closed.
//
// A plugin is defined once, in the pre-installed catalog (`preinstalled-plugins.ts`): its id, name, description, tier,
// how it ships and what it requires are read from there. This module adds only what a target needs on top, its MCP
// tools and the instructions shipped with them. Its one import is that catalog, which the Mac's sync inlines beside it.
import { preinstalledManifest, type PreinstalledManifest, type PreinstalledShipping } from "./preinstalled-plugins";

/** The agent platforms a plugin exports to. `claude-code` is a Claude Code plugin folder, `codex` a Codex portable
 *  plugin package with a config.toml snippet, `grok` the Claude Code folder Grok installs plus an xAI remote-MCP tool
 *  config, `mcp` the generic MCP client configs (Cursor, ACP agents such as Zed's, any streamable-HTTP client). */
export const PORTABLE_TARGETS = ["claude-code", "codex", "grok", "mcp"] as const;
export type PortableTarget = (typeof PORTABLE_TARGETS)[number];

/** Older spellings a target is still asked for by. */
export const PORTABLE_TARGET_ALIASES: Readonly<Record<string, PortableTarget>> = { claude: "claude-code", "claude_code": "claude-code", acp: "mcp", cursor: "mcp" };

/** The target a raw `target`/`format` value names, or null. */
export function portableTarget(raw: string | null | undefined): PortableTarget | null {
  const value = (raw ?? "").trim().toLowerCase();
  if ((PORTABLE_TARGETS as readonly string[]).includes(value)) return value as PortableTarget;
  return PORTABLE_TARGET_ALIASES[value] ?? null;
}

/** What a tool does by default before anyone changes it: run without asking, ask the person first, or never run. */
export type ToolPermission = "allow" | "ask" | "deny";
export const TOOL_PERMISSIONS: readonly ToolPermission[] = ["allow", "ask", "deny"];

/** One MCP tool a plugin owns on AgentSky's MCP server, with the permission a target's own client starts it at. It is
 *  never looser than the tool's permission on the operation table, which AgentSky's endpoint applies whatever the
 *  client does (a test holds every tool here to that). */
export type PortableTool = { name: string; permission: ToolPermission };

/** The portable part of one plugin's manifest. `instructions` is the skill body every target ships with it. */
export type PortablePluginManifest = {
  id: string;
  name: string;
  description: string;
  /** The catalog's tier: how much authority the plugin needs (read, write, device, trust). */
  tier: PreinstalledManifest["tier"];
  /** How it ships, from the catalog (core, preinstalled, optional). */
  ships: PreinstalledShipping;
  requires: readonly string[];
  tools: readonly PortableTool[];
  instructions: string;
};

const allow = (name: string): PortableTool => ({ name, permission: "allow" });
const ask = (name: string): PortableTool => ({ name, permission: "ask" });

/** What a target needs beyond the catalog's manifest: the plugin's MCP tools and the instructions shipped with them. */
type PortablePart = Pick<PortablePluginManifest, "id" | "tools" | "instructions">;

const PORTABLE_PARTS: readonly PortablePart[] = [
  {
    id: "plugin:files",
    tools: [
      allow("list_files"), allow("export_files"), ask("import_files"), ask("create_file_link"),
      allow("list_task_files"), allow("read_task_file"), ask("write_task_file"),
      allow("read_shared_library_file"), ask("save_shared_library_file"), allow("read_library_file_links"),
      ask("share_library_file"), ask("publish_library_file"), ask("revoke_library_file_links"),
    ],
    instructions: "Use the files tools for anything in the person's AgentSky workspace files or a chat's folder. List before you read, read before you write, and never overwrite a file the person did not ask you to change. Links and shares reach people outside the chat: ask first.",
  },
  {
    id: "plugin:artifacts",
    tools: [
      allow("list_artifacts"), allow("read_artifact_file"), ask("save_artifact_file"), ask("update_artifact"), ask("copy_artifact"),
      ask("publish_artifact"), ask("share_artifact"), allow("export_artifact_bundle"),
      allow("list_artifact_comments"), ask("add_artifact_comment"), ask("set_artifact_thread_resolution"), ask("convert_artifact"),
    ],
    instructions: "Use the artifacts tools to make and change the person's AgentSky artifacts. Read an artifact's files before you change them. Publishing and sharing make it visible to others: ask first. Artifacts are stored in the workspace's files, so they need the Files plugin.",
  },
  {
    id: "plugin:browser-use",
    tools: [
      allow("list_browser"), ask("share_browser"), ask("stop_sharing_browser"), ask("remove_browser_site"),
      allow("mac_browser_downloads"), allow("mac_browser_download_status"), ask("mac_browser_download"), ask("mac_browser_cancel_download"),
    ],
    instructions: "Use the browser tools to work with the browser logins the person keeps in AgentSky. A shared login acts as the person on that site: ask before you share one, and stop sharing it when the work is done.",
  },
];

/** The core plugins every target can use: each one's catalog manifest with its portable part. */
export const PORTABLE_PLUGINS: readonly PortablePluginManifest[] = PORTABLE_PARTS.map((part) => {
  const manifest = preinstalledManifest(part.id);
  if (!manifest) throw new Error(`${part.id} is portable but not in the pre-installed catalog`);
  return { id: manifest.id, name: manifest.name, description: manifest.description, tier: manifest.tier, ships: manifest.ships, requires: manifest.requires ?? [], tools: part.tools, instructions: part.instructions };
});

/** The portable manifest of a plugin id, or null for one no target can use on its own. */
export function portablePlugin(id: string): PortablePluginManifest | null {
  return PORTABLE_PLUGINS.find((plugin) => plugin.id === id) ?? null;
}

/** The path, under the API base, of AgentSky's MCP endpoint scoped to one plugin's tools. */
export function pluginMcpPath(id: string): string {
  return `/mcp?plugin=${encodeURIComponent(id)}`;
}

/** The tools a plugin's scoped endpoint lists: every tool not denied. */
export function servedTools(plugin: PortablePluginManifest): string[] {
  return plugin.tools.filter((tool) => tool.permission !== "deny").map((tool) => tool.name);
}

/** The environment variable every target reads the person's AgentSky API key from. */
export const AGENTSKY_API_KEY_ENV = "AGENTSKY_API_KEY";

/**
 * The agent and chat layers of "off" for plugins. A workspace adds a plugin; an agent (`AgentSpec.pluginsOff`) or one
 * chat (session `metadata.pluginsOff`) can switch it off again, and one chat can switch back on, for itself only, a
 * plugin its agent has off (session `metadata.pluginsOn`). Both hold plugin ids (`app:gmail`, `tool:exa.web`,
 * `chat:slack`, `bundle:review-kit`, `skill:<id>`, `mcp:<sha8>`). A tool is off when its own capability id
 * (`tool:exa.search`), its group's id (`tool:exa.web`) or its group's card's id (`tool:web-search`) is listed.
 *
 * Every place a plugin runs reads the same two lists through these functions: the capability route and the gateway
 * (tools), the connected-app gate (apps), provisioning (skills and MCP servers) and channel intake (chat apps).
 */
import { createHash } from "node:crypto";
import { CAPABILITY_GROUP_DEFS, TOOL_CARD_DEFS, TOOL_GROUP_HOSTS, toolCardOfGroup } from "./index";
import { PREINSTALLED_PLUGINS } from "./preinstalled-plugins";

/** The id of a custom MCP server: `mcp:` and the first 8 hex of its address's sha256. */
export function mcpPluginId(url: string): string {
  return `mcp:${createHash("sha256").update(url).digest("hex").slice(0, 8)}`;
}

/** The session metadata key that names, for each MCP server a plugin bundle brought, that bundle. */
export const BUNDLE_MCP_SERVERS_KEY = "bundleMcpServers";

/** Which bundle brought each of a session's MCP servers, by server name. */
export function bundleMcpServersOf(metadata: unknown): Record<string, string> {
  const map = (metadata as Record<string, unknown> | null)?.[BUNDLE_MCP_SERVERS_KEY];
  if (!map || typeof map !== "object" || Array.isArray(map)) return {};
  return Object.fromEntries(Object.entries(map).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** The MCP servers a session still gets: those whose address or bringing bundle is not switched off. */
export function mcpServersNotOff<T extends { name: string; url: string }>(servers: readonly T[], off: readonly string[], bundles: Record<string, string>): T[] {
  if (off.length === 0) return [...servers];
  if (off.includes("mcp:*")) return [];
  return servers.filter((server) => !off.includes(mcpPluginId(server.url)) && !(bundles[server.name] && off.includes(`bundle:${bundles[server.name]}`)));
}

/** One plugin a session does not have because it is switched off, and the id a person turns it back on by. */
export type OffPluginEntry = { id: string; name: string };

/** The MCP servers a session does not get because they are switched off: each server's own id, or its bringing bundle's. */
export function mcpServersOff<T extends { name: string; url: string }>(servers: readonly T[], off: readonly string[], bundles: Record<string, string>): OffPluginEntry[] {
  if (off.length === 0) return [];
  return servers.flatMap((server): OffPluginEntry[] => {
    const id = mcpPluginId(server.url);
    const bundle = bundles[server.name];
    if (off.includes("mcp:*") || off.includes(id)) return [{ id, name: server.name }];
    return bundle && off.includes(`bundle:${bundle}`) ? [{ id: `bundle:${bundle}`, name: bundle }] : [];
  });
}

/** The instruction that tells an agent what it does not have and how to ask for it, or null when nothing is off. */
export function offPluginsInstruction(entries: readonly OffPluginEntry[]): { name: string; content: string } | null {
  const seen = new Set<string>();
  const unique = entries.filter((entry) => !seen.has(entry.id) && Boolean(seen.add(entry.id)));
  if (unique.length === 0) return null;
  const shown = unique.slice(0, 40).map((entry) => `- \`${entry.id}\` ${entry.name}`).join("\n");
  const more = unique.length > 40 ? `\n- and ${unique.length - 40} more` : "";
  return {
    name: "agentsky-plugins-off.md",
    content: `# Plugins switched off for this chat\n\nThese are switched off for this agent or this chat, so their tools are not here. Do not work around that.\n\n${shown}${more}\n\nIf your task needs one, run \`actl plugin request <id>\` (or the MCP tool \`request_plugin\`), end your turn, and you will get a message with the person's answer. Skills and MCP servers switched back on arrive from the chat's next start.`,
  };
}

/** The bundle names the list switches off (`bundle:<name>`). */
export function offBundles(off: readonly string[]): string[] {
  return off.filter((entry) => entry.startsWith("bundle:")).map((entry) => entry.slice("bundle:".length));
}

/** Every plugin that can act for an agent, as one list: what an agent with no hands has off. Chat apps stay on, because
 *  they are how people reach it. */
export const ALL_HANDS_OFF: readonly string[] = ["app:*", "tool:*", "bundle:*", "skill:*", "mcp:*", "mac:*", "browser:*"];

/** The most plugin ids one layer holds. */
export const MAX_PLUGINS_OFF = 200;

const PLUGIN_ID = /^(app|tool|chat|bundle|skill|mcp|mac|browser):[^\s]{1,200}$/;

/** A stored list read defensively: plugin ids only, each once, in their order. */
export function pluginsOffList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const entry of value) if (typeof entry === "string" && PLUGIN_ID.test(entry)) seen.add(entry);
  return [...seen].slice(0, MAX_PLUGINS_OFF);
}

/** A session's own list, from its metadata. */
export function sessionPluginsOff(metadata: unknown): string[] {
  return pluginsOffList((metadata as { pluginsOff?: unknown } | null)?.pluginsOff);
}

/** The plugins one chat switched back on for itself although its agent has them off, from its metadata. */
export function sessionPluginsOn(metadata: unknown): string[] {
  return pluginsOffList((metadata as { pluginsOn?: unknown } | null)?.pluginsOn);
}

/**
 * An agent's list with what one chat switched back on taken out. A tool group the chat switches on takes its member
 * capabilities out too; one capability switched on under a group the agent has off leaves the group's other members off.
 */
export function agentOffInChat(agentPluginsOff: readonly string[], chatOn: readonly string[]): string[] {
  if (chatOn.length === 0) return [...agentPluginsOff];
  const on = new Set(chatOn);
  for (const id of chatOn) {
    const members = id.startsWith("tool:") ? toolCapabilityIds(id.slice("tool:".length)) : null;
    if (members) for (const member of members) on.add(`tool:${member}`);
  }
  return agentPluginsOff.flatMap((entry) => {
    if (entry.endsWith(":*")) return [entry];
    if (on.has(entry)) return [];
    const members = entry.startsWith("tool:") ? toolCapabilityIds(entry.slice("tool:".length)) : null;
    if (!members || !members.some((member) => on.has(`tool:${member}`))) return [entry];
    return members.filter((member) => !on.has(`tool:${member}`)).map((member) => `tool:${member}`);
  });
}

/** What is off for one chat of one agent: the agent's list less what the chat switched back on, and the chat's own. */
export function effectivePluginsOff(agentPluginsOff: unknown, sessionMetadata: unknown): string[] {
  const agent = agentOffInChat(pluginsOffList(agentPluginsOff), sessionPluginsOn(sessionMetadata));
  return [...new Set([...agent, ...sessionPluginsOff(sessionMetadata)])];
}

function groupOf(capabilityId: string) {
  return CAPABILITY_GROUP_DEFS.find((group) => (group.ids as readonly string[]).includes(capabilityId));
}

/**
 * The capability ids a `tool:` key switches when it names more than one thing: a group's members, or every member of
 * every group on a card. Null for a single capability id (or an unknown key).
 */
export function toolCapabilityIds(key: string): string[] | null {
  const group = CAPABILITY_GROUP_DEFS.find((def) => def.id === key);
  if (group) return [...group.ids];
  const card = TOOL_CARD_DEFS.find((def) => def.id === key);
  if (!card) return null;
  return card.groups.flatMap((id) => CAPABILITY_GROUP_DEFS.find((def) => def.id === id)?.ids ?? []);
}

/** The ids that switch one capability, narrowest first: its own, its group's and its group's card's. */
function capabilitySwitchIds(capabilityId: string): string[] {
  const group = groupOf(capabilityId);
  const card = group ? toolCardOfGroup(group.id) : undefined;
  return [`tool:${capabilityId}`, ...(group ? [`tool:${group.id}`] : []), ...(card ? [`tool:${card.id}`] : [])];
}

/**
 * The pre-installed plugin whose workspace switch also governs one capability, or null: the plugin it, its group or its
 * card is a member of (the notetaker, `recall.meeting-record`, is Meetings'), else the host its group is a part of
 * (TinyFish's browser tools are the Web browser's).
 */
export function preinstalledOfCapability(capabilityId: string): string | null {
  for (const id of capabilitySwitchIds(capabilityId)) {
    const member = PREINSTALLED_PLUGINS.find((plugin) => plugin.id === id || plugin.members?.includes(id));
    if (member) return member.id;
    const host = TOOL_GROUP_HOSTS[id.slice("tool:".length)];
    if (host) return host;
  }
  return null;
}

/** Whether one capability is off: its own `tool:` id, its group's or its card's is listed. */
export function isCapabilityOff(off: readonly string[], capabilityId: string): boolean {
  return capabilityOffId(off, capabilityId) !== null;
}

/** The plugin id in the list that switches one capability off (its own `tool:` id, else its group's, else its
 *  card's), or null. */
export function capabilityOffId(off: readonly string[], capabilityId: string): string | null {
  if (off.includes("tool:*")) return "tool:*";
  return capabilitySwitchIds(capabilityId).find((id) => off.includes(id)) ?? null;
}

/**
 * The words every refusal of a switched-off plugin carries, to the agent and in the chat. `(plugin_off: <id>)` names
 * the plugin id to switch back on; the chat reads it to offer the person the switch.
 */
export function pluginOffMessage(what: string, pluginId: string): string {
  return `${what} is switched off for this agent or this chat (plugin_off: ${pluginId}). Do not retry; a person turns it back on in the agent's or the chat's plugins.`;
}

/** Every capability id the list switches off, groups and cards expanded. */
export function offCapabilityIds(off: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const entry of off) {
    if (!entry.startsWith("tool:")) continue;
    const key = entry.slice("tool:".length);
    if (key === "*") {
      for (const group of CAPABILITY_GROUP_DEFS) for (const id of group.ids) ids.add(id);
      continue;
    }
    for (const id of toolCapabilityIds(key) ?? [key]) ids.add(id);
  }
  return [...ids];
}

/**
 * Whether a plugin as the Plugin resource names it is off by the list. A tool group is off when its own id or its
 * card's is listed, or every capability in it is off; a card when its id is listed or every capability on it is off;
 * any other plugin when its id is listed.
 */
export function isPluginOff(off: readonly string[], pluginId: string): boolean {
  if (off.includes(pluginId) || off.includes(`${pluginId.slice(0, pluginId.indexOf(":"))}:*`)) return true;
  if (!pluginId.startsWith("tool:")) return false;
  const members = toolCapabilityIds(pluginId.slice("tool:".length));
  return members !== null && members.length > 0 && members.every((id) => isCapabilityOff(off, id));
}

/** The connector app slugs the list switches off (`app:<slug>`). */
export function offApps(off: readonly string[]): string[] {
  return off.filter((entry) => entry.startsWith("app:")).map((entry) => entry.slice("app:".length));
}

/** Whether a chat app's platform is off (`chat:<platform>`), ignoring case. */
export function isChatOff(off: readonly string[], platform: string): boolean {
  return off.includes(`chat:${platform.toLowerCase()}`);
}

/** The most tool groups the catalog index names; the rest are found by search. */
const CATALOG_INDEX_TOOLS = 40;

/**
 * The short index of the plugin catalog every agent starts with: each first-party plugin's id, name and one-line
 * purpose (never a manifest), then how to find the rest and how to get one. It lists what exists, not what this chat
 * has: the catalog search answers what is installed and enabled, and adding goes through the person.
 */
export function pluginCatalogIndexInstruction(): { name: string; content: string } {
  const line = (id: string, name: string, purpose: string) => `- \`${id}\` ${name}: ${purpose.replace(/\s+/g, " ").trim()}`;
  const firstParty = PREINSTALLED_PLUGINS.filter((plugin) => plugin.kind !== "harness").map((plugin) => line(plugin.id, plugin.name, plugin.description));
  // A tool group with no stated purpose is found by search, not listed without one; a group on a card or another
  // plugin is listed by that card or plugin.
  const cards = TOOL_CARD_DEFS.map((card) => line(`tool:${card.id}`, card.label, card.description));
  const described = CAPABILITY_GROUP_DEFS.filter((group) => group.description && !toolCardOfGroup(group.id) && !TOOL_GROUP_HOSTS[group.id]);
  const tools = [...cards, ...described.map((group) => line(`tool:${group.id}`, group.label ?? group.id, group.description!))].slice(0, CATALOG_INDEX_TOOLS);
  const unlisted = TOOL_CARD_DEFS.length + CAPABILITY_GROUP_DEFS.filter((group) => !toolCardOfGroup(group.id) && !TOOL_GROUP_HOSTS[group.id]).length - tools.length;
  const more = unlisted > 0 ? `\n- and ${unlisted} more tools` : "";
  return {
    name: "agentsky-plugin-catalog.md",
    content: `# Plugins you can find and ask for\n\nEverything you can do beyond plain chat comes from a plugin. This is an index of the catalog, not a list of what this chat has.\n\n## AgentSky plugins\n\n${firstParty.join("\n")}\n\n## Tools\n\n${tools.join("\n")}${more}\n\n## More\n\nConnected apps (\`app:<name>\`: Gmail, Notion, GitHub and thousands more), plugin packs (\`bundle:<name>\`), skills and MCP servers are in the catalog too.\n\nSearch the whole catalog by what you want to do with the MCP tool \`search_plugin_catalog\` (or \`sky plugins search "<what you want to do>"\`): it answers each plugin's id, purpose, tier, price, permission level and whether it is installed and enabled. Searching is free and installs nothing.\n\nWhen a plugin that is not installed or not enabled would do the task better, say which one and why, then ask for it with \`request_plugin\` (or \`actl plugin request <id>\`): the person gets a card to confirm. Never install or switch one on yourself, and never work around one that is off.`,
  };
}

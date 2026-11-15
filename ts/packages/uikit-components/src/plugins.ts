// Plugin presentation helpers. The resource contract and identity rules live in @agent/spec.
import type { PluginSource, PluginUse, PluginStatus, PluginPartType, PluginPart, Plugin, PluginLayers, PluginUsedBy, PluginShareState, PluginAccountShare, PluginLayer } from "@agent/spec/plugin-resource";
import { parsePluginId, pluginRefusal, pluginIds } from "@agent/spec/plugin-resource";
export * from "@agent/spec/plugin-resource";
import { portablePlugin, type PortableTarget } from "@agent/spec/portable-plugins";

export const PLUGIN_VIEW_ACTION_COPY = {
  working: "Saving…",
  saved: "Saved",
  unavailable: "This app version cannot run this plugin action.",
  changed: "This plugin changed. Reload the view before trying again.",
  refused: "This action is no longer available. Reload the view to check your access.",
  failed: "The action could not be confirmed. Retry with the same input to check the result.",
};

export function pluginViewActionError(code?: string): string {
  if (code === "revision_conflict") return PLUGIN_VIEW_ACTION_COPY.changed;
  if (["plugin_disabled", "plugin_blocked", "action_not_declared", "not_found", "forbidden", "read_only", "invalid_token", "credential_changed"].includes(code ?? "")) return PLUGIN_VIEW_ACTION_COPY.refused;
  return PLUGIN_VIEW_ACTION_COPY.failed;
}

/** The words of a plugin's "Used by" section. */
export const USED_BY_COPY = { title: "Used by", all: "All your agents", none: "No agent uses it" };

/** What a plugin's "Used by" section says in one line ("All your agents", "No agent uses it"), or null when it
 *  names the agents. */
export function usedByLine(usedBy: PluginUsedBy): string | null {
  if (usedBy.agents.length === 0) return USED_BY_COPY.none;
  return usedBy.all ? USED_BY_COPY.all : null;
}

/** The words of an account's "Only me / <workspace>" choice. */
export const PLUGIN_SHARE_COPY = {
  label: "Who can use {name}",
  mine: "Only me",
  on: "Agents in {workspace} can use {name}",
  off: "Only you can use {name}",
};

/** The "Only me / <workspace>" choice for an account whose connections are `connectionIds`, in the workspace the person
 *  is in (`workspace`, its slug). Null when that workspace is not one they can share with (they work alone there, or
 *  it does not let members share apps), so no choice is shown. */
export function pluginAccountShare(state: PluginShareState | null | undefined, workspace: string | null | undefined, connectionIds: readonly string[]): PluginAccountShare | null {
  const target = state?.workspaces.find((entry) => entry.slug === workspace);
  if (!state || !target || !connectionIds.length) return null;
  const shared = connectionIds.filter((id) => state.shared.some((entry) => entry.connection_id === id && entry.workspace.slug === target.slug));
  return { workspace: { slug: target.slug, name: target.name }, on: shared.length > 0, shared };
}

/** The connections one choice writes: the workspace gets every connection of the account it does not hold yet, and
 *  "Only me" takes back every one it holds. */
export function pluginAccountShareWrites(share: PluginAccountShare, on: boolean, connectionIds: readonly string[]): string[] {
  return on ? connectionIds.filter((id) => !share.shared.includes(id)) : share.shared;
}

/** The share state with one choice's writes applied, so the choice shows its new position at once. */
export function withPluginShare(state: PluginShareState, workspace: string, connections: readonly string[], on: boolean): PluginShareState {
  const rest = state.shared.filter((entry) => !(entry.workspace.slug === workspace && connections.includes(entry.connection_id)));
  return { ...state, shared: on ? [...rest, ...connections.map((connection_id) => ({ connection_id, workspace: { slug: workspace } }))] : rest };
}

const UPPER_WORDS = new Set(["ai", "api", "cli", "crm", "gp", "hr", "llm", "lp", "mcp", "pdf", "pr", "qa", "sdk", "seo", "ui", "ux"]);
const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);

/** A plugin bundle's name as people read it: the marketplace's display name when it has one, otherwise its slug in
 *  title case with known acronyms upper case ("pr-review-toolkit" is "PR Review Toolkit"). */
export function bundleDisplayName(slug: string, displayName?: string | null): string {
  const given = displayName?.trim();
  if (given) return given;
  const words = slug.split(/[-_\s]+/).filter(Boolean);
  if (!words.length) return slug;
  return words.map((word, index) => {
    const lower = word.toLowerCase();
    if (UPPER_WORDS.has(lower)) return lower.toUpperCase();
    if (index > 0 && SMALL_WORDS.has(lower)) return lower;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join(" ");
}

/** The chips in the order the Plugins page shows them; `null` is All. */
export const PLUGIN_USES: readonly { use: PluginUse | null; label: string }[] = [
  { use: null, label: "All" },
  { use: "work_apps", label: "Apps" },
  { use: "search_data", label: "Search & data" },
  { use: "create_media", label: "Media" },
  { use: "message", label: "Chat apps" },
  { use: "this_mac", label: "On this Mac" },
];

export const PLUGIN_STATUS_LABEL: Record<PluginStatus, string> = { added: "Added", needs_you: "Needs you", available: "Available", off: "Off" };

/** The words of the Plugins page itself. */
/** How long a sign-in waits before the status also says where to finish it. */
export const CONNECT_SLOW_MS = 5_000;

/** Where one app's sign-in stands, shown in place on its row and in its details until the next try. */
export type ConnectStatus =
  | { id: string; phase: "connecting"; slow: boolean }
  | { id: string; phase: "cancelled" }
  | { id: string; phase: "failed"; message: string };

/** The words of a sign-in's status. */
export const CONNECT_COPY = {
  connecting: "Connecting…",
  finishInWindow: "Finish signing in in the window that opened",
  finishInBrowser: "Finish signing in in your browser",
  cancelled: "Cancelled",
  tryAgain: "Try again",
  cancel: "Cancel",
} as const;

export const PLUGINS_COPY = {
  title: "Plugins",
  yours: "Yours",
  discover: "Discover",
  needsYou: "Needs you",
  finish: "Finish setup",
  search: "Search plugins",
  empty: "Nothing added yet. Add a plugin from Discover and every agent can use it.",
};

/** The words of Plugins › Skills' Skill packs, and how many Discover shows before Show more. */
export const SKILL_PACKS_COPY = {
  title: "Skill packs",
  subtitle: "Packs of skills and commands from Claude Code plugin marketplaces. Add one and every new conversation gets its skills.",
  added: "Added",
  discover: "Discover",
  search: "Search skill packs",
  empty: "No skill packs added yet.",
  noMatch: "No matching skill packs",
  page: 20,
};

/** A plugin's corner action and its removal. Every plugin is added, whether or not adding it signs in somewhere. */
export type PluginVerb = { add: "Add"; done: "Added"; remove: "Remove" };

const ADD: PluginVerb = { add: "Add", done: "Added", remove: "Remove" };

const IN_FILES: ReadonlySet<PluginSource> = new Set(["skill", "bundle"]);

const MAC_ICONS: ReadonlySet<string> = new Set(["mac:wechat", "mac:meetings", "mac:computer-use", "mac:computer-history", "mac:apps", "mac:crm"]);

/** The bundled product icon for a Mac plugin, the Web browser, a browser's logins or Email, independent of its
 *  provider's brand. The Mac's built-in capabilities (chat apps, Claude Code & Codex, dictation) are never listed as
 *  plugins, so they have none. */
export function pluginIcon(id: string): string | null {
  const parsed = parsePluginId(id);
  if (parsed?.source === "browser" || id === "mac:browser" || id === "plugin:browser-use") return "/plugin-icons/browser.svg";
  if (id === "plugin:email" || id === "chat:email") return "/plugin-icons/email.svg";
  if (MAC_ICONS.has(id)) return `/plugin-icons/${id.slice(4)}.svg`;
  return null;
}

/** Whether a plugin is offered where an agent's plugins are chosen in a conversation (a chat's and an agent's Plugins,
 *  the composer's Plugins menu and its "@" picker). A skill is not, nor is a skill pack (a plugin bundle: a
 *  marketplace's skills and commands): their skills are picked with the composer's "/". The Plugins page lists every
 *  plugin, skills and skill packs among them, and Plugins › Skills is that page filtered to them. */
export function listedAsPlugin(plugin: { id: string }): boolean {
  const source = parsePluginId(plugin.id)?.source;
  return source === undefined || !IN_FILES.has(source);
}

/** Whether a plugin is a skill pack: a plugin bundle, which Plugins › Skills lists to add and remove. */
export function isSkillPack(plugin: { id: string }): boolean {
  return parsePluginId(plugin.id)?.source === "bundle";
}

/** The Plugins page's tabs, in order: Public (the cloud catalog), Personal (what runs on the person's Mac) and Skills
 *  (skills and skill packs). The web and the Mac draw the same three. */
export const PLUGIN_TABS = [
  { id: "public", label: "Public" },
  { id: "personal", label: "Personal" },
  { id: "skills", label: "Skills" },
] as const;

/** One of the Plugins page's tabs. */
export type PluginTab = (typeof PLUGIN_TABS)[number]["id"];

/** The tab a plugin is listed under: a skill or a skill pack under Skills, a plugin on the person's Mac under
 *  Personal, everything else under Public. */
export function pluginTab(plugin: { id: string }): PluginTab {
  const source = parsePluginId(plugin.id)?.source;
  if (isSkillPack(plugin) || source === "skill") return "skills";
  return source === "mac" ? "personal" : "public";
}

/** The one letter a plugin without a mark of its own shows on its tile, in the UI face. */
export function pluginInitial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

/** Add / Added / Remove for every plugin. */
export function pluginVerb(_plugin: Plugin): PluginVerb {
  return ADD;
}

/** Whether the person has to do something before an agent can use it. */
export function pluginNeedsYou(plugin: Plugin): boolean {
  return plugin.status === "needs_you";
}

/**
 * The quiet line under a card's name: provider and price, as "DataForSEO · $0.002 / call"; the price alone when the
 * provider only repeats the plugin's name or line ("Docusign", an MCP server's host).
 */
export function priceLine(plugin: Pick<Plugin, "name" | "description" | "provider" | "price">, translate?: (key: string, values?: Record<string, string>) => string): string {
  const provider = plugin.provider.name.trim().toLowerCase();
  const repeats = !provider || [plugin.name, plugin.description].some((text) => text.trim().toLowerCase() === provider);
  const price = translate ? catalogText(plugin.price.display, translate) : plugin.price.display;
  return repeats ? price : [plugin.provider.name, price].filter(Boolean).join(" · ");
}

const CATALOG_APP_NAMES: Record<string, string> = {
  gmail: "Gmail", github: "GitHub", gitlab: "GitLab", hubspot: "HubSpot", linkedin: "LinkedIn", youtube: "YouTube",
  google_calendar: "Google Calendar", google_drive: "Google Drive", google_docs: "Google Docs", google_sheets: "Google Sheets",
  whatsapp: "WhatsApp", wechat: "WeChat",
};

function catalogAppName(slug: string): string {
  const key = slug.trim().toLowerCase();
  return CATALOG_APP_NAMES[key] ?? key.split(/[_-]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/** The fixed phrases the catalog server writes in English, each as a message key with the values it carries. */
const CATALOG_PHRASES: { pattern: RegExp; key: (match: RegExpMatchArray) => string; values?: (match: RegExpMatchArray) => Record<string, string> }[] = [
  { pattern: /^(Free|Uses credits|Sign in again|Add its token)$/, key: (match) => match[1] ?? "" },
  { pattern: /^Connect ([a-z0-9][a-z0-9_-]*)(?: \(POST [^)]*\))?$/i, key: () => "Sign in to {name}", values: (match) => ({ name: catalogAppName(match[1] ?? "") }) },
  { pattern: /^(From\s)?(\$[\d.,]+) \/ call$/, key: (match) => (match[1] ? "From {price} / call" : "{price} / call"), values: (match) => ({ price: match[2] ?? "" }) },
  { pattern: /^(From\s)?(\$[\d.,]+) per M tokens$/, key: (match) => (match[1] ? "From {price} per million tokens" : "{price} per million tokens"), values: (match) => ({ price: match[2] ?? "" }) },
  { pattern: /^(.+) needs it$/, key: () => "{name} needs it", values: (match) => ({ name: match[1] ?? "" }) },
];

/**
 * A fixed phrase from the plugin catalog ("Free", "Connect hubspot", "$0.002 / call") in the reader's language, through
 * `translate`; any other text goes to `otherwise`, which by default gives it back as it is (a plugin's own description).
 */
export function catalogText(text: string, translate: (key: string, values?: Record<string, string>) => string, otherwise: (text: string) => string = (same) => same): string {
  const trimmed = text.trim();
  for (const phrase of CATALOG_PHRASES) {
    const match = trimmed.match(phrase.pattern);
    if (match) return translate(phrase.key(match), phrase.values?.(match));
  }
  return otherwise(text);
}

/** An account as the person knows it: an email address in lower case, whatever case the provider stored it in. */
export function accountLabel(label: string): string {
  const trimmed = label.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed.toLowerCase() : label;
}

/** A discounted price's list price, struck through after the price line ("$0.005"), or null when it has none. */
export function listPrice(plugin: Plugin): string | null {
  const { amount, list_amount: list } = plugin.price;
  if (amount === null || list === undefined || list === null || !(list > amount)) return null;
  return `$${Number(list.toPrecision(3)).toString()}`;
}

/** Whether a plugin answers a search: its name, line or provider, ignoring case; an empty query matches everything. */
export function matchesPlugin(plugin: Plugin, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [plugin.name, plugin.description, plugin.provider.name].some((text) => text.toLowerCase().includes(needle));
}

/** The plugins under one chip; `null` (All) keeps every one. */
export function byUse(plugins: readonly Plugin[], use: PluginUse | null): Plugin[] {
  return use === null ? [...plugins] : plugins.filter((plugin) => plugin.uses.includes(use));
}

/**
 * What people reach for first, most wanted first: an entry names a plugin by its key (the part of an id after the
 * colon, `app:google_calendar` → `google_calendar`, a `_v2` suffix ignored) or by its name, ignoring case.
 */
export const PLUGIN_POPULARITY: readonly string[] = [
  "github", "gmail", "google_calendar", "slack", "notion", "google_drive", "linear", "whatsapp", "telegram",
  "browser-use", "web-search", "image-generation", "video-generation", "text-to-speech", "transcription",
];

/**
 * The plugin id a part's own switch writes, or null when the part has none: a tool group listed as a part of a tool
 * card or of another plugin (TinyFish's browser tools on the Web browser) is switched for the workspace by its own id
 * (`tool:<group>`). A device plugin's member (Meetings' notetaker) follows its plugin instead.
 */
export function partSwitchId(plugin: Pick<Plugin, "id" | "preinstalled">, part: PluginPart): string | null {
  if (part.type !== "tool" || !part.plugin_id || part.plugin_id === plugin.id || parsePluginId(part.plugin_id)?.source !== "tool") return null;
  return plugin.preinstalled?.kind === "device" ? null : part.plugin_id;
}

/** Whether a plugin's details list browser sign-ins: a browser's own, or the Web browser, which lists every browser's. */
export function listsBrowserLogins(plugin: Pick<Plugin, "id" | "parts">): boolean {
  return parsePluginId(plugin.id)?.source === "browser" || (plugin.parts ?? []).some((part) => part.plugin_id?.startsWith("browser:"));
}

/** Where a plugin stands in {@link PLUGIN_POPULARITY}; one past its end for a plugin it does not name. */
export function popularityRank(plugin: Pick<Plugin, "id" | "name" | "aliases">): number {
  const keys = new Set(pluginIds(plugin).flatMap((id) => {
    const key = parsePluginId(id)?.key.toLowerCase();
    return key ? [key, key.replace(/_v\d+$/, "")] : [];
  }));
  const name = plugin.name.trim().toLowerCase();
  const rank = PLUGIN_POPULARITY.findIndex((entry) => keys.has(entry) || name === entry);
  return rank === -1 ? PLUGIN_POPULARITY.length : rank;
}

/** Plugins most likely wanted first: the curated rank of {@link PLUGIN_POPULARITY}, then by name. */
export function byPopularity<T extends Pick<Plugin, "id" | "name" | "aliases">>(plugins: readonly T[]): T[] {
  return [...plugins].sort((a, b) => popularityRank(a) - popularityRank(b) || a.name.localeCompare(b.name));
}

/** Yours in its order without a search: those that need the person first, then by popularity. */
export function orderYours(plugins: readonly Plugin[]): Plugin[] {
  return needsYouFirst(byPopularity(plugins));
}

/** Plugins that need the person first, the rest in their order. */
export function needsYouFirst(plugins: readonly Plugin[]): Plugin[] {
  return [...plugins].sort((a, b) => Number(pluginNeedsYou(b)) - Number(pluginNeedsYou(a)));
}

/** One unfinished setup on the Plugins page's Needs you section: the plugin and the one thing still to do. */
export type PluginSetup = { plugin: Plugin; step: string };

/**
 * Every plugin still waiting on the person, gathered in one place at the top of the Plugins page, each with the one
 * thing to do: the server's own next step ("Connect gmail"), else the first part still waiting (a sign-in, a macOS
 * permission), else signing in again for an app whose sign-in lapsed. The lists below them leave these out, so
 * Finish setup is offered in that one place only. Each plugin once, in the order given.
 */
export function pluginSetups(plugins: readonly Plugin[]): PluginSetup[] {
  const seen = new Set<string>();
  const setups: PluginSetup[] = [];
  for (const plugin of plugins) {
    if (!pluginNeedsYou(plugin) || seen.has(plugin.id)) continue;
    seen.add(plugin.id);
    const part = partsNeedingYou(plugin)[0];
    const step = plugin.next?.steps?.find((line) => line.trim())?.trim()
      ?? (part ? part.name : parsePluginId(plugin.id)?.source === "app" ? "Sign in again" : plugin.description);
    setups.push({ plugin, step });
  }
  return setups;
}

/** A list without what {@link pluginSetups} gathered: the plugins that do not wait on the person. */
export function withoutSetups<T extends Pick<Plugin, "status">>(plugins: readonly T[]): T[] {
  return plugins.filter((plugin) => plugin.status !== "needs_you");
}

/** The page's two sections: Yours (everything added, off or waiting on the person, those first) and Discover (the rest). */
export function groupPlugins(plugins: readonly Plugin[]): { yours: Plugin[]; discover: Plugin[] } {
  return {
    yours: needsYouFirst(plugins.filter((plugin) => plugin.status !== "available")),
    discover: plugins.filter((plugin) => plugin.status === "available"),
  };
}

/** What each kind of part is called on a plugin's details. */
export const PLUGIN_PART_LABEL: Record<PluginPartType, string> = {
  connection: "Connection",
  view: "View",
  tool: "Tool",
  mcp: "MCP server",
  skill: "Skill",
  command: "Command",
  chat: "Chat app",
  routine: "Automation",
  rule: "Rule",
  mac: "On this Mac",
  agent: "Agent",
};

/** The parts a person still has to finish (a sign-in, a permission), in their order. */
export function partsNeedingYou(plugin: Plugin): PluginPart[] {
  return plugin.parts.filter((part) => part.status === "needs_you");
}

/** The words for a plugin a layer below the workspace switched off. */
export const PLUGIN_OFF_COPY: Record<Exclude<PluginLayer, "workspace">, string> = {
  agent: "Off for this agent",
  session: "Off for this chat",
};

/** The one control a plugin shows in a layer: add or connect it, finish what the person must do, remove it, a switch,
 *  or nothing (a layer below the workspace cannot switch on what the workspace has not added). */
export type PluginControl =
  | { kind: "add"; label: string }
  | { kind: "finish"; label: string; url?: string }
  | { kind: "remove"; label: string }
  | { kind: "switch"; on: boolean; label: string }
  | { kind: "none" };

function offIn(plugin: Plugin, layer: Exclude<PluginLayer, "workspace">, layers: PluginLayers | undefined): Exclude<PluginLayer, "workspace"> | null {
  const listed = (list: readonly string[]) => pluginIds(plugin).some((id) => list.includes(id));
  if (layer === "agent") return (layers?.agent ? listed(layers.agent.plugins_off) : plugin.off_for.agents.length > 0) ? "agent" : null;
  if (!layers?.session) return plugin.off_for.session === true ? "session" : null;
  if (listed(layers.session.plugins_off)) return "session";
  return listed(layers.session.agent_plugins_off) && !listed(layers.session.plugins_on ?? []) ? "agent" : null;
}

/** The words for a pre-installed plugin: its quiet label, its workspace switch, and its uninstall. */
export const PREINSTALLED_COPY = {
  label: "Pre-installed",
  on: "On for this workspace",
  off: "Off for this workspace",
  uninstall: "Uninstall",
  keeps: "Uninstalling keeps everything it made. Installing it again brings it back.",
  uninstalled: "{name} uninstalled",
  switchedOn: "{name} is on",
  switchedOff: "{name} is off",
} as const;

/** Whether a plugin is one an official build ships enabled (a right-panel view, a chat app, a harness, Meetings). */
export function isPreinstalled(plugin: Pick<Plugin, "preinstalled">): boolean {
  return plugin.preinstalled !== undefined;
}

/** A pre-installed plugin's workspace switch, or null: shown while it is installed. A view or a harness has nothing a
 *  person signs in to, so its card's one control is the switch; a chat app or a device plugin keeps its Connect on the
 *  card and shows the switch in its details. */
export function preinstalledSwitch(plugin: Pick<Plugin, "preinstalled">): { on: boolean; label: string } | null {
  const pre = plugin.preinstalled;
  if (!pre || pre.state === "uninstalled") return null;
  return { on: pre.state === "enabled", label: pre.state === "enabled" ? PREINSTALLED_COPY.on : PREINSTALLED_COPY.off };
}

const SWITCHED_ON_CARD: ReadonlySet<string> = new Set(["view", "harness"]);

/** The control a plugin shows in one layer. */
export function pluginControl(plugin: Plugin, layer: PluginLayer, layers?: PluginLayers): PluginControl {
  const verb = pluginVerb(plugin);
  const offForEveryone = plugin.status === "off" && plugin.off_for.agents.length === 0 && plugin.off_for.session !== true;
  if (layer === "workspace") {
    const preinstalled = preinstalledSwitch(plugin);
    if (preinstalled && SWITCHED_ON_CARD.has(plugin.preinstalled!.kind)) return { kind: "switch", ...preinstalled };
    if (plugin.status === "needs_you") return { kind: "finish", label: "Finish setup", ...(plugin.next?.url ? { url: plugin.next.url } : {}) };
    if (plugin.status === "available" || offForEveryone) return { kind: "add", label: verb.add };
    return { kind: "remove", label: verb.remove };
  }
  const source = parsePluginId(plugin.id)?.source;
  const off = offIn(plugin, layer, layers);
  if (plugin.status === "available" || (offForEveryone && !off) || (source && pluginRefusal(source, "off"))) return { kind: "none" };
  return { kind: "switch", on: !off, label: off ? PLUGIN_OFF_COPY[off] : verb.done };
}

/** The quiet label a card carries when an agent or chat switched it off, or null. In a chat, a plugin its agent has off
 *  reads "Off for this agent"; switching it on there turns it on for that chat alone. */
export function pluginOffLabel(plugin: Plugin, layer: Exclude<PluginLayer, "workspace">, layers?: PluginLayers): string | null {
  const off = offIn(plugin, layer, layers);
  return off ? PLUGIN_OFF_COPY[off] : null;
}

/** What one chat can use: added to the workspace, switched off neither for the chat nor for its agent unless the chat
 *  switched it back on. The ids match exactly; a list read with `session_id` already reads `off` for a tool whose
 *  group is off. A right-panel view is the workspace's, shown beside the chat rather than used by its agent, and a
 *  harness is what the agent runs on, so neither is one. */
export function availableTo(plugins: readonly Plugin[], layers: PluginLayers): Plugin[] {
  const on = new Set(layers.session?.plugins_on ?? []);
  const off = new Set([...(layers.agent?.plugins_off ?? []), ...(layers.session?.agent_plugins_off ?? []).filter((id) => !on.has(id)), ...(layers.session?.plugins_off ?? [])]);
  return plugins.filter((plugin) => plugin.status === "added" && !(plugin.preinstalled?.kind === "view" || plugin.preinstalled?.kind === "harness") && !pluginIds(plugin).some((id) => off.has(id)));
}

/** A plugin's parts by kind, in their order. */
export function partsByType(plugin: Pick<Plugin, "parts">): Partial<Record<PluginPartType, PluginPart[]>> {
  const out: Partial<Record<PluginPartType, PluginPart[]>> = {};
  for (const part of plugin.parts) (out[part.type] ??= []).push(part);
  return out;
}

/** A merged product's parts grouped by the id each came from (`app:slack_v2`, then `chat:slack`), so a details page can
 *  add or remove one of them by its own id. A plugin that is not a merged product is one group under its own id. */
export function productParts(plugin: Pick<Plugin, "id" | "parts">): { plugin_id: string; parts: PluginPart[] }[] {
  const groups = new Map<string, PluginPart[]>();
  for (const part of plugin.parts) {
    const id = part.plugin_id ?? plugin.id;
    groups.set(id, [...(groups.get(id) ?? []), part]);
  }
  return [...groups].map(([plugin_id, parts]) => ({ plugin_id, parts }));
}

/** The heading of a merged product's chat part on its details, with the product's name as `{name}`. */
export const PRODUCT_CHAT_TITLE = "Talk to your agents in {name}";

/** The chat-app part of a merged product (Slack's "talk to your agents in Slack"): the parts that came from its
 *  `chat:<platform>` id, which pair from the product's details. Null for a chat app itself or a product without one. */
export function productChatPart(plugin: Pick<Plugin, "id" | "parts">): { plugin_id: string; platform: string; parts: PluginPart[] } | null {
  if (parsePluginId(plugin.id)?.source === "chat") return null;
  const group = productParts(plugin).find((entry) => entry.plugin_id !== plugin.id && entry.plugin_id.startsWith("chat:"));
  return group ? { ...group, platform: group.plugin_id.slice("chat:".length) } : null;
}

/** The heading over a chat app's connected chats on its details. */
export const CONNECTED_CHATS_TITLE = "Chats";

const isHeldChat = (part: PluginPart) => part.type === "chat" && (part.status === "added" || part.status === "needs_you");

/** A chat app's chats as its details list them, those that need the person first. An app with none has one `available`
 *  part standing for the app, which is not a chat. */
export function listedChats(parts: readonly PluginPart[]): PluginPart[] {
  const chats = parts.filter(isHeldChat);
  return [...chats.filter((part) => part.status === "needs_you"), ...chats.filter((part) => part.status === "added")];
}

/** How one chat reads on those details: a chat that dropped needs the person, a pairing nobody finished was never
 *  connected, so it is quiet and is canceled rather than disconnected. */
export function chatRowCopy(part: Pick<PluginPart, "status" | "pending">): { state: string | null; action: string } {
  if (part.status === "added") return { state: null, action: "Disconnect" };
  return part.pending ? { state: "Not finished", action: "Cancel" } : { state: "Needs you", action: "Disconnect" };
}

/** What a plugin's details list besides its chats, which have one list of their own: neither what agents get nor
 *  what's inside repeats one. */
export function withoutListedChats<T extends Pick<Plugin, "gives" | "parts">>(plugin: T): T {
  const chats = new Set(plugin.parts.filter((part) => part.type === "chat").map((part) => part.ref));
  return {
    ...plugin,
    gives: plugin.gives.filter((gift) => !(gift.type === "channel" && chats.has(gift.ref))),
    parts: plugin.parts.filter((part) => !isHeldChat(part)),
  };
}

/**
 * What a plugin's details list under "Agents get": only the capabilities "What's inside" does not already list (by
 * kind and id, or by name), never an app's own connection or a line repeating its description. Empty when everything
 * is listed there, and the section is then left out.
 */
export function agentGifts(plugin: Pick<Plugin, "id" | "description" | "gives" | "parts">): Plugin["gives"] {
  const listed = withoutListedChats(plugin);
  const inside = new Set(listed.parts.map((part) => `${part.type}:${part.ref}`));
  const names = new Set(listed.parts.map((part) => part.name.trim().toLowerCase()));
  const app = parsePluginId(plugin.id)?.source === "app";
  return listed.gives.filter((gift) => !inside.has(`${gift.type}:${gift.ref}`) && !names.has(gift.name.trim().toLowerCase())
    && !(app && (plugin.parts.some((part) => part.type === "connection" && part.ref === gift.ref) || gift.name === plugin.description)));
}

/** The character that opens the composer's picker: "@" names an agent, a plugin or a file, "/" inserts a skill. */
export type ComposerTrigger = "@" | "/";

/** One row of the composer's @ or / picker, drawn as a Plugins list row (mark, name, one gray line). `token` is the
 *  text choosing it inserts; `plugin` is set for a plugin or a skill, so its mark can be drawn; `folder` is set for a
 *  file pick that is a folder. */
export type ComposerPick = { kind: "agent" | "plugin" | "skill" | "file"; id: string; name: string; line: string; token: string; plugin?: Plugin; folder?: boolean };

/** A file or folder in the chat's working folder, as a workspace search answers it: its path relative to that folder. */
export type FileMatch = { path: string; type: "file" | "directory" };

/** The "@…" or "/…" being typed at the caret: which character opened it, where it sits and the words after it. */
export type ActivePick = { trigger: ComposerTrigger; start: number; query: string };

/** How many rows the composer's picker lists at once. */
export const COMPOSER_PICKS_SHOWN = 8;

/** The words of the composer's picker. */
export const COMPOSER_PICK_COPY = { mention: "Mention an agent or a plugin", files: "Mention a file", skill: "Insert a skill", empty: "No people, agents, plugins or files to mention here yet", noMatch: "Nothing matches “{query}”", commands: "Commands", noCommand: "No commands match “{query}”" };

/** How long the composer waits after the last key before it searches the chat's files for what follows "@". */
export const FILE_SEARCH_DELAY_MS = 150;

/** The pick the caret is in, or null. An "@" counts at the start of the text or after a character that is not a letter,
 *  digit, "_" or "@" (so an email address never opens it) and its query may hold spaces; a "/" counts at the start or
 *  after a space (so a path or an address never opens it) and its query is one word. Neither runs past a line break. */
export function activePick(text: string, caret: number, trigger: ComposerTrigger): ActivePick | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const at = before.lastIndexOf(trigger);
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /[\n\r]/.test(query) || /^\s/.test(query)) return null;
  const previous = at > 0 ? before[at - 1] : "";
  if (trigger === "/") {
    if (/\s/.test(query) || (previous && !/\s/.test(previous))) return null;
  } else if (query.includes("@") || (previous && /[\p{L}\p{N}_@]/u.test(previous))) return null;
  return { trigger, start: at, query };
}

function pickRank(pick: ComposerPick, query: string): number {
  const wanted = query.toLowerCase();
  if (!wanted) return 1;
  const name = pick.name.toLowerCase();
  const token = pick.token.slice(1).toLowerCase();
  if (name.startsWith(wanted) || token.startsWith(wanted)) return 3;
  if (name.split(/[\s/_-]+/).some((word) => word.startsWith(wanted))) return 2;
  return name.includes(wanted) || token.includes(wanted) ? 1 : 0;
}

/** The picks whose name matches the query, best first (a name that starts with it before a later word that does,
 *  before one that only contains it), files always after agents and plugins, at most `limit`; every pick, in order,
 *  for an empty query. */
export function pickMatches(picks: readonly ComposerPick[], query: string, limit = COMPOSER_PICKS_SHOWN): ComposerPick[] {
  const group = (pick: ComposerPick) => (pick.kind === "file" ? 1 : 0);
  return picks
    .map((pick, index) => ({ pick, index, score: pickRank(pick, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => group(a.pick) - group(b.pick) || b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.pick);
}

/** The text with the pick being typed replaced by its token and a space, and the caret after them. */
export function insertPick(text: string, caret: number, active: ActivePick, token: string): { text: string; caret: number } {
  const end = Math.max(active.start + 1 + active.query.length, Math.min(caret, text.length));
  const rest = text.slice(end);
  const inserted = `${token}${rest.startsWith(" ") ? "" : " "}`;
  return { text: `${text.slice(0, active.start)}${inserted}${rest}`, caret: active.start + inserted.length + (rest.startsWith(" ") ? 1 : 0) };
}

/** A skill's command, as a harness reads it after "/": its name with each run of spaces as one "-". */
export function skillCommand(name: string): string {
  return name.trim().replace(/\s+/g, "-");
}

/** One added plugin as a pick: a skill inserts "/<its command>", anything else "@<its name>". */
export function pluginPick(plugin: Plugin): ComposerPick {
  const skill = parsePluginId(plugin.id)?.source === "skill";
  return { kind: skill ? "skill" : "plugin", id: plugin.id, name: plugin.name, line: plugin.description, token: skill ? `/${skillCommand(plugin.name)}` : `@${plugin.name}`, plugin };
}

/** One of the person's agents as a pick, inserting "@<its name>"; `line` is its job or its engine and model. */
export function agentPick(agent: { id: string; name: string; line?: string | null }): ComposerPick {
  return { kind: "agent", id: agent.id, name: agent.name, line: agent.line ?? "", token: `@${agent.name}` };
}

/** An added skill pack's skills and commands as picks, with their description or the pack's name as a fallback. */
export function skillPackPicks(pack: Plugin): ComposerPick[] {
  return pack.parts
    .filter((part) => (part.type === "skill" || part.type === "command") && part.status === "added")
    .map((part) => ({ kind: "skill", id: `skill:${part.ref}`, name: part.name, line: part.description?.trim() || pack.name, token: `/${skillCommand(part.name)}`, plugin: pack }));
}

/** A file or folder of the chat's working folder as a pick, inserting "@<its path>" (a folder's ends in "/"), in
 *  double quotes when the path holds a space so the agent reads it whole; `line` is the folder it sits in. */
export function filePick(match: FileMatch): ComposerPick {
  const folder = match.type === "directory";
  const path = `${match.path}${folder ? "/" : ""}`;
  const slash = match.path.lastIndexOf("/");
  return {
    kind: "file",
    id: `file:${path}`,
    name: `${match.path.slice(slash + 1)}${folder ? "/" : ""}`,
    line: slash > 0 ? match.path.slice(0, slash) : "",
    token: /\s/.test(path) ? `@"${path}"` : `@${path}`,
    ...(folder ? { folder: true } : {}),
  };
}

/** What a trigger offers: "@" the agents, then every added plugin that is listed as one, then the chat's files a
 *  search found; "/" the added skills, a skill pack's own skills among them. A plugin the workspace has not added is
 *  never offered. */
export function composerPicks(trigger: ComposerTrigger, { agents = [], plugins = [], files = [] }: { agents?: readonly { id: string; name: string; line?: string | null }[]; plugins?: readonly Plugin[]; files?: readonly FileMatch[] }): ComposerPick[] {
  const added = plugins.filter((plugin) => plugin.status !== "available");
  if (trigger === "/") return added.flatMap((plugin) => (isSkillPack(plugin) ? skillPackPicks(plugin) : [pluginPick(plugin)].filter((pick) => pick.kind === "skill")));
  return [...agents.map(agentPick), ...added.filter(listedAsPlugin).map(pluginPick), ...files.map(filePick)];
}

/** The words of the Add custom dialog. */
export const ADD_CUSTOM_COPY = {
  title: "Add custom",
  field: "GitHub repository or MCP server address",
  placeholder: "owner/repo or https://…",
  name: "Name",
  namePlaceholder: "What to call this server",
  note: "Note",
  notePlaceholder: "What it's for",
  token: "Token",
  tokenPlaceholder: "If the server needs one",
  agent: "Agent that uses it",
  saveAnyway: "Save anyway",
  invalid: "Paste a GitHub repository (owner/repo) or an MCP server address (https://…).",
  needsAgent: "Choose the agent that uses it, or give the server's token.",
  needsFirstAgent: "Create an agent first, or give the server's token.",
};

/** What a disconnect says when agents lost the account but the provider could not be told to forget it. */
export const PROVIDER_NOT_REVOKED_COPY = "Agents can no longer use {name}, but {name} did not confirm it revoked access. You can also remove AgentSky in your {name} account settings.";

/** The words for changing a custom MCP server on its details. */
export const EDIT_CUSTOM_COPY = {
  action: "Edit",
  title: "Edit {name}",
  address: "Address",
  name: ADD_CUSTOM_COPY.name,
  note: ADD_CUSTOM_COPY.note,
  notePlaceholder: ADD_CUSTOM_COPY.notePlaceholder,
  token: ADD_CUSTOM_COPY.token,
  tokenSaved: "Saved. Enter a new one to replace it",
  tokenNone: ADD_CUSTOM_COPY.tokenPlaceholder,
  agent: "Also use with",
  noAgent: "No other agent",
  save: "Save",
  saved: "{name} saved",
  saveAnyway: ADD_CUSTOM_COPY.saveAnyway,
};

/** The sentences that say what removing a custom MCP server does, on the confirmation both apps show, in the caller's language. */
export function removeCustomCopy(plugin: Pick<Plugin, "gives" | "mcp">, t: (english: string, values?: Record<string, string | number>) => string = (english, values) => english.replace("{count}", String(values?.count ?? ""))): string {
  const agents = plugin.gives.filter((gift) => gift.ref.startsWith("agent_")).length;
  const who = agents === 0 ? t("No agent uses it.") : agents === 1 ? t("The one agent that uses it stops.") : t("All {count} agents that use it stop.", { count: agents });
  return [who, ...(plugin.mcp?.has_token ? [t("Its saved token is deleted.")] : []), t("Chats already running keep the server until they next start.")].join(" ");
}

/** What a finished custom MCP add or token change should tell the person, beyond "added". */
export function customCheckNotice(check: string | null | undefined): string | null {
  if (check === "unreachable") return "The server did not answer just now, so the token is not checked yet.";
  if (check === "unverified") return "The server is up but did not answer the check, so the token is not checked yet.";
  return null;
}

/** What the Add custom field means as a `POST /v1/plugins` body: a GitHub plugin bundle (`owner/repo[/path][@ref]`,
 *  `github:…` or a github.com address) as `{source}`, any other https address as an MCP server `{mcp_url}`, or null. */
export function customPluginBody(text: string): { source: string } | { mcp_url: string } | null {
  const value = text.trim();
  if (!value || /\s/.test(value)) return null;
  if (/^https?:\/\//i.test(value)) {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url) return null;
    if (url.hostname === "github.com" || url.hostname === "www.github.com") return /^\/[^/]+\/[^/]+/.test(url.pathname) ? { source: value } : null;
    return url.protocol === "https:" ? { mcp_url: value } : null;
  }
  return /^(?:github:)?[\w.-]+\/[\w.-]+(?:\/[^@\s]+)*(?:@\S+)?$/.test(value) ? { source: value } : null;
}

/** Saved app accounts remain visible when authorization needs repair. */
export function pluginAccounts(plugin: Pick<Plugin, "parts" | "gives">): PluginPart[] {
  const refs = new Set((plugin.gives ?? []).filter(gift => gift.type === "api").map(gift => gift.ref));
  return (plugin.parts ?? []).filter(part => part.type === "connection" && part.owned === true && (part.status === "added" || refs.has(part.ref)));
}

/** Saved accounts shown together, including those shared with the person. */
export function pluginAccountRows(plugin: Pick<Plugin, "parts" | "gives">): PluginPart[] {
  const mine = new Set(pluginAccounts(plugin));
  const refs = new Set((plugin.gives ?? []).filter(gift => gift.type === "api").map(gift => gift.ref));
  return (plugin.parts ?? []).filter(part => mine.has(part) || (part.type === "connection" && part.owned === false && part.status === "added" && refs.has(part.ref)));
}

/** An account's health is known only when the provider supplies it. */
export function pluginAccountState(account: PluginPart): string {
  if (account.dead === true || account.healthy === false || account.status === "needs_you") return "Needs you";
  if (account.healthy === true || account.dead === false) return "Connected";
  return account.owned === false ? "Shared with you" : "Saved connection";
}

/** A real timestamp distinguishes otherwise identical account labels. */
function savedConnectionDate(account: PluginPart, accounts: readonly PluginPart[]): string | null {
  if (!account.created_at) return null;
  const date = new Date(account.created_at);
  if (Number.isNaN(date.getTime())) return null;
  const sameDay = accounts.some(other => other !== account && other.created_at && new Date(other.created_at).toDateString() === date.toDateString());
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", ...(sameDay ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } as const : {}) }).format(date);
}

export function pluginAccountDate(account: PluginPart, accounts: readonly PluginPart[]): string | null {
  return accounts.filter(part => part.name.trim().toLowerCase() === account.name.trim().toLowerCase()).length > 1 ? savedConnectionDate(account, accounts) : null;
}

export function pluginSavedConnectionTitle(account: PluginPart, accounts: readonly PluginPart[]): string {
  return savedConnectionDate(account, accounts) ?? "Saved connection";
}

/** The full identity used by menus and secondary account views. */
export function pluginAccountLabel(account: PluginPart, accounts: readonly PluginPart[]): string {
  const date = pluginAccountDate(account, accounts);
  return date ? `${account.name} · ${date}` : account.name;
}

export type PluginAccountIdentity = { key: string; name: string; accounts: PluginPart[] };

export function pluginAccountIdentities(plugin: Pick<Plugin, "parts" | "gives">): PluginAccountIdentity[] {
  const groups = new Map<string, PluginAccountIdentity>();
  for (const account of pluginAccountRows(plugin)) {
    const name = account.name.trim();
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name);
    const key = email ? `${account.owned ? "owned" : "shared"}:${name.toLowerCase()}` : `connection:${account.ref}`;
    const group = groups.get(key);
    if (group) group.accounts.push(account);
    else groups.set(key, { key, name: email ? name.toLowerCase() : account.name, accounts: [account] });
  }
  return [...groups.values()];
}

export function pluginAccountIdentityState(identity: PluginAccountIdentity): string {
  const states = identity.accounts.map(pluginAccountState);
  if (states.includes("Needs you")) return "Needs you";
  if (states.includes("Connected")) return "Connected";
  if (states.includes("Saved connection")) return "Saved connection";
  if (states.includes("Shared with you")) return "Shared with you";
  return "Needs you";
}

export function pluginAccountIdentityPurpose(identity: PluginAccountIdentity): string | null {
  const values = identity.accounts.map(account => (account as PluginPart & { when_to_use?: string | null }).when_to_use?.trim()).filter((value): value is string => Boolean(value));
  const purposes = [...new Set(values)];
  return purposes.length === 1 ? purposes[0] : null;
}

export function pluginAccountToReconnect(identity: PluginAccountIdentity): PluginPart | null {
  const broken = identity.accounts.filter(account => account.owned === true && pluginAccountState(account) === "Needs you");
  return broken.length === 1 ? broken[0] : null;
}

/** The words of meeting auto-join, the same on the web and the Mac. */
export const MEETING_AUTO_JOIN_COPY = {
  title: "Auto-join meetings",
  label: "Send a recorder to my meetings",
  what: "A recorder joins the video meetings on your calendar that your Mac isn't recording. It records video, audio and a transcript.",
  told: "Everyone in the call sees “AgentSky Notetaker”, and it says in the meeting chat that the meeting is being recorded.",
  where: "Notes and videos go to this workspace, where its members can open them. Each recording is billed to this workspace.",
  recorders: "Recorders",
  none: "No recorders in the next two days.",
  cancel: "Cancel",
  connect: "Connect a calendar first",
  failed: "That didn't work. Try again.",
  calendarFailed: "Your calendar could not be read",
  loading: "Loading recorders",
} as const;

/** One recorder as the API shows it. */
export type MeetingRecorder = { id: string; title: string | null; start: string; state: string; reason: string | null };

/** The setting as the API shows it. */
export type MeetingAutoJoin = { enabled: boolean; available: boolean; workspace: string | null; last_error: string | null; bookings: MeetingRecorder[] };

const RECORDER_STATES: Record<string, string> = {
  pending: "Will join",
  booked: "Joining",
  cancelled: "Cancelled",
  left: "Left the meeting",
  failed: "Could not join",
  skipped: "Not joining",
};

/** A recorder's state in a person's words. */
export function meetingRecorderState(recorder: Pick<MeetingRecorder, "state">): string {
  return RECORDER_STATES[recorder.state] ?? recorder.state;
}

/** Whether a recorder can still be withdrawn. */
export function meetingRecorderOpen(recorder: Pick<MeetingRecorder, "state">): boolean {
  return recorder.state === "pending" || recorder.state === "booked";
}


export const PLUGIN_VERSIONS_COPY = {
  title: "Versions",
  current: "Current",
  restore: "Restore",
  restoring: "Restoring…",
  loading: "Loading versions…",
  empty: "Versions will appear after the next plugin upgrade.",
  unnamed: "Saved version",
  retry: "Reload versions",
  tryAgain: "Try again",
  loadFailed: "Couldn't load versions.",
  restoreFailed: "Restoration could not be confirmed. Reload versions before trying again.",
  conflict: "This plugin changed elsewhere. Reload versions before choosing what to restore.",
  blocked: "A workspace admin blocked this plugin. Ask an admin before restoring a version.",
  unavailable: "Update AgentSky for Mac to manage saved versions.",
};

export function pluginVersionError(code: unknown, restoring: boolean): string {
  if (code === "revision_conflict") return PLUGIN_VERSIONS_COPY.conflict;
  if (code === "plugin_blocked") return PLUGIN_VERSIONS_COPY.blocked;
  return restoring ? PLUGIN_VERSIONS_COPY.restoreFailed : PLUGIN_VERSIONS_COPY.loadFailed;
}

/** The "Use in other agents" section of a plugin's details, on the web and the Mac. */
export const USE_IN_AGENTS_COPY = {
  title: "Use in other agents",
  note: "Every call goes through AgentSky with your API key, so this plugin's permissions and usage apply.",
  copied: "Copied. Run it in a terminal where sky is signed in.",
  failed: "Could not copy. Select the command and copy it.",
} as const;

/** One "Use in <platform>" button: what it says and the command it copies. */
export type UseInAgent = { target: PortableTarget; label: string; command: string };

/** The plugin id another platform exports, or null for one with nothing to export there. A core plugin exports
 *  itself; the Files view exports plugin:files and browser logins plugin:browser-use; bundles, skills, MCP servers,
 *  apps and tools export as GET /v1/plugins/{id}/export writes them. */
export function exportedPluginId(id: string): string | null {
  if (portablePlugin(id)) return id;
  if (id === "view:files") return "plugin:files";
  const source = parsePluginId(id)?.source;
  if (source === "browser") return "plugin:browser-use";
  return source === "bundle" || source === "skill" || source === "mcp" || source === "app" || source === "tool" ? id : null;
}

const USE_IN_STEP: Record<PortableTarget, (dir: string, core: boolean) => string> = {
  "claude-code": (dir) => `claude --plugin-dir ${dir}`,
  codex: (dir, core) => (core ? `cat ${dir}/codex-config.toml >> ~/.codex/config.toml` : "sky setup plugins"),
  grok: (dir, core) => (core ? `cat ${dir}/xai-remote-mcp.json` : "sky setup plugins"),
  mcp: (dir) => `cat ${dir}/mcp.json`,
};

/** The buttons a plugin's details offer: Use in Claude Code, Codex, Grok, and any MCP client, each copying the
 *  `sky plugins export` command that writes the platform's own package and the step that adds it. Empty for a plugin
 *  with nothing to export. */
export function useInAgents(plugin: { id: string }): UseInAgent[] {
  const id = exportedPluginId(plugin.id);
  if (!id) return [];
  const dir = `agentsky-${(id.slice(id.indexOf(":") + 1) || "plugin").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "plugin"}`;
  const labels: Record<PortableTarget, string> = { "claude-code": "Use in Claude Code", codex: "Use in Codex", grok: "Use in Grok", mcp: "Use in any MCP client" };
  return (Object.keys(labels) as PortableTarget[]).map((target) => ({
    target,
    label: labels[target],
    command: `sky plugins export ${id} --target ${target} --out ${dir} && ${USE_IN_STEP[target](dir, Boolean(portablePlugin(id)))}`,
  }));
}

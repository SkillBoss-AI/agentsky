// Shared Plugin wire types, identities and source capabilities for API, Web and Mac.
// Keep this module dependency-free so the Mac generator can embed it.
import type { ResolvedPluginView } from "./plugin-view";
import type { PreinstalledKind, PreinstalledState } from "./preinstalled-plugins";

/** Where a plugin comes from: the part of its id before the colon. */
export type PluginSource = "app" | "tool" | "chat" | "bundle" | "skill" | "mcp" | "mac" | "browser" | "view" | "harness" | "plugin";

/** What a plugin is for, as the chips on the Plugins page group it. */
export type PluginUse = "work_apps" | "search_data" | "create_media" | "message" | "this_mac" | "skills";

/** The person's relation to it: added and working, added but waiting on them, not added, or switched off. */
export type PluginStatus = "added" | "needs_you" | "available" | "off";

/** What using it costs, in one short phrase and the figures behind it. */
export type PluginPrice = {
  display: string;
  unit: "call" | "mtok" | "month" | null;
  amount: number | null;
  list_amount?: number | null;
  kind: "free" | "credits" | "plan" | "provider";
};

/** Who makes it. `logo` is an absolute URL to the provider's mark, or null (show the initial). */
export type PluginProvider = { id: string; name: string; domain: string | null; logo: string | null };

/** One thing a plugin gives agents. */
export type PluginGift = { type: "mcp" | "api" | "skill" | "channel" | "mac"; name: string; ref: string };

/** What kind of part a plugin is made of. */
export type PluginPartType = "connection" | "tool" | "mcp" | "skill" | "command" | "chat" | "routine" | "rule" | "mac" | "agent" | "view";

/**
 * One part of a plugin: a plugin is a bundle of parts. `status` is the part's own: added and working, waiting on a
 * person (a sign-in, a permission), paused (a routine installed off), or not there yet. A connection part with a
 * `category` (calendar, CRM, email) is satisfied by any connected app in that category.
 */
export type PluginPart = { type: PluginPartType; name: string; description?: string; when_to_use?: string | null; status: "added" | "needs_you" | "paused" | "available"; ref: string; category?: string; plugin_id?: string; healthy?: boolean; dead?: boolean; owned?: boolean; created_at?: string; pending?: boolean };

/** One thing an agent can use. */
export type Plugin = {
  /** `<source>:<key>`: app:gmail, tool:dataforseo.serp, chat:slack, bundle:notion, skill:<id>, mcp:<sha8 of url>, mac:meetings, browser:mine. */
  id: string;
  name: string;
  /** One line. */
  description: string;
  provider: PluginProvider;
  price: PluginPrice;
  status: PluginStatus;
  scope: "me" | "workspace";
  uses: PluginUse[];
  gives: PluginGift[];
  /** Everything it is made of, each with its own status. */
  parts: PluginPart[];
  requires: { plugin_id: string; reason: string }[];
  off_for: { agents: string[]; session?: boolean };
  /** The agents that declare they need this plugin (their `plugins`). Absent when none does. */
  needed_by?: { agents: string[] };
  /** What a person has to finish (OAuth, a macOS permission) before it works. */
  next?: { url?: string; steps?: string[] };
  /** One product offered by several sources: the other ids it answers to (`chat:slack` for `app:slack_v2`). */
  aliases?: string[];
  /** A custom MCP server's own facts: its address (query values hidden), the note people gave it, whether a token is
   *  saved, and the last check (ok, token_refused, needs_token, unverified, unreachable). */
  mcp?: { url: string; note: string | null; has_token: boolean; check: string | null };
  /** On a `skill:` plugin: the revision that opens it (null before its first), its lifecycle status
   *  (`active`, or `retired` after the daily review), and when it was created and last changed. */
  bundle?: { active_revision: string | null; version: string | null };
  /** Installed declarative views. Scope-bound values are supplied by the server. */
  contributions?: ResolvedPluginView[];
  skill?: {
    latest_revision_id: string | null; status: string; created_at: string; updated_at: string;
    /** Whose new sessions start with the skill: `everyone`'s, `you` because you added it, another `member`'s who added
     *  it, or `nobody`'s until it is attached. */
    audience?: "everyone" | "you" | "member" | "nobody";
    /** Whether the caller, an owner or admin, may add it for everyone now. */
    can_add_for_everyone?: boolean;
  };
  /** A pre-installed plugin (@agent/spec/preinstalled-plugins): what it contributes and the workspace's state of it.
   *  `enabled` is the official build's; `disabled` keeps it in Yours, off; `uninstalled` lists it in Discover. Either
   *  way nothing it made is deleted. `plugin_id` names the pre-installed member when a product lists it under another
   *  id (Slack's chat app `chat:slack` under `app:slack_v2`): its lifecycle is written by that id. `ships` is how it
   *  ships (core, preinstalled, optional); its tier, the authority it needs, is in `GET /permissions`. `export_only` is true while the plugin, or one it requires, is switched off
   *  or uninstalled: its data is kept and only its export operations answer. */
  preinstalled?: { kind: PreinstalledKind; state: PreinstalledState; plugin_id?: string; ships?: "core" | "preinstalled" | "optional"; export_only?: boolean };
};

/** A source that could not be read, so its absence is not mistaken for "none". */
export type PluginGap = { source: PluginSource; message: string };

/** The asked agent's and chat's own lists of what is off, answered with `agent_id` or `session_id`. */
export type PluginLayers = {
  agent?: { id: string; plugins_off: string[] };
  /** `plugins_on`: what this chat uses although its agent has it off. */
  session?: { id: string; agent_id: string | null; plugins_off: string[]; plugins_on?: string[]; agent_plugins_off: string[] };
};

/** The answer of `GET /v1/plugins?view=…`. */
export type PluginList = { data: Plugin[]; next_cursor: string | null; unavailable: PluginGap[]; layers?: PluginLayers };

/**
 * The agents that use a plugin: every saved agent of the workspace that has not switched it off. `all` is true when
 * none has; `agents` names the ones that use it.
 */
export type PluginUsedBy = { all: boolean; agents: { id: string; name: string }[] };

/** The answer of `GET /v1/plugins/{id}`. `used_by` is set once the workspace has the plugin. */
export type PluginDetail = Plugin & { unavailable: PluginGap[]; used_by?: PluginUsedBy };

/**
 * What the person's team workspaces hold of their app connections: each workspace that has other members and lets
 * members share apps, and which connection is shared with which workspace. A person with no such workspace has
 * none, and then no app's details offer to share.
 */
export type PluginShareState = {
  workspaces: { slug: string; name: string }[];
  shared: { connection_id: string; workspace: { slug: string } }[];
};

/** Who can use one account of an app in the workspace the person is in: only them, or that workspace too. `shared`
 *  lists the account's connections the workspace holds. */
export type PluginAccountShare = { workspace: { slug: string; name: string }; on: boolean; shared: string[] };

export const PLUGIN_SOURCES: readonly PluginSource[] = ["app", "tool", "chat", "bundle", "skill", "mcp", "mac", "browser", "view", "harness", "plugin"];
/** Every `use` a Plugin list can be narrowed to, `skills` included (the pages offer no chip for it). */
export const PLUGIN_USE_VALUES: readonly PluginUse[] = ["work_apps", "search_data", "create_media", "message", "this_mac", "skills"];

/** The source and key of a plugin id, or null when it is not one. */
export function parsePluginId(id: string): { source: PluginSource; key: string } | null {
  const at = id.indexOf(":");
  if (at <= 0 || at === id.length - 1) return null;
  const source = PLUGIN_SOURCES.find((known) => known === id.slice(0, at));
  return source ? { source, key: id.slice(at + 1) } : null;
}

/** Where a plugin is being switched: the workspace (Plugins page), one agent (its details) or one chat (the composer). */
export type PluginLayer = "workspace" | "agent" | "session";

/** An operation that not every plugin source supports. */
export type PluginOperation = "remove" | "off" | "share" | "call";

export type PluginRefusal = { code: string; message: string };

const NOT_SHAREABLE: PluginRefusal = { code: "not_shareable", message: "Only connected apps are shared this way. A browser login is shared from its browser, and anything else is available as it was added." };

const NOT_CALLABLE: PluginRefusal = { code: "not_callable", message: "Call a connected app or a declared action from an installed plugin. Tools run with POST /run." };

const BY_APP_ONLY = { share: NOT_SHAREABLE, call: NOT_CALLABLE };

/** What each source refuses, and why. A source and operation with no entry is supported. */
const PLUGIN_REFUSALS: Record<PluginSource, Partial<Record<PluginOperation, PluginRefusal>>> = {
  app: {},
  tool: BY_APP_ONLY,
  chat: BY_APP_ONLY,
  bundle: { share: NOT_SHAREABLE },
  skill: BY_APP_ONLY,
  mcp: BY_APP_ONLY,
  mac: {
    ...BY_APP_ONLY,
    remove: { code: "not_switchable", message: "A Mac feature is turned off on each Mac, in AgentSky for Mac › Plugins." },
    off: { code: "not_switchable", message: "A Mac feature is switched on or off on each Mac, in AgentSky for Mac › Plugins." },
  },
  browser: {
    ...BY_APP_ONLY,
    remove: { code: "not_switchable", message: "Remove a site's login from the browser it is saved in (DELETE /browser_profiles/{scope}/sites/{site})." },
    off: { code: "not_switchable", message: "A browser login follows the agent's browser choice: PATCH /agents/{id} browserProfile." },
  },
  view: {
    ...BY_APP_ONLY,
    off: { code: "not_switchable", message: "A right-panel view is on or off for the whole workspace: PATCH /plugins/{id} {enabled}." },
  },
  plugin: {
    ...BY_APP_ONLY,
    off: { code: "not_switchable", message: "A core capability is on or off for the whole workspace: PATCH /plugins/{id} {enabled}." },
  },
  harness: {
    ...BY_APP_ONLY,
    off: { code: "not_switchable", message: "An agent runs on the harness it was made with; a harness is on or off for the whole workspace: PATCH /plugins/{id} {enabled}." },
  },
};

/** Why a source refuses an operation, or undefined when it supports it. */
export function pluginRefusal(source: PluginSource, operation: PluginOperation): PluginRefusal | undefined {
  return PLUGIN_REFUSALS[source][operation];
}

/**
 * A product more than one source offers, such as Slack as a connected app and as a chat app. It is listed as one
 * plugin under its first id; every other id is an alias that still answers (details, off lists, its own add and
 * remove). The first id is the product's connection where a person can sign in to one, so connecting it from a card
 * is unchanged. A product whose connection takes no sign-in (Telegram, WhatsApp, LINE) leads with its chat app: a
 * first id that cannot connect would be offered as a connection and refused when pressed.
 */
export type PluginProduct = { key: string; name: string; ids: readonly string[] };

export const PLUGIN_PRODUCTS: readonly PluginProduct[] = [
  { key: "slack", name: "Slack", ids: ["app:slack_v2", "app:slack", "app:slack_bot", "chat:slack"] },
  { key: "telegram", name: "Telegram", ids: ["chat:telegram", "app:telegram_bot_api"] },
  { key: "discord", name: "Discord", ids: ["app:discord", "app:discord_bot", "chat:discord"] },
  { key: "whatsapp", name: "WhatsApp", ids: ["chat:whatsapp", "app:whatsapp_business"] },
  { key: "line", name: "LINE", ids: ["chat:line", "app:line_messaging_api"] },
  { key: "teams", name: "Microsoft Teams", ids: ["app:microsoft_teams", "chat:teams"] },
  { key: "lark", name: "Lark / Feishu", ids: ["chat:lark", "app:lark", "app:larksuite"] },
  { key: "wechat", name: "WeChat", ids: ["mac:wechat", "chat:wechat"] },
  { key: "github", name: "GitHub", ids: ["app:github", "tool:code-review"] },
  { key: "browser", name: "Web browser", ids: ["plugin:browser-use", "mac:browser"] },
  { key: "email", name: "Email", ids: ["plugin:email", "chat:email"] },
];

/** The product an id (its own or an alias) belongs to, or null. */
export function pluginProduct(id: string): PluginProduct | null {
  return PLUGIN_PRODUCTS.find((product) => product.ids.includes(id)) ?? null;
}

/** The id a plugin is listed under: a product's first id for any of its ids, else the id itself. */
export function canonicalPluginId(id: string): string {
  return pluginProduct(id)?.ids[0] ?? id;
}

/** Every id a plugin answers to: its own and its aliases. */
export function pluginIds(plugin: Pick<Plugin, "id" | "aliases">): string[] {
  return [plugin.id, ...(plugin.aliases ?? [])];
}

/** A kind of app a bundle names by category (`~~CRM`), and the connector apps that satisfy it. */
export type ConnectionCategory = { key: string; label: string; apps: readonly string[] };

/** The categories bundles name, keyed as their `~~placeholder` reads in lower case. Any one connected app satisfies one. */
export const CONNECTION_CATEGORIES: readonly ConnectionCategory[] = [
  { key: "crm", label: "CRM", apps: ["hubspot", "salesforce_rest_api", "pipedrive", "zoho_crm", "copper", "attio", "close", "monday"] },
  { key: "email", label: "Email", apps: ["gmail", "microsoft_outlook"] },
  { key: "calendar", label: "Calendar", apps: ["google_calendar", "microsoft_outlook_calendar", "calendly_v2"] },
  { key: "chat", label: "Chat", apps: ["slack_v2", "slack", "microsoft_teams", "discord"] },
  { key: "knowledge base", label: "Knowledge base", apps: ["notion", "confluence", "google_drive", "google_docs", "microsoft_onedrive", "box", "dropbox", "guru"] },
  { key: "project tracker", label: "Project tracker", apps: ["jira", "linear", "asana", "clickup", "trello", "monday", "basecamp", "wrike"] },
  { key: "conversation intelligence", label: "Conversation intelligence", apps: ["gong", "fireflies", "zoom", "fathom"] },
  { key: "data enrichment", label: "Data enrichment", apps: ["clay", "apollo_io", "zoominfo", "lusha", "crunchbase", "clearbit"] },
];

/** A category name or `~~placeholder` as a category key: lower case, without `~~`, backticks, `*` or extra spaces. */
export function categoryKey(text: string): string {
  return text.replace(/[`*\\]/g, "").trim().replace(/^~~/, "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** The known category a name or placeholder means, or null. */
export function connectionCategory(text: string): ConnectionCategory | null {
  const key = categoryKey(text);
  return CONNECTION_CATEGORIES.find((category) => category.key === key) ?? null;
}

/** Whether any connected app satisfies a category: one of the category's apps, or one of `also` (the apps the bundle
 *  itself named for it). */
export function categorySatisfied(category: string, connected: ReadonlySet<string>, also: readonly string[] = []): boolean {
  return [...(connectionCategory(category)?.apps ?? []), ...also].some((app) => connected.has(app));
}

/** Safe metadata for saved bundle activations. */
export type PluginVersion = { id: string; version: string | null; source: string; created_at: string };
export type PluginVersionHistory = { active_revision: string | null; revisions: PluginVersion[] };

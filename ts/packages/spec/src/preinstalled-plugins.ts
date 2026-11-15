// Pre-installed plugins: first-party capabilities that ship enabled in official builds and that a workspace enables,
// disables, uninstalls and installs again through the one Plugin contract. Only these manifests are open; the
// implementation behind each is closed. Keep this module free of imports: the Mac's Plugin model embeds it
// (desktop/ui/scripts/sync-web-plugins.js).

/** What a pre-installed plugin contributes. */
export type PreinstalledKind = "view" | "channel" | "harness" | "device" | "capability";

/**
 * How a plugin ships (`ships`). `core` and `preinstalled` are both installed and on in the official build and can be
 * uninstalled; a core plugin is one other plugins may name in `requires`, and the data group among them (files, memory,
 * db, search) has the full upload, query, export and send surface. `optional` is not installed until a workspace
 * installs it. This is not the plugin's `tier`, which is how much authority it needs.
 */
export type PreinstalledShipping = "core" | "preinstalled" | "optional";

export const PREINSTALLED_SHIPPING: readonly PreinstalledShipping[] = ["core", "preinstalled", "optional"];

/** A workspace's state of one pre-installed plugin. No stored state is `enabled`: that is the official build. */
export type PreinstalledState = "enabled" | "disabled" | "uninstalled";

export const PREINSTALLED_STATES: readonly PreinstalledState[] = ["enabled", "disabled", "uninstalled"];

/** The manifest contract this catalog is written against. A host refuses a manifest of a contract it does not know. */
export const PREINSTALLED_CONTRACT = 1;

/**
 * One pre-installed plugin's manifest. `id` is its Plugin id (`view:story`, `chat:slack`). A view plugin names the
 * display-map views it contributes (`views`, the ids of `view.<id>` in ts/packages/uikit-components/src/display-map.ts)
 * and the `show` kinds that open them (`shows`, from @agent/spec/session-show); the right panel's host lays those views
 * out in its places and leaves them out while the workspace has the plugin disabled or uninstalled. The manifest is
 * the format the third-party view host loads too: `views` are host-rendered first-party renderers, so it carries no
 * document of its own.
 *
 * A channel plugin is one chat app's adapter (`chat:<platform>`): `platform` is the channel service's platform key. Its
 * implementation is compiled into the channel service; a workspace installs and enables it per workspace here, and
 * `killSwitch`, when set, is the deployment's environment switch that still turns the adapter off for every workspace
 * (a platform whose switch is off is not offered at all). A platform without one is gated only by its deployment
 * credentials.
 *
 * A harness plugin is one harness adapter (`harness:<agent type>`): `agentType` is the agent type agents and sessions
 * name. The catalog is declared in `harness-catalog.json` beside this file, as the ACP runtime declares its adapters in
 * catalog.json; a test holds the two equal. Switched off or uninstalled, a workspace creates no new agent or session on
 * it (409 plugin_off); sessions already running keep going.
 *
 * A device plugin runs on the person's own device and may have a cloud half. Meetings (`mac:meetings`) is the Mac's
 * Meetings device plugin (`devicePlugin`, loaded through the Mac's device-plugin contract as `capability`) and the
 * cloud notetaker (`members`: the `tool:recall.meeting-record` group and the meeting auto-join it drives), one
 * plugin with one lifecycle: switched off or uninstalled, the cloud notetaker takes no new meeting. Computer history
 * (`mac:computer-history`) is the Mac's activity timeline; its cloud half is the timeline and digest tools (`tools`),
 * which refuse to read while the workspace has it off.
 *
 * A capability plugin (`plugin:<key>`) is a first-party capability served by the platform's own routes: the data group
 * (`plugin:files` with Storage, `plugin:memory`, `plugin:db`, `plugin:search`), Artifacts and the agent's browser.
 * `owns` are the prefixes of the operation ids it owns on the operation table (`file.` owns `file.list`) and
 * `exports` the ids among them that read its data out. Every operation it owns is within its `tier`. While a workspace has it switched off or uninstalled, every
 * operation it owns answers 409 plugin_off except its exports: its data is kept and can only be exported, and
 * installing it again restores every operation.
 *
 * `requires` names the plugins this one cannot work without (Artifacts stores its bytes in Files). While a required
 * plugin is off or uninstalled, this one is export-only too; uninstalling a plugin others require lists them first
 * (409 dependents_affected) until the caller confirms.
 *
 * This is what a catalog entry writes down. The manifest a host reads ({@link PreinstalledManifest}) adds `builtin` and
 * `parts`, which {@link manifestOf} reads off these fields, so neither is stated a second time.
 */
export type PreinstalledDeclaration = {
  id: string;
  kind: PreinstalledKind;
  /**
   * The most authority anything the plugin declares needs, lowest first: `read`, `write`, `device`, `trust` (the
   * table's tiers, `Tier` in @agent/spec/operations). What an agent may do with the plugin without asking follows it:
   * `read` and `write` run, `device` and `trust` ask the person first. Its places, tools and operations, the ones it
   * calls and the ones it owns, may not need more (`plugin-tier.ts` checks, and a test holds every manifest here to it).
   * The one definition of a plugin's permission level: the catalog search reports it.
   */
  tier: "read" | "write" | "device" | "trust";
  /** How it ships: see {@link PreinstalledShipping}. */
  ships: PreinstalledShipping;
  /** The operation-table ids it calls (its cloud half), each within `tier`. */
  operations?: readonly string[];
  /** The platform MCP tools it gives an agent, each within `tier`. */
  tools?: readonly string[];
  contract: typeof PREINSTALLED_CONTRACT;
  name: string;
  description: string;
  views?: readonly string[];
  shows?: readonly string[];
  platform?: string;
  killSwitch?: string;
  agentType?: string;
  /** Who makes a harness, as a provider registry key (`anthropic`); absent when the harness is its own maker. */
  maker?: string;
  devicePlugin?: string;
  capability?: string;
  members?: readonly string[];
  requires?: readonly string[];
  /** The prefixes of the operation ids a capability plugin owns (`file.` owns `file.list`). */
  owns?: readonly string[];
  exports?: readonly string[];
};

/** The six kinds of part a plugin can provide. A plugin provides one or more; nothing else is a part. */
export const PLUGIN_PART_KINDS = ["operations", "views", "channels", "modelSources", "machines", "engines"] as const;
export type PluginPartKind = (typeof PLUGIN_PART_KINDS)[number];

/**
 * The parts one plugin provides, by kind; a kind it does not provide is empty.
 * - `operations`: capabilities people and agents call, as operation-table ids (`meeting_auto_join.set`), or a prefix
 *   with `*` for every operation the plugin owns under it (`file.*`).
 * - `views`: display-map view ids (`task-story`), each shown in the place that view declares.
 * - `channels`: channel-service platform keys (`slack`).
 * - `modelSources`: what provides tokens. `machines`: what provides CPU. No pre-installed plugin provides either yet.
 * - `engines`: agent types (`codex`), the programs that drive an agent.
 */
export type PluginParts = Readonly<Record<PluginPartKind, readonly string[]>>;

/**
 * One plugin's manifest as a host reads it: what the catalog declares, with `builtin` (we made it and it is on in the
 * official build, so true for all but an `optional` one; a plugin someone else wrote is never built in) and the
 * `parts` it provides. A built-in plugin follows the same rules as any other.
 */
export type PreinstalledManifest = PreinstalledDeclaration & { builtin: boolean; parts: PluginParts };

/**
 * The parts a declaration amounts to, read off the fields that already say it: the operations it calls and the
 * prefixes it owns, its views, its chat platform and its agent type. The one place a part is derived.
 */
export function pluginParts(declared: Pick<PreinstalledDeclaration, "operations" | "owns" | "views" | "platform" | "agentType">): PluginParts {
  return {
    operations: [...(declared.operations ?? []), ...(declared.owns ?? []).map((prefix) => `${prefix}*`)],
    views: [...(declared.views ?? [])],
    channels: declared.platform ? [declared.platform] : [],
    modelSources: [],
    machines: [],
    engines: declared.agentType ? [declared.agentType] : [],
  };
}

/** The manifest of a declaration: the same fields, with `builtin` and `parts` filled in. */
export function manifestOf(declared: PreinstalledDeclaration): PreinstalledManifest {
  return { ...declared, builtin: declared.ships !== "optional", parts: pluginParts(declared) };
}

const view = (key: string, name: string, description: string, views: readonly string[], shows: readonly string[]): PreinstalledDeclaration =>
  ({ id: `view:${key}`, kind: "view", tier: "read", contract: PREINSTALLED_CONTRACT, ships: "preinstalled", name, description, views, shows });

const channel = (platform: string, name: string, description: string, killSwitch?: string): PreinstalledDeclaration =>
  ({ id: `chat:${platform}`, kind: "channel", tier: "write", contract: PREINSTALLED_CONTRACT, ships: "core", name, description, platform, ...(killSwitch ? { killSwitch } : {}) });

/** The harnesses that run catalog models, as `harness-catalog.json` declares them (`CATALOG_HARNESSES` in
 *  @agent/spec reads this list). */
export const HARNESS_AGENT_TYPES = ["pi", "hermes", "openclaw", "opencode", "claude_code", "codex", "dsh", "kimi_code"] as const;

const harness = (agentType: (typeof HARNESS_AGENT_TYPES)[number], name: string, description: string, maker?: string): PreinstalledDeclaration =>
  ({ id: `harness:${agentType}`, kind: "harness", tier: "write", contract: PREINSTALLED_CONTRACT, ships: "preinstalled", name, description, agentType, ...(maker ? { maker } : {}) });

type CapabilityFields = Pick<PreinstalledDeclaration, "requires" | "owns" | "exports">;

const core = (key: string, tier: PreinstalledDeclaration["tier"], name: string, description: string, fields: CapabilityFields = {}): PreinstalledDeclaration =>
  ({ id: `plugin:${key}`, kind: "capability", tier, contract: PREINSTALLED_CONTRACT, ships: "core", name, description, ...fields });

/** The plugin every kind of work record follows: switched off or uninstalled in a workspace, nothing new is recorded there. */
export const TASK_COLLECTION_PLUGIN_ID = "plugin:task-collection";

const DECLARED: readonly PreinstalledDeclaration[] = [
  core("files", "write", "Files & storage", "The workspace's files and the storage that holds them: upload, search, export and share.", { owns: ["file.", "session.runtime.saveAsset", "session.runtime.writeTaskFile", "session.runtime.readAsset", "session.runtime.readTaskFile", "session.runtime.listTaskFiles"], exports: ["file.export", "session.runtime.readAsset", "session.runtime.readTaskFile", "session.runtime.listTaskFiles"] }),
  core("memory", "write", "Memory", "What your agents remember between chats.", { owns: ["memory_store.", "memory.", "memory_version.", "session.runtime.readMemoryStore", "session.runtime.writeMemoryStore"], exports: ["memory_store.export"] }),
  core("db", "write", "Database", "The workspace's database for agents and artifact pages.", { owns: ["db."], exports: ["db.export"] }),
  core("search", "read", "Workspace search", "Search across the workspace's chats, files, memory and notes.", { owns: ["session.runtime.grepContext", "session.runtime.readPersonalContext"] }),
  core("artifacts", "write", "Artifacts", "The pages, documents and sites your agents publish.", { requires: ["plugin:files"], owns: ["artifact.", "site.", "session.runtime.publishArtifact", "library.artifacts."], exports: ["artifact.bundle.export", "library.artifacts.list", "library.artifacts.thumbnail"] }),
  core("browser-use", "write", "Web browser", "A browser your agents drive, with the logins you gave it.", { owns: ["session.browser.", "session.browser_handoff.", "browser_profile.", "session.runtime.driveBrowser", "session.runtime.handOffBrowser", "session.runtime.askBrowserTakeover", "session.runtime.finishBrowserTakeover"], exports: ["session.browser.read", "session.browser.stop", "session.browser.hand_back", "browser_profile.site.remove", "session.runtime.finishBrowserTakeover"] }),
  core("email", "write", "Send email", "Your agents send email from the workspace's address and read what they sent.", { owns: ["email.", "session.runtime.sendEmail"], exports: ["email.list"] }),
  core("signing", "write", "E-signature", "Your agents send documents for signature and track who has signed.", { owns: ["signing."], exports: ["signing.list", "signing.read", "signing.document"] }),
  { id: TASK_COLLECTION_PLUGIN_ID, kind: "capability", tier: "write", contract: PREINSTALLED_CONTRACT, ships: "preinstalled", tools: ["list_reflection_proposals", "decide_reflection_proposal", "rollback_reflection_proposal"], exports: ["tool.list_reflection_proposals", "tool.rollback_reflection_proposal"], name: "Task collection", description: "Keeps a record of how your agents' work went. After a task that took corrections, it shows you the standards it learned from them and keeps the ones you agree to." },
  { id: "mac:computer-use", kind: "device", tier: "device", contract: PREINSTALLED_CONTRACT, ships: "core", name: "Computer use", description: "Agents see and click on your Mac", devicePlugin: "computer-use" },
  view("story", "Story", "What happened in a chat, step by step, in the right panel.", ["task-story"], ["story"]),
  view("background-tasks", "Background tasks", "The helpers an agent started and where each one stands.", ["subagents"], ["background_tasks"]),
  view("status", "Status board", "The status an agent keeps for a chat's work.", ["status-update"], ["status_update"]),
  view("code", "Code", "The code, its changes, the repository and the pull request's review.", ["code", "diffstat", "git", "pr"], ["changes", "pull_request"]),
  { ...view("files", "Chat files", "The chat's folder and the files shared with it.", ["files", "task-files"], ["files"]), requires: ["plugin:files"] },
  channel("slack", "Slack", "Talk to your agents in Slack."),
  channel("discord", "Discord", "Talk to your agents in Discord."),
  channel("telegram", "Telegram", "Talk to your agents in Telegram."),
  channel("whatsapp", "WhatsApp", "Talk to your agents in WhatsApp."),
  channel("imessage", "iMessage", "Talk to your agents in iMessage."),
  channel("email", "Email", "Talk to your agents by email.", "EMAIL_CHANNEL_ENABLED"),
  channel("lark", "Lark / Feishu", "Talk to your agents in Lark or Feishu.", "LARK_CHANNEL_ENABLED"),
  channel("teams", "Microsoft Teams", "Talk to your agents in Microsoft Teams.", "CHANNEL_BYO_TEAMS_ENABLED"),
  channel("line", "LINE", "Talk to your agents in LINE through your Official Account.", "LINE_CHANNEL_ENABLED"),
  channel("x", "X", "Talk to your agents on X.", "CHANNEL_BYO_X_ENABLED"),
  channel("buzz", "Buzz", "Talk to your agents in Buzz.", "BUZZ_CHANNEL_ENABLED"),
  channel("gchat", "Google Chat", "Talk to your agents in Google Chat through your own Chat app.", "GCHAT_CHANNEL_ENABLED"),
  harness("pi", "pi", "Minimal, fast coding agent with live steering. Works with any model."),
  harness("hermes", "Hermes", "Nous Research's general-purpose agent. Works with any model. Start here if unsure.", "nous-research"),
  harness("openclaw", "OpenClaw", "Always-on, autonomous agent for long-running goals."),
  harness("opencode", "opencode", "The open-source coding agent with live steering. Works with any model."),
  harness("claude_code", "Claude Code", "Great for coding and file work. Uses Claude models.", "anthropic"),
  harness("codex", "Codex", "OpenAI's coding agent. Works with GPT, Claude, DeepSeek, Kimi, GLM and Grok.", "openai"),
  harness("dsh", "DeepSeek Harness", "DeepSeek's first-party coding agent. Uses DeepSeek models.", "deepseek"),
  harness("kimi_code", "Kimi Code", "Moonshot's first-party coding agent. Works with any model.", "moonshot"),
  { id: "mac:meetings", kind: "device", tier: "device", contract: PREINSTALLED_CONTRACT, ships: "preinstalled", owns: ["meeting_auto_join."], exports: ["meeting_auto_join.read", "meeting_auto_join.cancel_recorder", "meeting_auto_join.live_end"], tools: ["cancel_meeting_recorder"], name: "Meetings", description: "Notes for every call", devicePlugin: "meetings", capability: "meetings.notes@1", members: ["tool:recall.meeting-record"] },
  { id: "mac:computer-history", kind: "device", tier: "device", contract: PREINSTALLED_CONTRACT, ships: "preinstalled", owns: ["digest."], exports: ["tool.read_timeline_pause", "tool.pause_timeline", "tool.resume_timeline"], tools: ["read_timeline_day", "read_work_digest", "read_timeline_pause", "pause_timeline", "resume_timeline"], name: "Computer history", description: "Agents recall what you worked on" },
];

/** Every pre-installed plugin, in the order the Plugins page lists them. */
export const PREINSTALLED_PLUGINS: readonly PreinstalledManifest[] = DECLARED.map(manifestOf);

/** The manifest of a pre-installed plugin, by its Plugin id, or null. */
export function preinstalledManifest(id: string): PreinstalledManifest | null {
  return PREINSTALLED_PLUGINS.find((plugin) => plugin.id === id) ?? null;
}

/** A plugin's state in a workspace's stored states: no row is the official build's `enabled`. */
export function preinstalledState(states: Readonly<Record<string, PreinstalledState | undefined>>, id: string): PreinstalledState {
  return states[id] ?? "enabled";
}

/** Every pre-installed plugin that cannot work without `id`, directly or through another, in catalog order. */
export function dependentsOf(id: string): PreinstalledManifest[] {
  const found = new Set<string>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const plugin of PREINSTALLED_PLUGINS) {
      if (!found.has(plugin.id) && plugin.requires?.some((required) => found.has(required))) {
        found.add(plugin.id);
        grew = true;
      }
    }
  }
  return PREINSTALLED_PLUGINS.filter((plugin) => plugin.id !== id && found.has(plugin.id));
}

/** `id` and every plugin it requires, directly or through another: the plugins that must all be on for it to work. */
export function requiredBy(id: string): string[] {
  const out: string[] = [];
  const visit = (next: string) => {
    if (out.includes(next)) return;
    out.push(next);
    for (const required of preinstalledManifest(next)?.requires ?? []) visit(required);
  };
  visit(id);
  return out;
}

/**
 * The pre-installed plugin that owns an operation of the operation table, or null: the one whose `owns` prefixes it
 * (`file.list` is Files'), else, for an MCP tool's row (`tool.<name>`), the one that lists the tool in `tools`
 * (`tool.read_timeline_day` is Computer history's).
 */
export function pluginOfOperation(operationId: string): PreinstalledManifest | null {
  const owner = PREINSTALLED_PLUGINS.find((plugin) => plugin.owns?.some((prefix) => operationId.startsWith(prefix)));
  if (owner || !operationId.startsWith("tool.")) return owner ?? null;
  const tool = operationId.slice("tool.".length);
  return PREINSTALLED_PLUGINS.find((plugin) => plugin.tools?.includes(tool)) ?? null;
}

/** Whether an operation is one of its plugin's exports: the only operations left while the plugin is not on. */
export function isExportOperation(operationId: string): boolean {
  return pluginOfOperation(operationId)?.exports?.includes(operationId) ?? false;
}

/**
 * The first of `pluginId` and the plugins it requires that a workspace's stored states (`PreinstalledPluginState`
 * rows, by plugin id) have switched off or uninstalled, with that state; null while all are on. Every service that
 * reads the rows decides with this.
 */
export function offRequirement(pluginId: string, stored: Readonly<Record<string, string | undefined>>): { id: string; state: "disabled" | "uninstalled" } | null {
  for (const id of requiredBy(pluginId)) {
    const state = stored[id];
    if (state === "disabled" || state === "uninstalled") return { id, state };
  }
  return null;
}

/**
 * The words of every 409 `plugin_off` a pre-installed plugin answers while it, or a plugin it requires (`off`), is
 * switched off or uninstalled in the workspace: what is off, that its data is kept and what still exports it, and how
 * a workspace admin restores it.
 */
export function preinstalledOffMessage(pluginId: string, off: { id: string; state: "disabled" | "uninstalled" }): string {
  const plugin = preinstalledManifest(pluginId);
  const offPlugin = preinstalledManifest(off.id);
  const name = plugin?.name ?? pluginId;
  const how = off.state === "disabled" ? "switched off" : "not installed";
  const exports = plugin?.exports?.length ? ` Its data is kept and can still be exported (${plugin.exports.join(", ")}).` : " Its data is kept.";
  const why = off.id === pluginId ? `${name} is ${how} in this workspace.` : `${name} needs ${offPlugin?.name ?? off.id}, which is ${how} in this workspace.`;
  return `${why}${exports} A workspace admin restores it with POST /plugins/${off.id}/add.`;
}

/** The channel plugin of a channel-service platform key (`slack`, `SLACK`), or null for one that is not a plugin. */
export function channelPlugin(platform: string): PreinstalledManifest | null {
  const key = platform.toLowerCase();
  return PREINSTALLED_PLUGINS.find((plugin) => plugin.kind === "channel" && plugin.platform === key) ?? null;
}

/** The harness plugin of an agent type (`codex`), or null for one that is not a plugin (an ACP harness, Jev, a
 *  workspace harness). */
export function harnessPlugin(agentType: string): PreinstalledManifest | null {
  return PREINSTALLED_PLUGINS.find((plugin) => plugin.kind === "harness" && plugin.agentType === agentType) ?? null;
}

/** The closed device plugins the Mac installs by package (`GET /plugins/{id}/device-package`), each with the platform
 *  plugin id whose workspace state governs it. Meetings and computer use are pre-installed plugins of their own; the
 *  browser-use package is the Web browser's Mac half (its part `mac:browser`), so the Web browser's state governs it. */
export const DEVICE_PACKAGES: Readonly<Record<string, string>> = { meetings: "mac:meetings", "computer-use": "mac:computer-use", "browser-use": "plugin:browser-use" };

/** The pre-installed plugin a member id belongs to (`tool:recall.meeting-record` is Meetings'), or the plugin itself. */
export function preinstalledOf(id: string): PreinstalledManifest | null {
  return PREINSTALLED_PLUGINS.find((plugin) => plugin.id === id || plugin.members?.includes(id)) ?? null;
}

/** The view plugin a `show` kind opens a view of, or null for a kind the host itself shows (an artifact, the browser). */
export function viewPluginOfShow(kind: string): PreinstalledManifest | null {
  return PREINSTALLED_PLUGINS.find((plugin) => plugin.kind === "view" && plugin.shows?.includes(kind)) ?? null;
}

/**
 * The display-map views the right panel leaves out: every view of a view plugin that is not enabled. `enabled` is the
 * ids of the view plugins the workspace has enabled, or null while that is not known, which hides nothing, so a
 * failed read keeps the official panel.
 */
export function viewsOff(enabled: readonly string[] | null): string[] {
  if (enabled === null) return [];
  return PREINSTALLED_PLUGINS.filter((plugin) => plugin.kind === "view" && !enabled.includes(plugin.id)).flatMap((plugin) => [...(plugin.views ?? [])]);
}


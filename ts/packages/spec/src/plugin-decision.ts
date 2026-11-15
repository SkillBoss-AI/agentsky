/**
 * The one decision about a plugin, as a pure function over two shapes: the stores it lives in today, and the PLUGIN
 * rows of `PolicyRule` a backfill would write. `pluginRulesFromStores` converts one to the other, so a test can show
 * that the decision does not change.
 *
 * The stores: `AgentSpec.pluginsOff` (an agent's off list), session `metadata.pluginsOff` and `pluginsOn` (one chat's
 * own off list and its exceptions to the agent's), `Environment.tools.disabled` (env-scoped tools off until asked, and
 * every costly tool when there is no environment at all), CAPABILITY `PolicyRule` rows and `AgentSpecPolicyMap`, the
 * person's `home.rules`, and the workspace's `PluginPolicy`.
 *
 * Off is not deny. An agent's or a chat's off asks the person to switch it on, and an environment's off asks to enable
 * it; `on_exception` loosens an agent's off for one chat, which a most-restrictive merge across layers cannot express.
 * Order matches the gates: an uninstalled or disabled pack, then blocked, then off, then the environment, then the
 * capability and person rules.
 */
import { agentOffInChat, capabilityOffId, effectivePluginsOff, isChatOff, isPluginOff, pluginsOffList, sessionPluginsOff, sessionPluginsOn } from "./plugins-off";

export const PLUGIN_RULE_ACTIONS = ["allow", "ask", "deny", "deny_writes", "off", "on_exception", "ask_to_enable"] as const;
export type PluginRuleAction = (typeof PLUGIN_RULE_ACTIONS)[number];

export const PLUGIN_RULE_SUBJECTS = ["workspace", "person", "agent", "environment", "session"] as const;
export type PluginRuleSubject = (typeof PLUGIN_RULE_SUBJECTS)[number];

/** One subject's PLUGIN rule: `{ "<plugin id>": action }`. */
export type PluginRule = { subject: PluginRuleSubject; config: Record<string, PluginRuleAction> };

export type PluginDecisionSource =
  | "plugin_uninstalled" | "plugin_disabled"
  | "workspace_blocked" | "agent_off" | "session_off" | "chat_off" | "environment" | "capability_rule" | "person_rule" | "default";

/**
 * Whether the plugin pack an id belongs to (`bundle:<name>`) is installed and switched on in the session's workspace:
 * `missing` once it is uninstalled, `disabled` while it is switched off. Null or absent for an id that is not a pack's.
 * Either refusal holds on every layer, the off-only read included, so a session that started before the change is
 * refused on its next call.
 */
export type PluginInstallState = "enabled" | "disabled" | "missing";

/** What is decided about one plugin for one session. */
export type PluginDecision = {
  decision: "allow" | "ask" | "deny";
  source: PluginDecisionSource;
  /** For an ask, why: switched off for the agent or chat, or an environment's tool waiting to be enabled. */
  need?: "off" | "ask_to_enable";
  /** The list entry that decided it (`tool:exa.web`, `app:*`). */
  matched?: string;
};

export type PluginDecisionOptions = {
  /** The HTTP method of a connected-app call: a person's "writes only" rule leaves reads alone. */
  method?: string;
  /** Read only the agent and chat off lists, for a gate that reads the rest after its own reservation. */
  layers?: "off" | "all";
};

/** The stores a plugin decision reads today. */
export type PluginStores = {
  blocked: boolean;
  agentPluginsOff: unknown;
  sessionMetadata: unknown;
  /** Env-scoped capability ids this session's environment has off. */
  environmentDisabled: readonly string[];
  /** The session has no environment, so `environmentDisabled` is the costly-tools default rather than a row. */
  environmentIsFallback: boolean;
  /** What the capability's own layers (policy map, workspace and session rules) say, read by the caller. */
  capabilityVerdict: "allow" | "ask" | "deny";
  /** Enabled CAPABILITY rule configs and the agent's policy map, by layer: what the backfill converts. */
  capabilityLayers: { workspace: readonly Record<string, string>[]; agent: Record<string, string>; session: readonly Record<string, string>[] };
  personDenies: readonly { app: string; writesOnly: boolean }[];
  install?: PluginInstallState | null;
};

const ALLOW: PluginDecision = { decision: "allow", source: "default" };

function installDecision(install: PluginInstallState | null | undefined, pluginId: string): PluginDecision | null {
  if (install === "missing") return { decision: "deny", source: "plugin_uninstalled", matched: pluginId };
  if (install === "disabled") return { decision: "deny", source: "plugin_disabled", matched: pluginId };
  return null;
}

function sourceOf(pluginId: string): { source: string; key: string } {
  const at = pluginId.indexOf(":");
  return at < 0 ? { source: pluginId, key: "" } : { source: pluginId.slice(0, at), key: pluginId.slice(at + 1) };
}

/** Whether the off list holds this plugin, and the entry that did. A capability id counts its group's entry too. */
function offEntry(off: readonly string[], pluginId: string, source: string, key: string): string | null {
  if (source === "tool") {
    const byCapability = capabilityOffId(off, key);
    if (byCapability) return byCapability;
  }
  return isPluginOff(off, pluginId) ? pluginId : null;
}

function offDecision(off: readonly string[], sessionOff: readonly string[], pluginId: string, source: string, key: string): PluginDecision | null {
  if (source === "chat") return isChatOff(off, key) ? { decision: "deny", source: "chat_off", matched: pluginId } : null;
  const matched = offEntry(off, pluginId, source, key);
  if (!matched) return null;
  const session = sessionOff.includes(matched) || offEntry(sessionOff, pluginId, source, key) !== null;
  return { decision: "ask", source: session ? "session_off" : "agent_off", need: "off", matched };
}

function environmentDisabledDecision(disabled: readonly string[], pluginId: string, key: string): PluginDecision | null {
  return disabled.includes(key) ? { decision: "ask", source: "environment", need: "ask_to_enable", matched: pluginId } : null;
}

function personDeny(denies: readonly { app: string; writesOnly: boolean }[], key: string, method: string | undefined): PluginDecision | null {
  const reading = method !== undefined && ["GET", "HEAD"].includes(method.toUpperCase());
  const hit = denies.find((rule) => rule.app === key && !(rule.writesOnly && reading));
  return hit ? { decision: "deny", source: "person_rule", matched: `app:${key}` } : null;
}

/** The decision from today's stores. This is the source of truth while the rule store's flag is off. */
export function decideFromStores(stores: PluginStores, pluginId: string, options: PluginDecisionOptions = {}): PluginDecision {
  const installed = installDecision(stores.install, pluginId);
  if (installed) return installed;
  const { source, key } = sourceOf(pluginId);
  const off = effectivePluginsOff(stores.agentPluginsOff, stores.sessionMetadata);
  const switched = offDecision(off, sessionPluginsOff(stores.sessionMetadata), pluginId, source, key);
  if (options.layers === "off") return switched ?? ALLOW;
  if (stores.blocked) return { decision: "deny", source: "workspace_blocked", matched: pluginId };
  if (switched) return switched;
  if (source === "tool") {
    const environment = environmentDisabledDecision(stores.environmentDisabled, pluginId, key);
    if (environment) return environment;
    if (stores.capabilityVerdict !== "allow") return { decision: stores.capabilityVerdict, source: "capability_rule", matched: pluginId };
  }
  if (source === "app") return personDeny(stores.personDenies, key, options.method) ?? ALLOW;
  return ALLOW;
}

const CAPABILITY_ACTION: Record<string, PluginRuleAction> = { allow: "allow", ask: "ask", deny: "deny", always_allow: "allow", always_ask: "ask", auto: "ask" };

function capabilityRule(config: Record<string, string>): Record<string, PluginRuleAction> {
  const out: Record<string, PluginRuleAction> = {};
  for (const [capability, value] of Object.entries(config)) if (CAPABILITY_ACTION[value]) out[`tool:${capability}`] = CAPABILITY_ACTION[value]!;
  return out;
}

/** What a backfill writes for these stores. Workspace `PluginPolicy` stays its own table; the blocked flag is not a rule. */
export function pluginRulesFromStores(stores: PluginStores): PluginRule[] {
  const rules: PluginRule[] = [];
  const add = (subject: PluginRuleSubject, config: Record<string, PluginRuleAction>) => {
    if (Object.keys(config).length) rules.push({ subject, config });
  };
  // A list entry and a capability action on the same plugin are separate rows of the subject: one key cannot hold both,
  // and an exception that loosens the off list must not loosen a deny.
  add("agent", Object.fromEntries(pluginsOffList(stores.agentPluginsOff).map((id) => [id, "off" as const])));
  add("agent", capabilityRule(stores.capabilityLayers.agent));
  // Each list is its own row: a chat can name a plugin both ways, and one key could not hold both. The list decides as
  // `effectivePluginsOff` does: the chat's own off is applied after its exception.
  add("session", Object.fromEntries(sessionPluginsOn(stores.sessionMetadata).map((id) => [id, "on_exception" as const])));
  add("session", Object.fromEntries(sessionPluginsOff(stores.sessionMetadata).map((id) => [id, "off" as const])));
  for (const config of stores.capabilityLayers.session) add("session", capabilityRule(config));
  for (const config of stores.capabilityLayers.workspace) add("workspace", capabilityRule(config));
  if (!stores.environmentIsFallback && stores.environmentDisabled.length) {
    rules.push({ subject: "environment", config: Object.fromEntries(stores.environmentDisabled.map((id) => [`tool:${id}`, "ask_to_enable" as const])) });
  }
  if (stores.personDenies.length) {
    rules.push({ subject: "person", config: Object.fromEntries(stores.personDenies.map((rule) => [`app:${rule.app}`, rule.writesOnly ? "deny_writes" as const : "deny" as const])) });
  }
  return rules;
}

const PRECEDENCE: Record<string, number> = { allow: 0, ask: 1, deny: 2 };

function capabilityVerdictFromRules(rules: readonly PluginRule[], pluginId: string): "allow" | "ask" | "deny" {
  let winner: "allow" | "ask" | "deny" = "allow";
  for (const rule of rules) {
    if (rule.subject === "person") continue;
    const action = rule.config[pluginId];
    if ((action === "allow" || action === "ask" || action === "deny") && PRECEDENCE[action]! > PRECEDENCE[winner]!) winner = action;
  }
  return winner;
}

function offLists(rules: readonly PluginRule[]): { agentOff: string[]; sessionOff: string[]; sessionOn: string[] } {
  const entries = (subject: PluginRuleSubject, action: PluginRuleAction) =>
    rules.filter((rule) => rule.subject === subject).flatMap((rule) => Object.entries(rule.config).filter(([, value]) => value === action).map(([id]) => id));
  return { agentOff: entries("agent", "off"), sessionOff: entries("session", "off"), sessionOn: entries("session", "on_exception") };
}

export type PluginRuleContext = {
  blocked: boolean;
  /** The costly tools off by default when the session has no environment row, or null when it has one. */
  environmentFallback: readonly string[] | null;
  install?: PluginInstallState | null;
};

/** The decision from PLUGIN rules, once they hold what the stores hold. */
export function decideFromRules(rules: readonly PluginRule[], context: PluginRuleContext, pluginId: string, options: PluginDecisionOptions = {}): PluginDecision {
  const installed = installDecision(context.install, pluginId);
  if (installed) return installed;
  const { source, key } = sourceOf(pluginId);
  const { agentOff, sessionOff, sessionOn } = offLists(rules);
  const off = [...new Set([...agentOffInChat(agentOff, sessionOn), ...sessionOff])];
  const switched = offDecision(off, sessionOff, pluginId, source, key);
  if (options.layers === "off") return switched ?? ALLOW;
  if (context.blocked) return { decision: "deny", source: "workspace_blocked", matched: pluginId };
  if (switched) return switched;
  if (source === "tool") {
    const environmentRules = rules.filter((rule) => rule.subject === "environment");
    const disabled = context.environmentFallback ?? environmentRules.flatMap((rule) => Object.keys(rule.config).filter((id) => rule.config[id] === "ask_to_enable").map((id) => id.slice("tool:".length)));
    const environment = environmentDisabledDecision(disabled, pluginId, key);
    if (environment) return environment;
    const verdict = capabilityVerdictFromRules(rules.filter((rule) => rule.subject !== "environment"), pluginId);
    if (verdict !== "allow") return { decision: verdict, source: "capability_rule", matched: pluginId };
  }
  if (source === "app") {
    const denies = rules.filter((rule) => rule.subject === "person").flatMap((rule) => Object.entries(rule.config)
      .filter(([id, action]) => id.startsWith("app:") && (action === "deny" || action === "deny_writes"))
      .map(([id, action]) => ({ app: id.slice("app:".length), writesOnly: action === "deny_writes" })));
    return personDeny(denies, key, options.method) ?? ALLOW;
  }
  return ALLOW;
}

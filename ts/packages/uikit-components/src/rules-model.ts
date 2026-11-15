// Every rule in one list (F30), as Settings › Rules shows it on the web and on the Mac: the words for each kind and
// scope, one sentence per rule, the order they are grouped in, and what an explanation says. Dependency-free: the Mac
// copy is generated from this file (desktop/ui/scripts/sync-web-rules-model.js). Every string is an English message
// key the caller translates; values are filled in by the caller's translator.

export type RuleKindValue = "tool_call" | "spend_cap" | "call_count" | "capability" | "plugin" | "hook" | "sky";
export type RuleScopeValue = "session" | "agent" | "environment" | "person" | "workspace";
export type RuleListItem = {
  id: string;
  kind: RuleKindValue;
  scope: { type: RuleScopeValue; id: string };
  name: string;
  enabled: boolean;
  config: Record<string, unknown> | null;
  source: { store: "policy_rule" | "hook_rule" | "sky_rule" | "plugin_switch"; ref: string };
  editable: boolean;
};
export type RuleRollout = { decision: "tool_call" | "spend" | "plugin"; mode: "legacy" | "shadow" | "rules" };
export type RuleVerdictValue = "allow" | "review" | "ask" | "deny";
/** One sentence: its key and values, and for a rule over several tools or apps, `items`, each "{what}: {action}". */
export type RuleMessage = { key: string; values?: Record<string, string>; items?: { what: string; action: string }[] };

/** The order kinds are listed in: what a person set most often first. */
export const RULE_KIND_ORDER: RuleKindValue[] = ["hook", "tool_call", "capability", "spend_cap", "call_count", "sky", "plugin"];

export const RULE_KIND_LABELS: Record<RuleKindValue, string> = {
  hook: "Workspace rules",
  tool_call: "Tool rules",
  capability: "Built-in tool rules",
  spend_cap: "Spending caps",
  call_count: "Call limits",
  sky: "Your own rules",
  plugin: "Plugin switches",
};

export const RULE_SCOPE_LABELS: Record<RuleScopeValue, string> = {
  session: "One chat",
  agent: "One agent",
  environment: "One environment",
  person: "Only you",
  workspace: "Whole workspace",
};

const VERDICTS: Record<RuleVerdictValue, string> = { allow: "Allowed", review: "A model checks first", ask: "Asks first", deny: "Blocked" };

/** What a decision's verdict is called. */
export function verdictLabel(verdict: RuleVerdictValue): string {
  return VERDICTS[verdict];
}

const ACTIONS: Record<string, string> = { deny: "block", ask: "ask first", allow: "allow", block: "block", require_approval: "ask first", model_review: "ask only when a model is unsure", notify: "notify a webhook" };

const PLUGIN_ACTIONS: Record<string, string> = { allow: "allow", ask: "ask first", deny: "block", deny_writes: "read only, no changes", off: "off", on_exception: "off unless allowed for a chat", ask_to_enable: "ask before turning on" };

function action(value: unknown, words: Record<string, string> = ACTIONS): string {
  const raw = text(value);
  return words[raw] ?? raw.replace(/_/g, " ");
}

/** A tool or plugin as a person reads it: "app:gmail" or "gmail" → "Gmail", "mcp__notion__search" → "Notion search", "Bash" stays "Bash". */
export function toolDisplayName(id: string): string {
  const raw = id.trim();
  const app = /^(?:app|connector|plugin):(.+)$/i.exec(raw);
  if (app) return appDisplayName(app[1]!);
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(raw);
  if (mcp) return `${appDisplayName(mcp[1]!)} ${mcp[2]!.replace(/[_-]+/g, " ")}`;
  if (/^[a-z][a-z0-9_-]*$/.test(raw) && APP_NAMES[raw.toLowerCase()]) return appDisplayName(raw);
  return raw;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

function dollars(micros: unknown): string {
  return typeof micros === "number" ? `$${(micros / 1e6).toFixed(2)}` : "";
}

const APP_NAMES: Record<string, string> = {
  gmail: "Gmail", github: "GitHub", gitlab: "GitLab", hubspot: "HubSpot", linkedin: "LinkedIn", youtube: "YouTube",
  google_calendar: "Google Calendar", google_drive: "Google Drive", google_docs: "Google Docs", google_sheets: "Google Sheets",
  notion: "Notion", slack: "Slack", linear: "Linear", jira: "Jira", figma: "Figma", stripe: "Stripe", salesforce: "Salesforce",
  whatsapp: "WhatsApp", wechat: "WeChat", outlook: "Outlook", dropbox: "Dropbox", airtable: "Airtable", asana: "Asana",
};

/** A connected app's name as a person reads it ("gmail" → "Gmail", "google_calendar" → "Google Calendar"). */
export function appDisplayName(slug: string): string {
  const key = slug.trim().toLowerCase();
  return APP_NAMES[key] ?? key.split(/[_-]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/**
 * When a workspace rule applies, in plain words, for each moment a rule can be set at: before an app or tool is used,
 * when a chat starts, when its spending reaches an amount, when an agent finishes a turn. A moment this model does not
 * know keeps its own name rather than being dropped.
 */
export function triggerMessage(point: string, match: Record<string, unknown> = {}): RuleMessage {
  switch (point) {
    case "tool.call":
      return match.connector_app ? { key: "Before {app} is used", values: { app: appDisplayName(text(match.connector_app)) } }
        : match.capability_id ? { key: "Before the built-in tool {tool} is used", values: { tool: text(match.capability_id) } }
        : { key: "Before any tool is used" };
    case "session.start":
      return match.agent_id ? { key: "When a chat starts with one particular agent" } : { key: "When a chat starts" };
    case "spend":
      return { key: "When a chat's spending reaches {amount}", values: { amount: match.amount ? `$${(Number(match.amount) / 100).toFixed(2)}` : "" } };
    case "turn.end":
      return match.agent_id ? { key: "When one particular agent finishes a turn" } : { key: "When an agent finishes a turn" };
    default:
      return { key: "At {point}", values: { point } };
  }
}

/**
 * A workspace rule as the Rules page lists it: when it applies, then what happens ("Before Gmail is used: ask first").
 * `webhook` is the host a notify rule calls, or null when that webhook no longer exists.
 */
export function hookRuleMessage(rule: { point: string; match: Record<string, unknown>; action: string }, webhook: string | null = null): RuleMessage {
  const when = triggerMessage(rule.point, rule.match);
  if (rule.action === "notify") {
    return webhook ? { key: `${when.key}: notify {host}`, values: { ...when.values, host: webhook } } : { key: `${when.key}: notify a webhook that no longer exists`, values: when.values };
  }
  return { key: `${when.key}: {action}`, values: { ...when.values, action: ACTIONS[rule.action] ?? rule.action } };
}

/** One sentence for a rule, as a message key and its values. */
export function ruleMessage(rule: RuleListItem): RuleMessage {
  const config = rule.config ?? {};
  switch (rule.kind) {
    case "tool_call": {
      const said = action(config.action);
      return config.matcher ? { key: "Before {tool} is used: {action}", values: { action: said, tool: toolDisplayName(text(config.matcher)) } } : { key: "Before any tool is used: {action}", values: { action: said } };
    }
    case "spend_cap":
      return config.warnUsdMicros !== undefined && config.warnUsdMicros !== null
        ? { key: "Ask at {warn}, stop at {cap}", values: { warn: dollars(config.warnUsdMicros), cap: dollars(config.hardCapUsdMicros) } }
        : { key: "Stop spending at {cap}", values: { cap: dollars(config.hardCapUsdMicros) } };
    case "call_count":
      return { key: "At most {count} tool calls in a chat", values: { count: text(config.limitPerSession) } };
    case "capability": {
      const items = Object.entries(config).map(([tool, verdict]) => ({ what: toolDisplayName(tool), action: action(verdict) }));
      return items.length === 1 ? { key: "{what}: {action}", values: items[0]! } : { key: "Built-in tools: {list}", values: { list: "" }, items };
    }
    case "hook": {
      const when = triggerMessage(text(config.point), (config.match ?? {}) as Record<string, unknown>);
      return { key: `${when.key}: {action}`, values: { ...when.values, action: action(config.action) } };
    }
    case "sky": {
      const what = config.connector_app ? appDisplayName(text(config.connector_app)) : config.capability_id ? toolDisplayName(text(config.capability_id)) : config.spend_over_cents ? `$${(Number(config.spend_over_cents) / 100).toFixed(2)}` : text(config.text);
      return { key: "{what}: {action}", values: { action: action(config.effect), what } };
    }
    case "plugin": {
      const items = Object.entries(config).map(([plugin, verdict]) => ({ what: toolDisplayName(plugin), action: action(verdict, PLUGIN_ACTIONS) }));
      return items.length === 1 ? { key: "{what}: {action}", values: items[0]! } : { key: "Plugins: {list}", values: { list: "" }, items };
    }
  }
}

/** Whether the list offers an on/off switch for a rule here. A plugin rule is changed with its plugin's switch, and a
 *  person's own rule is removed rather than switched off. */
export function ruleSwitchable(rule: RuleListItem): boolean {
  return rule.editable && rule.kind !== "plugin" && rule.kind !== "sky";
}

/** Rules grouped by kind, in `RULE_KIND_ORDER`, each group in the order the list gave them. */
export function groupRules(rules: RuleListItem[]): { kind: RuleKindValue; label: string; rules: RuleListItem[] }[] {
  return RULE_KIND_ORDER.map((kind) => ({ kind, label: RULE_KIND_LABELS[kind], rules: rules.filter((rule) => rule.kind === kind) })).filter((group) => group.rules.length > 0);
}

/** What a check of a tool use found, as a message key: no rule matched, or which one decided and how many it overruled. */
export function explainMessage(result: { verdict: RuleVerdictValue; winner: { store: string; scope: RuleScopeValue; reason?: string } | null; overruled: unknown[] }): RuleMessage {
  if (!result.winner) return { key: "No rule matches, so it is allowed." };
  const values = { verdict: verdictLabel(result.verdict), scope: RULE_SCOPE_LABELS[result.winner.scope], count: String(result.overruled.length) };
  return result.overruled.length
    ? { key: "{verdict} by a rule for {scope}. It overrules {count} other matching rules.", values }
    : { key: "{verdict} by a rule for {scope}.", values };
}

/** The values of a message that are themselves words of this model (an action, a verdict, a scope). */
const TRANSLATED_VALUES = ["action", "verdict", "scope"];

/** A message in the reader's language: its key and its word values through `t`, other values as they are, and its items each as "{what}: {action}". */
export function renderRuleMessage(message: RuleMessage, t: (key: string, values?: Record<string, string>) => string): string {
  const values = Object.fromEntries(Object.entries(message.values ?? {}).map(([name, value]) => [name, TRANSLATED_VALUES.includes(name) ? t(value) : value]));
  if (message.items) values.list = message.items.map((item) => t("{what}: {action}", { what: item.what, action: t(item.action) })).join(t(", "));
  return t(message.key, values);
}

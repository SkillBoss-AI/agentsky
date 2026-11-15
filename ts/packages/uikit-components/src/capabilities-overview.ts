/**
 * The capabilities overview: everything a person's agents can use, one list
 * grouped by kind. `GET /v1/capabilities` answers {@link CapabilitiesOverview};
 * the web's Settings › Capabilities and the Mac's read it through the words and
 * grouping below, so both surfaces say the same thing.
 *
 * Dependency-free on purpose: the Mac app copies this file as plain JavaScript.
 */

/** What kind of thing an agent can use. */
export type CapabilityKind = "connector" | "tool" | "plugin" | "mcp_server" | "vault" | "browser" | "mac" | "plan";
/** Where an agent can use it: in a cloud session, on the person's Mac, or both. */
export type CapabilityWhere = "cloud" | "mac" | "both";
/** Whether it works now, and what is missing when it does not. */
export type CapabilityStatus = "on" | "connected" | "needs_signin" | "needs_permission" | "off";
/** What using it costs: nothing, credits, the person's plan, or pricing set by the external provider. */
export type CapabilityCost = "free" | "credits" | "plan" | "provider";
/** Who made it available: the person, the workspace, or another member. */
export type CapabilitySharer = { type: "me" } | { type: "workspace" } | { type: "member"; name: string };
/** The existing page that manages it. */
export type CapabilityManage = "connectors" | "tools" | "plugins" | "vaults" | "browser-logins" | "mac" | "plans";

/** One thing an agent can use. */
export type Capability = {
  kind: CapabilityKind;
  /** Stable within its kind. */
  id: string;
  name: string;
  /** One more fact about it (the account, the address, what it does), or null. */
  detail: string | null;
  where: CapabilityWhere;
  shared_by: CapabilitySharer;
  status: CapabilityStatus;
  cost: CapabilityCost;
  manage: CapabilityManage;
  /** On a `mac` capability: the Mac that lends it. */
  machine?: { id: string; name: string; online: boolean };
};

/** A part of the overview that could not be read, so its absence is not mistaken for "none". */
export type CapabilityGap = { kind: CapabilityKind; message: string };

/** The answer of `GET /v1/capabilities`. */
export type CapabilitiesOverview = { data: Capability[]; unavailable: CapabilityGap[] };

/** One kind's rows, as the overview lists them. */
export type CapabilityGroup = {
  kind: CapabilityKind;
  title: string;
  manage: CapabilityManage;
  items: Capability[];
  /** How many of its rows need the person (a sign-in or a permission). */
  attention: number;
};

/** The kinds in the order the overview lists them, with their headings and the page that manages each. */
export const CAPABILITY_KINDS: readonly { kind: CapabilityKind; title: string; manage: CapabilityManage }[] = [
  { kind: "connector", title: "Connected apps", manage: "connectors" },
  { kind: "tool", title: "Tools", manage: "tools" },
  { kind: "plugin", title: "Plugins", manage: "plugins" },
  { kind: "mcp_server", title: "MCP servers", manage: "vaults" },
  { kind: "vault", title: "Secrets", manage: "vaults" },
  { kind: "browser", title: "Browser logins", manage: "browser-logins" },
  { kind: "mac", title: "Lent by your Macs", manage: "mac" },
  { kind: "plan", title: "Your plans", manage: "plans" },
];

export const CAPABILITY_WHERE_LABEL: Record<CapabilityWhere, string> = { cloud: "Cloud", mac: "Mac", both: "Cloud and Mac" };
export const CAPABILITY_STATUS_LABEL: Record<CapabilityStatus, string> = {
  on: "On",
  connected: "Connected",
  needs_signin: "Needs sign-in",
  needs_permission: "Needs permission",
  off: "Off",
};
export const CAPABILITY_COST_LABEL: Record<CapabilityCost, string> = { free: "Free", credits: "Credits", plan: "Your plan", provider: "" };

/** The words of the page itself. */
export const CAPABILITIES_COPY = {
  title: "Capabilities",
  subtitle: "Everything your agents can use, where they can use it, and what it costs.",
  attention: (count: number) => (count === 1 ? "1 needs you" : `${count} need you`),
  empty: "Nothing yet. Connect an app or install a plugin and it shows here.",
  showAll: (count: number) => `Show all ${count}`,
  showFewer: "Show fewer",
  manage: "Manage",
  manageOnMac: "Change it in the Mac app's Settings › This Mac.",
  about: "About",
  where: "Where",
  sharedBy: "Shared by",
  status: "Status",
  cost: "Cost",
  failed: "Your capabilities couldn't be read right now. Reload to try again.",
  macOffline: "Offline",
};

/** Rows a group shows before "Show all". */
export const CAPABILITY_ROWS_SHOWN = 6;

/** Who shared it, as a row says it. */
export function sharerLabel(sharer: CapabilitySharer): string {
  if (sharer.type === "me") return "You";
  if (sharer.type === "workspace") return "Workspace";
  return sharer.name;
}

/** Whether the person has to do something before an agent can use it. */
export function needsAttention(item: Capability): boolean {
  return item.status === "needs_signin" || item.status === "needs_permission";
}

/** The quiet line under a row's name: where, who shared it and what it costs. */
export function capabilityLine(item: Capability): string {
  const where = item.kind === "mac" && item.machine ? item.machine.name : CAPABILITY_WHERE_LABEL[item.where];
  return [where, sharerLabel(item.shared_by), CAPABILITY_COST_LABEL[item.cost]].filter(Boolean).join(" · ");
}

/** The status a row shows at its end: only what differs from working — a missing sign-in or permission, or off. */
export function capabilityFlag(item: Capability): string | null {
  return item.status === "on" || item.status === "connected" ? null : CAPABILITY_STATUS_LABEL[item.status];
}

const attentionFirst = (a: Capability, b: Capability) => Number(needsAttention(b)) - Number(needsAttention(a));

/** The overview's rows grouped by kind, in {@link CAPABILITY_KINDS} order; kinds with no rows are left out. Rows that need the person come first, the rest keep their order. */
export function capabilityGroups(items: readonly Capability[]): CapabilityGroup[] {
  return CAPABILITY_KINDS.flatMap(({ kind, title, manage }) => {
    const rows = items.filter((item) => item.kind === kind).sort(attentionFirst);
    if (rows.length === 0) return [];
    return [{ kind, title, manage, items: rows, attention: rows.filter(needsAttention).length }];
  });
}

/** How many rows need the person, across the whole overview. */
export function attentionCount(items: readonly Capability[]): number {
  return items.filter(needsAttention).length;
}

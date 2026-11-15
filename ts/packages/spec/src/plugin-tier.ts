// A plugin's tier (borrowed from Orca's manifest `execution` level): the most authority anything it declares needs. The
// tiers are the operation table's (`Tier`), so one scale says both what a plugin may declare and what an agent may do
// with it without asking: `read` and `write` run, `device` and `trust` ask the person first.
import { TIER_PERMISSION, TIERS, withinTier, type Permission, type Tier } from "./operations/define";
import { permissionEntries, permissionEntry, permissionEntryOfTool } from "./operations/permission-index";
import { preinstalledManifest, type PreinstalledKind, type PreinstalledManifest } from "./preinstalled-plugins";

/** The least tier each place a plugin can appear needs: a right-panel view only shows, a chat app and a harness act
 *  in the person's work, a device plugin runs on their device. A capability plugin needs what the operations it owns
 *  need, and no less than reading. */
export const PLACE_TIER: Readonly<Record<PreinstalledKind, Tier>> = { view: "read", channel: "write", harness: "write", device: "device", capability: "read" };

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

/**
 * A plugin's tier, by its Plugin id: its manifest's when it is pre-installed, `write` for any other (an installed
 * bundle's own grant is checked at install, `bundleGrant`). The one answer the permission resolver decides by and the
 * catalog search reports.
 */
export function pluginTier(pluginId: string): Tier {
  return (preinstalledManifest(pluginId)?.tier as Tier | undefined) ?? "write";
}

/** The default permission of a plugin of this tier, and of each of its tools. */
export function pluginDefaultPermission(tier: Tier): Permission {
  return TIER_PERMISSION[tier];
}

/** Everything a manifest declares beyond its tier, one line each; empty when it keeps within it. */
export function manifestTierProblems(manifest: Pick<PreinstalledManifest, "id" | "kind" | "tier" | "operations" | "owns" | "tools" | "views" | "shows" | "devicePlugin">): string[] {
  const problems: string[] = [];
  if (!isTier(manifest.tier)) return [`${manifest.id}: tier ${JSON.stringify(manifest.tier)} is not one of ${TIERS.join(", ")}`];
  const place = PLACE_TIER[manifest.kind];
  if (!withinTier(place, manifest.tier)) problems.push(`${manifest.id}: a ${manifest.kind} plugin needs tier ${place}, beyond its ${manifest.tier}`);
  if (manifest.devicePlugin && !withinTier("device", manifest.tier)) problems.push(`${manifest.id}: a device plugin (${manifest.devicePlugin}) needs tier device, beyond its ${manifest.tier}`);
  for (const id of manifest.operations ?? []) {
    const entry = permissionEntry(id);
    if (!entry) problems.push(`${manifest.id}: operation ${id} is not on the table`);
    else if (!withinTier(entry.tier, manifest.tier)) problems.push(`${manifest.id}: operation ${id} needs tier ${entry.tier}, beyond its ${manifest.tier}`);
  }
  // Every operation of the table it owns by prefix (`file.` owns `file.list`) is within its tier too.
  if (manifest.owns?.length) {
    for (const entry of permissionEntries()) {
      if (manifest.owns.some((prefix) => entry.target.startsWith(prefix)) && !withinTier(entry.tier, manifest.tier)) problems.push(`${manifest.id}: operation ${entry.target}, which it owns, needs tier ${entry.tier}, beyond its ${manifest.tier}`);
    }
  }
  for (const name of manifest.tools ?? []) {
    const entry = permissionEntryOfTool(name);
    if (!entry) problems.push(`${manifest.id}: tool ${name} is not on the table`);
    else if (!withinTier(entry.tier, manifest.tier)) problems.push(`${manifest.id}: tool ${name} needs tier ${entry.tier}, beyond its ${manifest.tier}`);
  }
  return problems;
}

/** What an installed bundle declares, as the person approves it: its tier and its capabilities, each a stable string. */
export type PluginGrant = { tier: Tier; capabilities: string[] };

/**
 * The grant a bundle's parts amount to. A bundle may state `agentsky.tier` in its plugin.json; without one, a bundle that
 * runs anything (an MCP server, a hook) is `write` and one of skills and commands only is `read`. A stated tier lower
 * than what its parts need is refused at install.
 */
export function bundleGrant(parts: { skills?: number; commands?: number; agents?: number; mcpServers?: readonly string[]; hooks?: boolean }, declared?: unknown): { grant: PluginGrant; problem: string | null } {
  const capabilities = [
    ...(parts.skills ? ["skills"] : []),
    ...(parts.commands ? ["commands"] : []),
    ...(parts.agents ? ["agents"] : []),
    ...[...(parts.mcpServers ?? [])].sort().map((name) => `mcp:${name}`),
    ...(parts.hooks ? ["hooks"] : []),
  ];
  const needs: Tier = parts.mcpServers?.length || parts.hooks ? "write" : "read";
  if (declared !== undefined && !isTier(declared)) return { grant: { tier: needs, capabilities }, problem: `agentsky.tier ${JSON.stringify(declared)} is not one of ${TIERS.join(", ")}` };
  const tier = (declared as Tier | undefined) ?? needs;
  if (!withinTier(needs, tier)) return { grant: { tier, capabilities }, problem: `this plugin's parts need tier ${needs}, beyond the ${tier} it declares` };
  return { grant: { tier, capabilities }, problem: null };
}

/**
 * Why an install is refused against what the person approved, or null. A grant the person did not see (no approval
 * given) is accepted only for the tiers that run without asking; any approval given must match exactly.
 */
export function grantMismatch(declared: PluginGrant, approved: Partial<PluginGrant> | undefined): string | null {
  if (!approved) return TIER_PERMISSION[declared.tier] === "allow" ? null : `this plugin is tier ${declared.tier}; install it with approved: { tier, capabilities } as the person approved them`;
  if (approved.tier !== declared.tier) return `the plugin declares tier ${declared.tier}, the person approved ${approved.tier ?? "none"}`;
  const want = [...declared.capabilities].sort().join(",");
  const got = [...(approved.capabilities ?? [])].sort().join(",");
  return want === got ? null : `the plugin declares ${want || "no capabilities"}, the person approved ${got || "none"}`;
}

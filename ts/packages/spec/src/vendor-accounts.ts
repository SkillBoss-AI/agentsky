import { ACP_AGENTS, isAcpAgentType } from "./acp-catalog";
import { isRunnableAcpAgentType } from "./acp-availability";
import { requiresAcpAccount, supportsAcpPlatformModels } from "./acp-platform";

/** The vendor of the local stand-in used to exercise account flows without a real vendor. */
export const STAND_IN_VENDOR = "standin";

/** The agent metadata key by which a test agent says it needs the stand-in vendor's account. */
export const REQUIRES_ACCOUNT_METADATA_KEY = "requires_account";

/** The answers a `connect_account` request accepts. */
export const ACCOUNT_REQUEST_ANSWERS = { connected: "connected", wallet: "use_wallet", wait: "wait" } as const;

/** Where a vendor's account is kept: `account` in the workspace's external
 *  accounts, `plan` in its model subscriptions. */
export type VendorAccountStore = "account" | "plan";

/** An outside vendor whose account a workspace can connect. */
export type AccountVendor = {
  id: string;
  name: string;
  store: VendorAccountStore;
  /** Where the account's plan and remaining quota can be read. Only the stand-in has one. */
  statusUrl?: string;
};

const PLAN_VENDORS = new Set(["cursor", "grok_build", "muse_code"]);

/** Whether a workspace sees and uses external accounts. The switch is "1" for
 *  every workspace, or a comma-separated list of workspace slugs; unset is off. */
export function externalAccountsEnabled(universe: { slug: string }, env: NodeJS.ProcessEnv = process.env): boolean {
  const setting = env.EXTERNAL_ACCOUNTS?.trim();
  if (!setting) return false;
  return setting === "1" || setting.split(",").map((slug) => slug.trim()).includes(universe.slug);
}

/** The stand-in vendor's address, when this deployment runs one. Never set in production. */
export function standInVendorUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.EXTERNAL_ACCOUNT_STANDIN_URL?.trim();
  return url ? url.replace(/\/+$/, "") : null;
}

/** The vendor with this id, or null when no account can be connected for it here. */
export function accountVendor(id: string, env: NodeJS.ProcessEnv = process.env): AccountVendor | null {
  if (id === STAND_IN_VENDOR) {
    const statusUrl = standInVendorUrl(env);
    return statusUrl ? { id, name: "Test service", store: "account", statusUrl } : null;
  }
  if (!isAcpAgentType(id) || !isRunnableAcpAgentType(id)) return null;
  return { id, name: ACP_AGENTS[id].label, store: PLAN_VENDORS.has(id) ? "plan" : "account" };
}

/** The vendor whose account an agent cannot run without, or null when it runs
 *  on the platform's own models. An agent of a vendor's own engine needs that
 *  vendor's account whenever it is not on a platform model. */
export function requiredAccountVendor(
  agent: { agentType: string; llm?: string | null; metadata?: unknown },
  env: NodeJS.ProcessEnv = process.env,
): AccountVendor | null {
  const declared = agent.metadata && typeof agent.metadata === "object" && !Array.isArray(agent.metadata)
    ? (agent.metadata as Record<string, unknown>)[REQUIRES_ACCOUNT_METADATA_KEY]
    : undefined;
  if (declared === STAND_IN_VENDOR) {
    const standIn = accountVendor(STAND_IN_VENDOR, env);
    if (standIn) return standIn;
  }
  const agentType = agent.agentType.toLowerCase();
  return requiresAcpAccount(agentType, agent.llm ?? undefined) ? accountVendor(agentType, env) : null;
}

/** The vendor an engine always needs, whatever model is chosen: one that has no platform model. */
export function engineAccountVendor(agentType: string): AccountVendor | null {
  return isAcpAgentType(agentType) && !supportsAcpPlatformModels(agentType) ? accountVendor(agentType) : null;
}

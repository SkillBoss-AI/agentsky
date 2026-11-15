import { ACP_AGENTS, ACP_AGENT_TYPES, isAcpAgentType, type AcpAgentType } from "./acp-catalog";
import { ACP_ACCOUNT_PROFILES } from "./acp-setup";

/** Installable ACP identities with declared account setup; deployment and provider access are separate. */
export const ACP_RUNNABLE_AGENT_TYPES = ACP_AGENT_TYPES.filter(agentType =>
  ACP_ACCOUNT_PROFILES[agentType]?.setupModes.length > 0,
);

/** Whether the catalog can install and configure this ACP identity. */
export function isRunnableAcpAgentType(value: string): value is AcpAgentType {
  return isAcpAgentType(value) && ACP_RUNNABLE_AGENT_TYPES.includes(value);
}

/**
 * ACP engines taken off the shelf (Xiaoyin, 2026-10-06; Junie 2026-10-07). They stay in the
 * registry, so a saved agent or session already on one keeps running, but the
 * Market delists them and nothing offers them to a new person: not the
 * composer, not account setup, not agent creation.
 */
export const ACP_DELISTED_AGENT_TYPES: ReadonlySet<AcpAgentType> = new Set<AcpAgentType>([
  "amp_acp",
  "antigravity_acp",
  "auggie",
  "autohand",
  "code_assistant",
  "codebuddy_code",
  "cortex_code",
  "corust_agent",
  "dimcode",
  "dirac",
  "docker_cagent",
  "fast_agent",
  "github_copilot_cli",
  "harn",
  "junie",
  "minion_code",
  "sigit",
  "stakpak",
  "vtcode",
]);

/**
 * Whether this deployment offers an ACP engine to a new person: it is runnable,
 * not delisted, and named in the rollout list when one is set (an empty list
 * offers none). The one rule behind the Market's engine listings, the API's
 * agent creation and the composer's choices, so they never disagree.
 */
export function acpAgentOffered(value: string, rollout: string | undefined): value is AcpAgentType {
  if (!isRunnableAcpAgentType(value) || ACP_DELISTED_AGENT_TYPES.has(value)) return false;
  return rollout === undefined || rollout.split(",").map((entry) => entry.trim()).includes(value);
}

/**
 * ACP agents by public name recognition, most recognized first. Every listing
 * of ACP agents follows this order; an agent missing from it sorts after the
 * ranked ones in declaration order.
 */
export const ACP_POPULARITY_ORDER: readonly string[] = [
  "github_copilot_cli",
  "cursor",
  "gemini",
  "muse_code",
  "devin",
  "antigravity_acp",
  "kiro",
  "cline",
  "openhands",
  "qwen_code",
  "grok_build",
  "junie",
  "goose",
  "amp_acp",
  "factory_droid",
  "mistral_vibe",
  "auggie",
  "kilo",
  "codebuddy_code",
  "minimax_code",
  "qoder",
  "docker_cagent",
  "cortex_code",
  "blackbox",
  "poolside",
  "deepagents",
  "glm_acp_agent",
  "fast_agent",
  "code_assistant",
  "crow_cli",
  "stakpak",
  "vtcode",
  "autohand",
  "kimchi",
  "dimcode",
  "dirac",
  "harn",
  "minion_code",
  "corust_agent",
  "sigit",
  "agoragentic_acp",
];

/** Position of an ACP agent in {@link ACP_POPULARITY_ORDER}; unranked agents share the last place. */
export function acpPopularityRank(agentType: string): number {
  const rank = ACP_POPULARITY_ORDER.indexOf(agentType);
  return rank < 0 ? ACP_POPULARITY_ORDER.length : rank;
}

/** Every researched ACP profile, including upstream distributions that cannot currently run, most recognized first. */
export const ACP_DISCOVERY_PROFILES = Object.entries(ACP_ACCOUNT_PROFILES)
  .sort(([a], [b]) => acpPopularityRank(a) - acpPopularityRank(b))
  .map(([agentType, account]) => {
    const catalog = isAcpAgentType(agentType) ? ACP_AGENTS[agentType] : null;
    return {
      agentType,
      label: catalog?.label ?? account.name,
      description: catalog?.description ?? account.notes[0] ?? "Provider account agent",
      website: catalog?.website ?? account.sources[0],
      version: account.version,
      available: isRunnableAcpAgentType(agentType),
      account,
    };
  });

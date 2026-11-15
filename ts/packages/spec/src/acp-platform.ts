import { isAcpAgentType, type AcpAgentType } from "./acp-catalog";

import { harnessModelReleases } from "./harness-model-releases";

/**
 * Platform model choices for ACP harnesses with a configured inference
 * backend. Each list holds the models that completed a file-writing tool turn
 * and a follow-up turn through that harness's native client on the platform
 * model route; the first entry is the harness's default.
 */
export const ACP_PLATFORM_MODELS = {
  cline: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6"],
  code_assistant: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-luna", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.6", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5", "claude-haiku-4-5"],
  crow_cli: ["deepseek-v4-pro"],
  deepagents: ["claude-sonnet-5", "deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.6", "claude-opus-5", "claude-fable-5-1", "claude-haiku-4-5"],
  docker_cagent: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5"],
  fast_agent: ["deepseek-v4-pro", "deepseek-flash", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6", "claude-sonnet-5-5", "claude-sonnet-5"],
  goose: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5"],
  muse_code: ["muse-spark-1.2", "muse-spark-1.3", "muse-wonder-1.0"],
  grok_build: ["grok-4.7", "grok-4.6", "deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code"],
  kilo: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5"],
  minimax_code: ["minimax-m3", "minimax-m3.1-flash", "deepseek-v4-pro", "deepseek-flash", "gpt-5.6-terra", "gpt-6-astra", "claude-fable-5-1", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-haiku-4-5", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6", "gpt-6.1-sol", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "claude-opus-5", "claude-opus-5-5", "gpt-5.5", "claude-fable-5", "claude-opus-4-8", "claude-sonnet-4-6", "deepseek-v4-flash"],
  minion_code: ["deepseek-v4-pro"],
  mistral_vibe: ["deepseek-v4-pro", "deepseek-flash", "glm-5.3", "glm-5.3-flash", "grok-4.7", "grok-4.6"],
  openhands: ["deepseek-v4-pro", "deepseek-flash", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.6", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5", "claude-haiku-4-5"],
  qwen_code: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code"],
  sigit: ["deepseek-v4-pro", "deepseek-flash", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra", "glm-5.3", "glm-5.3-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "grok-4.7", "grok-4.6"],
  stakpak: ["claude-sonnet-5", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "claude-opus-5", "claude-fable-5-1", "claude-haiku-4-5"],
  vtcode: ["deepseek-v4-pro"],
} as const satisfies Partial<Record<AcpAgentType, readonly string[]>>;

/**
 * Harness releases whose images carry the model lists above. Listed rather
 * than derived: a harness bump keeps the release it replaces, whose image
 * still carries these lists, and adds its own once its native client has
 * completed the same turns.
 */
export const ACP_PLATFORM_MODEL_RELEASES = {
  cline: ["3.0.61", "3.0.62", "3.0.68", "3.0.70", "3.0.73", "3.0.74"],
  code_assistant: ["0.2.15", "0.2.16"],
  crow_cli: ["0.1.24", "0.1.46"],
  deepagents: ["0.1.7", "0.1.33", "0.1.34"],
  docker_cagent: ["1.141.0", "1.145.0", "1.148.0", "1.150.0", "1.151.0", "1.152.0", "1.153.0", "1.154.0", "1.157.2", "1.158.0"],
  fast_agent: ["0.10.1", "0.10.42", "0.10.43", "0.10.46", "0.10.49", "0.10.51", "0.10.52", "0.10.53"],
  goose: ["1.50.0", "1.53.0", "1.54.0", "1.57.0", "1.58.0"],
  muse_code: ["1.4.3", "1.4.4"],
  grok_build: ["1.0.30", "1.0.46", "1.0.49", "1.0.50", "1.0.62", "1.0.67", "1.0.70", "1.0.77"],
  kilo: ["7.6.2", "7.8.3", "7.8.8", "7.8.12", "7.8.15", "7.8.17", "7.8.18", "7.8.27"],
  minimax_code: ["0.2.7", "0.6.2", "0.6.3", "0.6.4", "0.6.5", "0.6.12", "0.7.0", "0.7.1", "0.7.2", "0.7.4", "0.7.6"],
  minion_code: ["0.1.44", "0.1.45"],
  mistral_vibe: ["2.24.1", "2.25.8", "2.26.1"],
  openhands: ["1.16.0"],
  qwen_code: ["0.23.3", "0.24.7", "0.25.0"],
  sigit: ["1.5.8", "1.6.0", "1.6.2", "1.6.5", "1.7.2", "1.7.3", "1.7.4", "1.7.5", "1.7.9", "1.7.10"],
  stakpak: ["0.3.88"],
  vtcode: ["0.96.14", "0.172.1", "0.172.4", "0.175.1"],
} as const satisfies Record<keyof typeof ACP_PLATFORM_MODELS, readonly string[]>;

/** Releases whose images carry a particular ACP model's native configuration. */
export function acpPlatformModelReleases(agentType: keyof typeof ACP_PLATFORM_MODELS, model: string, legacyOwnRelease?: string): readonly string[] {
  return harnessModelReleases(agentType, model)
    ?? [...ACP_PLATFORM_MODEL_RELEASES[agentType], ...(legacyOwnRelease ? [legacyOwnRelease] : [])];
}

/** Whether the harness can run using platform model credits. */
export function supportsAcpPlatformModels(agentType: string): agentType is keyof typeof ACP_PLATFORM_MODELS {
  return Object.hasOwn(ACP_PLATFORM_MODELS, agentType);
}

/** Whether the selected engine needs a connected provider account. */
export function requiresAcpAccount(agentType: string, llm?: string): boolean {
  if (agentType === "cursor" && llm === "kimi-k2.7-code") return false;
  return isAcpAgentType(agentType)
    && (llm === "harness-default" || !supportsAcpPlatformModels(agentType));
}

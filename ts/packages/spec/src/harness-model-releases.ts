import type { AgentType } from "./index";
import { CATALOG_MODELS } from "./catalog-models";

/** Native versions retained by conversations created before explicit pins. */
export const LEGACY_HARNESS_VERSIONS: Readonly<Partial<Record<AgentType, string>>> = {
  hermes: "2026.8.13", codex: "0.153.4", opencode: "1.18.18", kimi_code: "0.36.1",
  openclaw: "2026.6.11", claude_code: "2.1.263", pi: "0.84.1", dsh: "0.1.0rc6",
};

type ModelAddition = { models: readonly string[]; releases: readonly string[] };

/** Models introduced with a particular native configuration. Membership remains
 * in the Python/TS compatibility matrix; this owner binds that configuration to
 * images, including saved pins and handoff checkpoints. */
/** Every catalog model id: the 2026-10-20 catalog harnesses take them only on
 *  the release whose image accepts a catalog id. */
const CATALOG_IDS: readonly string[] = CATALOG_MODELS.map(model => model.id);
const MUSE = ["muse-spark-1.3", "muse-spark-1.2", "muse-spark-1.1", "muse-wonder-1.0"];
const MINIMAX = ["minimax-m3", "minimax-m3.1-flash"];
const GEMINI = ["gemini-4-argon", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
const CLAUDE_5_5 = ["claude-sonnet-5-5", "claude-haiku-5-5"];
const KIMI_K3_1 = ["kimi-k3.1-pro"];

const HARNESS_MODEL_ADDITIONS: Partial<Record<AgentType, readonly ModelAddition[]>> = {
  claude_code: [{ models: CLAUDE_5_5, releases: ["2.1.295", "2.1.296", "2.1.303", "2.1.310", "2.1.311", "2.1.312", "2.1.314", "2.1.316", "2.1.317", "2.1.318", "2.1.319"] }, {
    models: ["gpt-6.1-sol", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-6-astra",
      "deepseek-v4-pro", "deepseek-flash", "kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "glm-5.3", "glm-5.3-flash", "grok-4.7", "grok-4.6",
      ...GEMINI, ...MUSE, ...MINIMAX, ...CATALOG_IDS],
    releases: ["2.1.303", "2.1.310", "2.1.311", "2.1.312", "2.1.314", "2.1.316", "2.1.317", "2.1.318", "2.1.319"],
  }],
  codex: [{ models: KIMI_K3_1, releases: ["0.163.0", "0.164.0", "0.166.0"] }, { models: [...CLAUDE_5_5, ...GEMINI, "grok-4.7", ...MUSE, ...MINIMAX, ...CATALOG_IDS], releases: ["0.163.0", "0.164.0", "0.166.0"] }],
  hermes: [{ models: KIMI_K3_1, releases: ["0.22.2"] }, { models: ["grok-4.7"], releases: ["0.21.6", "0.22.2"] }, { models: CLAUDE_5_5, releases: ["0.21.6", "0.22.2"] },
    { models: [...MUSE, ...MINIMAX], releases: ["0.22.2"] }],
  openclaw: [{ models: KIMI_K3_1, releases: ["2026.10.6", "2026.10.7"] }, { models: [...CLAUDE_5_5, "grok-4.7", ...MUSE, ...MINIMAX], releases: ["2026.10.4", "2026.10.5", "2026.10.6", "2026.10.7"] }],
  pi: [{ models: KIMI_K3_1, releases: ["1.3.0", "1.4.0"] }, { models: [...CLAUDE_5_5, "grok-4.7", ...MINIMAX], releases: ["1.3.0", "1.4.0"] }],
  kimi_code: [{ models: KIMI_K3_1, releases: ["2.2.0"] }, { models: [...CLAUDE_5_5, ...GEMINI, "grok-4.7", ...MUSE, ...MINIMAX, ...CATALOG_IDS], releases: ["2.2.0"] }],
  opencode: [{ models: KIMI_K3_1, releases: ["1.19.4", "1.19.5"] }, { models: ["grok-4.7"], releases: ["1.18.35", "1.19.3", "1.19.4", "1.19.5"] }, { models: CLAUDE_5_5, releases: ["1.18.35", "1.19.3", "1.19.4", "1.19.5"] },
    { models: [...GEMINI, ...MINIMAX], releases: ["1.19.3", "1.19.4", "1.19.5"] }],
  fast_agent: [{ models: KIMI_K3_1, releases: ["0.10.46", "0.10.49", "0.10.51", "0.10.52", "0.10.53"] }, { models: ["grok-4.7"], releases: ["0.10.43", "0.10.46", "0.10.49", "0.10.51", "0.10.52", "0.10.53"] }, { models: ["claude-sonnet-5-5", "claude-haiku-5-5"], releases: ["0.10.43", "0.10.46", "0.10.49", "0.10.51", "0.10.52", "0.10.53"] }],
  goose: [{ models: KIMI_K3_1, releases: ["1.54.0", "1.57.0", "1.58.0"] }, { models: ["grok-4.7"], releases: ["1.54.0", "1.57.0", "1.58.0"] }, { models: ["claude-sonnet-5-5", "claude-haiku-5-5"], releases: ["1.54.0", "1.57.0", "1.58.0"] }],
  kilo: [{ models: KIMI_K3_1, releases: ["7.8.17", "7.8.18", "7.8.27"] }, { models: ["grok-4.7"], releases: ["7.8.8", "7.8.12", "7.8.15", "7.8.17", "7.8.18", "7.8.27"] }, { models: ["claude-sonnet-5-5", "claude-haiku-5-5"], releases: ["7.8.8", "7.8.12", "7.8.15", "7.8.17", "7.8.18", "7.8.27"] }],
  docker_cagent: [{ models: KIMI_K3_1, releases: ["1.152.0", "1.153.0", "1.154.0", "1.157.2", "1.158.0"] }, { models: ["grok-4.7"], releases: ["1.150.0", "1.151.0", "1.152.0", "1.153.0", "1.154.0", "1.157.2", "1.158.0"] }, { models: ["claude-sonnet-5-5", "claude-haiku-5-5"], releases: ["1.150.0", "1.151.0", "1.152.0", "1.153.0", "1.154.0", "1.157.2", "1.158.0"] }],
  cline: [{ models: KIMI_K3_1, releases: ["3.0.73", "3.0.74"] }, { models: ["grok-4.7"], releases: ["3.0.70", "3.0.73", "3.0.74"] }],
  grok_build: [{ models: KIMI_K3_1, releases: ["1.0.70", "1.0.77"] }, { models: ["grok-4.7"], releases: ["1.0.50", "1.0.62", "1.0.67", "1.0.70", "1.0.77"] }],
  mistral_vibe: [{ models: ["grok-4.7"], releases: ["2.26.1"] }],
  sigit: [{ models: KIMI_K3_1, releases: ["1.7.4", "1.7.5", "1.7.9", "1.7.10"] }, { models: ["grok-4.7"], releases: ["1.6.5", "1.7.2", "1.7.3", "1.7.4", "1.7.5", "1.7.9", "1.7.10"] }],
  cursor: [{ models: ["kimi-k2.7-code"], releases: ["2026.10.01"] }],
  minimax_code: [{ models: KIMI_K3_1, releases: ["0.6.12", "0.7.0", "0.7.1", "0.7.2", "0.7.4", "0.7.6"] }, { models: ["grok-4.7"], releases: ["0.6.5", "0.6.12", "0.7.0", "0.7.1", "0.7.2", "0.7.4", "0.7.6"] }, { models: ["claude-sonnet-5-5", "claude-haiku-5-5"], releases: ["0.6.5", "0.6.12", "0.7.0", "0.7.1", "0.7.2", "0.7.4", "0.7.6"] }, {
    models: ["gpt-6.1-sol", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "claude-opus-5", "claude-opus-5-5"],
    releases: ["0.6.2", "0.6.3", "0.6.4", "0.6.5", "0.6.12", "0.7.0", "0.7.1", "0.7.2", "0.7.4", "0.7.6"],
  }],
  dsh: [{ models: KIMI_K3_1, releases: ["0.1.5rc1"] }, {
    models: ["gpt-6-astra", "gpt-6.1-sol", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra",
      "claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5",
      "gpt-5.6-luna", ...CLAUDE_5_5, "claude-haiku-4-5", ...GEMINI, "grok-4.7", ...MUSE, ...MINIMAX, ...CATALOG_IDS],
    releases: ["0.1.5rc1"],
  }],
  deepagents: [{ models: KIMI_K3_1, releases: ["0.1.34"] }],
  qwen_code: [{ models: KIMI_K3_1, releases: ["0.25.0"] }],
  code_assistant: [{ models: KIMI_K3_1, releases: ["0.2.16"] }],
  openhands: [{ models: KIMI_K3_1, releases: ["1.16.0"] }],
};

/** Undefined means the model retains its existing harness release rules. */
export function harnessModelReleases(agentType: AgentType, model: string): readonly string[] | undefined {
  return HARNESS_MODEL_ADDITIONS[agentType]?.find(addition => addition.models.includes(model))?.releases;
}

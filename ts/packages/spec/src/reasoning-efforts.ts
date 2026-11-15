// Per-harness reasoning-effort vocabularies — MIRROR of REASONING_EFFORTS in
// py/agent/core/src/agent/core/spec.py. Guarded by
// py/tests/test_reasoning_effort_contract.py. Model-specific restrictions are
// applied only at new admission: persisted Python specs retain boot compatibility.
//
// Each row is the harness's own native vocabulary, wire-verified against a
// request-logging mock provider at the pinned harness versions on 2026-08-24;
// null = the harness has no effort setting that provably reaches the provider
// request. Unset is normalized against a constrained model; when the model
// has no effort setting, nothing is emitted and the harness default applies.
// - claude_code: `--effort` flag -> `output_config.effort` in the request.
// - codex: `-c model_reasoning_effort=<v>` -> `reasoning.effort`.
// - hermes: `--reasoning <v>` -> `reasoning.effort`.
// - pi: `--thinking <v>` (+ `"reasoning": true` model entry) -> `reasoning_effort`.
// - opencode: per-model `options.reasoningEffort` -> `reasoning_effort`.
// - openclaw: `--thinking` exists but is inert on the openai-completions wire
//   (only openai-responses honors it); the platform never sets it, on either
//   wire it routes openclaw through.
// - dsh, kimi_code: no enumerable native knob.

import type { AgentType } from "./index";
import { CATALOG_MODELS } from "./catalog-models";

/** Every reasoning-effort level any harness accepts (union across harnesses). */
export const REASONING_EFFORT_VALUES = [
  "none",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORT_VALUES)[number];

/** Provider-native effort levels, intersected with the selected harness vocabulary. */
export const MODEL_REASONING_EFFORTS: Readonly<Record<string, readonly ReasoningEffort[]>> = {
  "claude-fable-5-1": ["low", "medium", "high", "xhigh", "max"],
  "claude-fable-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-opus-5-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-opus-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-opus-4-8": ["low", "medium", "high", "xhigh", "max"],
  "claude-sonnet-5-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-sonnet-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-sonnet-4-6": ["low", "medium", "high", "max"],
  "claude-haiku-5-5": ["low", "medium", "high", "xhigh", "max"],
  "claude-haiku-4-5": [],
  "gpt-6.1-sol": ["low", "medium", "high", "xhigh", "max"],
  "gpt-6-astra": ["low", "medium", "high", "xhigh", "max"],
  "gpt-6-sol": ["none", "low", "medium", "high", "xhigh", "max"],
  "gpt-6-luna": ["none", "low", "medium", "high", "xhigh", "max"],
  "gpt-5.6-sol": ["none", "low", "medium", "high", "xhigh", "max"],
  "gpt-5.6-terra": ["none", "low", "medium", "high", "xhigh", "max"],
  "gpt-5.6-luna": ["none", "low", "medium", "high", "xhigh", "max"],
  "gpt-5.5": ["none", "low", "medium", "high", "xhigh"],
  "gpt-4.1": [],
  "deepseek-v4-pro": ["low", "high", "max"],
  "deepseek-flash": ["low", "high", "max"],
  "kimi-k3.1-pro": ["low", "high", "max"],
  "kimi-k3": ["low", "high", "max"],
  "kimi-k2.7-code": [],
  "minimax-m3": [],
  "muse-spark-1.1": ["minimal", "low", "medium", "high", "xhigh"],
  "muse-spark-1.2": ["minimal", "low", "medium", "high", "xhigh"],
  "muse-spark-1.3": ["minimal", "low", "medium", "high", "xhigh", "max"],
  "minimax-m3.1-flash": ["low", "medium", "high", "xhigh", "max"],
  "gemini-4-argon": ["low", "medium", "high"],
  "gemini-3.5-flash-lite": ["low", "medium", "high"],
  "gemini-3.8-flash": ["low", "medium", "high"],
  "gemini-3.5-flash": ["low", "medium", "high"],
  "glm-5.3": ["low", "high", "max"],
  "glm-5.3-flash": ["low", "high", "max"],
  "grok-4.6": ["low", "medium", "high"],
  "grok-4.7": ["low", "medium", "high", "xhigh"],
};

/** The native reasoning-effort vocabulary per agent type; null = the harness
 *  has no effort setting and specs must leave the field unset. */
export const REASONING_EFFORTS: Record<AgentType, readonly ReasoningEffort[] | null> = {
  agoragentic_acp: null,
  amp_acp: null,
  auggie: null,
  autohand: null,
  cline: null,
  codebuddy_code: null,
  cortex_code: null,
  corust_agent: null,
  crow_cli: null,
  cursor: null,
  deepagents: null,
  devin: null,
  dimcode: null,
  dirac: null,
  factory_droid: null,
  fast_agent: null,
  gemini: null,
  github_copilot_cli: null,
  glm_acp_agent: null,
  antigravity_acp: null,
  goose: null,
  grok_build: null,
  harn: null,
  junie: null,
  kilo: null,
  kimchi: null,
  minimax_code: null,
  minion_code: null,
  mistral_vibe: null,
  nova: null,
  poolside: null,
  qoder: null,
  qwen_code: null,
  sigit: null,
  stakpak: null,
  vtcode: null,
  code_assistant: null,
  docker_cagent: null,
  kiro: null,
  muse_code: null,
  openhands: null,

  hermes: ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"],
  claude_code: ["low", "medium", "high", "xhigh", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
  openclaw: null,
  jev: null,
  pi: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  dsh: null,
  kimi_code: null,
  opencode: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
  workspace_acp: null,
};

/** True if an effort is allowed by the harness and optional model. */
export function isEffortSupported(agentType: AgentType, effort: string, model?: string): boolean {
  return isModelEffortSupported(agentType, model, effort);
}

/** The levels safe to send for a harness/model pair. */
export function reasoningEffortsFor(agentType: AgentType, model?: string): readonly ReasoningEffort[] | null {
  return reasoningEffortsForModel(agentType, model);
}

/** The model's declared choices; undefined preserves legacy harness-only resolution. */
export function modelReasoningEfforts(model: string | undefined): readonly ReasoningEffort[] | undefined {
  if (!model) return undefined;
  const catalog = CATALOG_MODELS.find(entry => entry.id === model);
  const declared = MODEL_REASONING_EFFORTS[model.split("/").at(-1)!];
  return catalog ? catalog.reasoningEfforts ?? declared ?? [] : declared;
}

/** Model-specific restrictions layered on top of the harness vocabulary. */
export function reasoningEffortsForModel(agentType: AgentType, model?: string): readonly ReasoningEffort[] | null {
  const normalized = model?.split("/").at(-1);
  const levels = REASONING_EFFORTS[agentType];
  if (levels === null) return null;
  if (agentType === "opencode" && (normalized === "muse-spark-1.1" || normalized === "muse-wonder-1.0" || normalized === "muse-spark-1.3" || normalized === "muse-spark-1.2")) return ["minimal", "low", "medium", "high", "xhigh"];
  const modelLevels = modelReasoningEfforts(model);
  return modelLevels ? levels.filter(level => modelLevels.includes(level)) : levels;
}

export function isModelEffortSupported(agentType: AgentType, model: string | undefined, effort: string): boolean {
  return reasoningEffortsForModel(agentType, model)?.includes(effort as ReasoningEffort) ?? false;
}

export function isEffortSupportedForModel(agentType: AgentType, model: string | undefined, effort: string): boolean {
  return isModelEffortSupported(agentType, model, effort);
}


const DEFAULT_REASONING_EFFORT: Partial<Record<AgentType, ReasoningEffort>> = { claude_code: "high" };

/** Translate inherited pins that the selected model cannot accept. */
export function compatibleReasoningEffort(agentType: AgentType, model: string | undefined, effort: string | null | undefined): string | null | undefined {
  if (effort && !(REASONING_EFFORT_VALUES as readonly string[]).includes(effort)) return null;
  const normalized = model?.split("/").at(-1);
  if (agentType === "opencode" && (normalized === "muse-spark-1.1" || normalized === "muse-wonder-1.0" || normalized === "muse-spark-1.3" || normalized === "muse-spark-1.2") && (effort === "none" || effort === "max")) return "medium";
  if (modelReasoningEfforts(model) === undefined) return effort;
  const levels = reasoningEffortsForModel(agentType, model);
  if (!levels?.length) return effort == null ? effort : null;
  if (effort == null && levels.includes(DEFAULT_REASONING_EFFORT[agentType] ?? "medium")) return effort;
  if (effort && levels.includes(effort as ReasoningEffort)) return effort;
  if (normalized?.startsWith("gpt-") && (effort === "none" || effort === "off" || effort === "minimal") && levels.includes("low")) return "low";
  if (effort === "ultra" && REASONING_EFFORTS[agentType]?.includes("ultra") && levels.includes("max")) return "max";
  if (DEFAULT_REASONING_EFFORT[agentType] === "high" && levels.includes("high")) return "high";
  return levels.includes("medium") ? "medium" : levels.includes("high") ? "high" : levels[0];
}

/** One-line allowed-values summary for generated API and CLI documentation. */
export function reasoningEffortDocLine(): string {
  const harness = Object.entries(REASONING_EFFORTS)
    .map(([type, values]) => (values ? `${type}: ${values.join("/")}` : `${type}: not supported`))
    .join("; ");
  const models = Object.entries(MODEL_REASONING_EFFORTS)
    .map(([model, values]) => `${model}: ${values.length ? values.join("/") : "not supported"}`)
    .join("; ");
  return `${harness}; models: ${models}`;
}

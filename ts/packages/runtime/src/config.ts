/**
 * Where work runs.
 * `shared` is the default: every teammate uses the workspace's one persistent VM.
 * `dedicated` is that teammate's own VM, chosen per agent.
 * `sandbox` is the old ephemeral computer, only when asked for explicitly.
 */
export type ExecutionMode = "sandbox" | "shared" | "dedicated";

/** Accepts the older `dedicated-vm` name as the shared machine. */
export function normalizeExecutionMode(value: string | undefined | null): ExecutionMode {
  const raw = (value ?? "").trim().toLowerCase().replace(/_/g, "-");
  if (raw === "sandbox") return "sandbox";
  if (raw === "dedicated" || raw === "per-agent") return "dedicated";
  return "shared";
}

/**
 * Workspace default from the environment. Missing or unknown values stay on the shared VM.
 * `AGENTSKY_EXECUTION_MODE=sandbox` keeps the ephemeral computer.
 */
export function executionModeFromEnv(env: Record<string, string | undefined>): ExecutionMode {
  const raw = (env.AGENTSKY_EXECUTION_MODE ?? env.AGENTSKY_RUNTIME_MODE ?? "").trim().toLowerCase();
  if (raw === "sandbox") return "sandbox";
  return "shared";
}

export interface ResourceLimits {
  /** How many agents may run a tool at once on the shared machine. */
  maxConcurrentExecs: number;
  /** How many tool calls may wait behind one agent's queue before new ones are refused. */
  queuePerAgent: number;
  /** cpu.weight-style share recorded for the agent and applied when a cgroup is available. */
  perAgentCpuShares: number;
  /** memory.max for the agent, in megabytes. */
  perAgentMemoryMb: number;
  /** Messages one agent may send, to anyone, per minute. */
  maxMessagesPerAgentPerMinute: number;
  /** Messages one ordered pair of agents may exchange per minute. */
  maxMessagesPerPairPerMinute: number;
  /** How many agent-to-agent hops a conversation may take before it is dropped. */
  maxHops: number;
}

export const DEFAULT_LIMITS: ResourceLimits = {
  maxConcurrentExecs: 2,
  queuePerAgent: 8,
  perAgentCpuShares: 256,
  perAgentMemoryMb: 1024,
  maxMessagesPerAgentPerMinute: 20,
  maxMessagesPerPairPerMinute: 8,
  maxHops: 4,
};

export function limitsFromEnv(env: Record<string, string | undefined>, base: ResourceLimits = DEFAULT_LIMITS): ResourceLimits {
  const num = (name: string, fallback: number) => {
    const raw = env[name];
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
  };
  return {
    maxConcurrentExecs: num("AGENTSKY_MAX_CONCURRENT_EXECS", base.maxConcurrentExecs),
    queuePerAgent: num("AGENTSKY_QUEUE_PER_AGENT", base.queuePerAgent),
    perAgentCpuShares: num("AGENTSKY_AGENT_CPU_SHARES", base.perAgentCpuShares),
    perAgentMemoryMb: num("AGENTSKY_AGENT_MEMORY_MB", base.perAgentMemoryMb),
    maxMessagesPerAgentPerMinute: num("AGENTSKY_MSG_PER_AGENT", base.maxMessagesPerAgentPerMinute),
    maxMessagesPerPairPerMinute: num("AGENTSKY_MSG_PER_PAIR", base.maxMessagesPerPairPerMinute),
    maxHops: num("AGENTSKY_MSG_MAX_HOPS", base.maxHops),
  };
}

/** How many agents share one machine before a later pool shards them. Unset means one machine for the whole workspace. */
export function agentsPerMachineFromEnv(env: Record<string, string | undefined>): number {
  const raw = env.AGENTSKY_VM_AGENTS_PER_MACHINE;
  if (!raw) return Number.POSITIVE_INFINITY;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : Number.POSITIVE_INFINITY;
}

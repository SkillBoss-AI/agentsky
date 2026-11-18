/** Where an agent's shell, files and browser run. `sandbox` is the default and matches today's ephemeral computer. */
export type ExecutionMode = "sandbox" | "dedicated-vm";

const DEDICATED = new Set(["dedicated-vm", "dedicated_vm", "dedicated"]);

/**
 * The execution mode named by the environment. Missing or unknown values stay on `sandbox`,
 * so a typo cannot silently move work onto a persistent machine.
 */
export function executionModeFromEnv(env: Record<string, string | undefined>): ExecutionMode {
  const raw = (env.AGENTSKY_EXECUTION_MODE ?? env.AGENTSKY_RUNTIME_MODE ?? "").trim().toLowerCase();
  return DEDICATED.has(raw) ? "dedicated-vm" : "sandbox";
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

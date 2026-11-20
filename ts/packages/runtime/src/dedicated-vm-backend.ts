import type { ComputeProvider, ExecutionBackend, ToolExecResult } from "./backend";
import type { ResourceLimits } from "./config";
import { safeRelative } from "./ids";
import { KeyedQueue, Semaphore } from "./locks";
import { assignerFromLimit, type AgentPlacement, type VmAssigner } from "./placement";

export interface DedicatedVmOptions {
  provider: ComputeProvider;
  limits: ResourceLimits;
  /** Agents that share a machine before new ones are placed on another. Infinity keeps one machine. */
  agentsPerMachine?: number;
  /** When set, that agent is pinned to this machine instead of the shared one. */
  machineKeyFor?: (workspaceId: string, agentId: string) => string | undefined;
  assigner?: VmAssigner;
  /** Called with the cgroup record the provider should apply. The default writes nothing. */
  applyCgroup?: (placement: AgentPlacement, limits: ResourceLimits) => Promise<void> | void;
}

/**
 * All agents of a workspace share one persistent machine (or a pool, once it is large).
 * Each agent has its own directory, process namespace and browser display. Shared
 * resources — an agent's shell, its browser, and workspace package installs — are queued.
 */
export class DedicatedVmBackend implements ExecutionBackend {
  readonly mode = "dedicated-vm" as const;
  private readonly assigner: VmAssigner;
  private readonly agentQueue = new KeyedQueue();
  private readonly packageLock = new KeyedQueue();
  private readonly slots: Semaphore;

  constructor(private readonly options: DedicatedVmOptions) {
    this.assigner = options.assigner ?? assignerFromLimit(options.agentsPerMachine ?? Number.POSITIVE_INFINITY);
    this.slots = new Semaphore(Math.max(1, options.limits.maxConcurrentExecs));
  }

  async exec(request: { workspaceId: string; agentId: string; sessionId: string; command: string; timeoutMs?: number }): Promise<ToolExecResult> {
    const placement = await this.prepare(request.workspaceId, request.agentId);
    const shared = /\b(apt-get|apt|dnf|yum|brew)\b/.test(request.command);
    return this.agentQueue.run(this.agentKey(request.workspaceId, request.agentId), this.options.limits.queuePerAgent, async () => {
      const run = async () => {
        await this.slots.acquire();
        try {
          await this.options.provider.ensureRunning(placement.machineKey);
          return await this.options.provider.exec(placement.machineKey, {
            agentId: request.agentId,
            sessionId: request.sessionId,
            namespace: placement.namespace,
            display: placement.display,
            cwd: placement.workspaceDir,
            command: request.command,
            timeoutMs: request.timeoutMs ?? 30_000,
            cpuShares: this.options.limits.perAgentCpuShares,
            memoryMb: this.options.limits.perAgentMemoryMb,
          });
        } finally {
          this.slots.release();
        }
      };
      return shared ? this.packageLock.run(`pkg:${request.workspaceId}`, 1, run) : run();
    });
  }

  async writeFile(request: { workspaceId: string; agentId: string; sessionId: string; path: string; content: string }): Promise<void> {
    const placement = await this.prepare(request.workspaceId, request.agentId);
    await this.options.provider.writeFile(placement.machineKey, `${placement.workspaceDir}/${safeRelative(request.path)}`, request.content);
  }

  async readFile(request: { workspaceId: string; agentId: string; sessionId: string; path: string }): Promise<string | null> {
    const placement = await this.prepare(request.workspaceId, request.agentId);
    return this.options.provider.readFile(placement.machineKey, `${placement.workspaceDir}/${safeRelative(request.path)}`);
  }

  async listFiles(request: { workspaceId: string; agentId: string; sessionId: string; path?: string }): Promise<string[]> {
    const placement = await this.prepare(request.workspaceId, request.agentId);
    const dir = request.path ? `${placement.workspaceDir}/${safeRelative(request.path)}` : placement.workspaceDir;
    return this.options.provider.listDir(placement.machineKey, dir);
  }

  async browser(request: { workspaceId: string; agentId: string; sessionId: string; url?: string }): Promise<{ display: string; url: string | null; profile: string }> {
    const placement = await this.prepare(request.workspaceId, request.agentId);
    const opened = await this.agentQueue.run(this.agentKey(request.workspaceId, request.agentId), this.options.limits.queuePerAgent, async () => {
      await this.slots.acquire();
      try {
        return await this.options.provider.browser(placement.machineKey, {
          agentId: request.agentId,
          display: placement.display,
          profilePath: placement.browserProfile,
          url: request.url,
        });
      } finally {
        this.slots.release();
      }
    });
    return { ...opened, profile: placement.browserProfile };
  }

  async releaseSession(workspaceId: string, agentId: string, sessionId: string): Promise<void> {
    const placement = this.place(workspaceId, agentId);
    const scratch = placement.sessionDir(sessionId);
    // Session processes end. The agent workspace and browser profile stay on the disk.
    await this.options.provider.ensureRunning(placement.machineKey);
    const marker = `${scratch}/.ended`;
    await this.options.provider.writeFile(placement.machineKey, marker, new Date().toISOString());
  }

  async hibernate(workspaceId: string): Promise<void> {
    const keys = new Set<string>();
    for (const [key, placement] of this.cached) {
      if (key.startsWith(`${workspaceId}\n`)) keys.add(placement.machineKey);
    }
    if (!keys.size) keys.add(workspaceId);
    for (const key of keys) await this.options.provider.stop(key);
  }

  async placement(workspaceId: string, agentId: string): Promise<{ machineKey: string; display: string; workspaceDir: string; namespace: string }> {
    const placement = this.place(workspaceId, agentId);
    return { machineKey: placement.machineKey, display: placement.display, workspaceDir: placement.workspaceDir, namespace: placement.namespace };
  }

  exportAssigner(): unknown {
    return this.assigner.exportState();
  }

  importAssigner(state: unknown): void {
    this.assigner.importState(state);
  }

  private agentKey(workspaceId: string, agentId: string): string {
    return `${workspaceId}\n${agentId}`;
  }

  private cached = new Map<string, AgentPlacement>();

  private place(workspaceId: string, agentId: string): AgentPlacement {
    const key = this.agentKey(workspaceId, agentId);
    const existing = this.cached.get(key);
    if (existing) return existing;
    const assigned = this.assigner.assign({ workspaceId, agentId, activeAgents: this.cached.size + 1 });
    const machineKey = this.options.machineKeyFor?.(workspaceId, agentId);
    const placement = machineKey ? { ...assigned, machineKey } : assigned;
    this.cached.set(key, placement);
    return placement;
  }

  private async prepare(workspaceId: string, agentId: string): Promise<AgentPlacement> {
    const placement = this.place(workspaceId, agentId);
    await this.options.provider.ensureRunning(placement.machineKey);
    await this.options.applyCgroup?.(placement, this.options.limits);
    return placement;
  }
}

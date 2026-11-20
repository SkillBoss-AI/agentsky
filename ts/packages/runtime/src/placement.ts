import { slug } from "./ids";

/**
 * Where one agent sits on a machine. Callers of the execution backend never see this;
 * a pool can change `machineKey` later without changing exec, files or browser calls.
 */
export interface AgentPlacement {
  workspaceId: string;
  agentId: string;
  /** Which machine in the workspace pool holds this agent. The default pool has one. */
  machineKey: string;
  /** Directory on that machine's persistent disk, relative to the disk root. */
  workspaceDir: string;
  /** Process / mount namespace name. Tools run inside it. */
  namespace: string;
  /** X11-style display, unique per agent on a machine so browsers do not share a screen. */
  display: string;
  /** Browser profile directory, relative to the disk root. */
  browserProfile: string;
  /** Scratch for one task session's processes. The agent workspace itself is shared by that agent's sessions. */
  sessionDir: (sessionId: string) => string;
}

export interface AssignmentInput {
  workspaceId: string;
  agentId: string;
  /** How many agents in the workspace already have a placement, including this one if it is new. */
  activeAgents: number;
}

export interface VmAssigner {
  assign(input: AssignmentInput): AgentPlacement;
  /** Move one agent to another machine. The execution calls stay the same. */
  rebalance(input: AssignmentInput & { machineKey: string }): AgentPlacement;
  exportState(): unknown;
  importState(state: unknown): void;
}

interface Sticky {
  machineKey: string;
  display: string;
  ordinal: number;
}

/**
 * Every agent of a workspace shares one machine. Displays and directories are sticky
 * for the life of the assigner so a restart does not reshuffle screens.
 */
export class SingleSharedVmAssigner implements VmAssigner {
  private sticky = new Map<string, Sticky>();
  private nextOrdinal = 0;

  has(input: AssignmentInput): boolean {
    return this.sticky.has(this.key(input));
  }

  assign(input: AssignmentInput): AgentPlacement {
    return this.placement(input, input.workspaceId);
  }

  rebalance(input: AssignmentInput & { machineKey: string }): AgentPlacement {
    const created = this.placement(input, input.workspaceId);
    const row = this.sticky.get(this.key(input));
    if (row) row.machineKey = input.machineKey;
    return { ...created, machineKey: input.machineKey };
  }

  exportState(): unknown {
    return { nextOrdinal: this.nextOrdinal, sticky: [...this.sticky.entries()] };
  }

  importState(state: unknown): void {
    if (!state || typeof state !== "object") return;
    const body = state as { nextOrdinal?: number; sticky?: Array<[string, Sticky]> };
    this.nextOrdinal = typeof body.nextOrdinal === "number" ? body.nextOrdinal : 0;
    this.sticky = new Map(Array.isArray(body.sticky) ? body.sticky : []);
  }

  private key(input: { workspaceId: string; agentId: string }): string {
    return `${input.workspaceId}\n${input.agentId}`;
  }

  private placement(input: AssignmentInput, machineKey: string): AgentPlacement {
    const mapKey = this.key(input);
    let row = this.sticky.get(mapKey);
    if (!row) {
      row = { machineKey, display: `:${100 + this.nextOrdinal}`, ordinal: this.nextOrdinal };
      this.nextOrdinal += 1;
      this.sticky.set(mapKey, row);
    } else if (row.machineKey !== machineKey) {
      row = { ...row, machineKey };
      this.sticky.set(mapKey, row);
    }
    const agent = slug(input.agentId);
    const workspaceDir = `agents/${agent}/workspace`;
    return {
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      machineKey: row.machineKey,
      workspaceDir,
      namespace: `ns-${agent}`,
      display: row.display,
      browserProfile: `agents/${agent}/browser`,
      sessionDir: (sessionId: string) => `agents/${agent}/sessions/${slug(sessionId)}`,
    };
  }
}

/**
 * The same placement shape as a single shared machine. Agents stay on that one machine
 * until there are more than `perMachine` of them, and then each new agent sticks to a
 * shard. Existing agents do not move unless `rebalance` is called.
 */
export class CapacityPoolAssigner implements VmAssigner {
  constructor(
    private readonly perMachine: number,
    private readonly inner = new SingleSharedVmAssigner(),
  ) {}

  assign(input: AssignmentInput): AgentPlacement {
    const known = this.inner.has(input);
    const base = this.inner.assign(input);
    if (known || !Number.isFinite(this.perMachine) || input.activeAgents <= this.perMachine) return base;
    const ordinal = Number(base.display.slice(1)) - 100;
    const shard = Math.floor(Math.max(0, ordinal) / this.perMachine);
    if (shard <= 0) return base;
    return this.inner.rebalance({ ...input, machineKey: `${input.workspaceId}--${shard}` });
  }

  rebalance(input: AssignmentInput & { machineKey: string }): AgentPlacement {
    return this.inner.rebalance(input);
  }

  exportState(): unknown {
    return { perMachine: this.perMachine, inner: this.inner.exportState() };
  }

  importState(state: unknown): void {
    if (!state || typeof state !== "object") return;
    const body = state as { inner?: unknown };
    this.inner.importState(body.inner);
  }
}

export function assignerFromLimit(perMachine: number): VmAssigner {
  if (!Number.isFinite(perMachine)) return new SingleSharedVmAssigner();
  return new CapacityPoolAssigner(perMachine);
}
